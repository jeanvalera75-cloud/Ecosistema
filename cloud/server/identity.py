"""Supabase Auth verifies identity. Only VesMove issues application sessions."""
import os
import re
from uuid import UUID, uuid4
import time
import secrets
import httpx
from fastapi import APIRouter, Request, Response, HTTPException, Depends
from pydantic import BaseModel, EmailStr, Field, SecretStr, TypeAdapter
from server import accounts as a

router = APIRouter(prefix='/auth')
PUBLIC = os.getenv('VESMOVE_PUBLIC_URL','https://vesmove-ecosistema.onrender.com').rstrip('/')


def config():
    url = os.getenv('VESMOVE_AUTH_URL', '').strip().rstrip('/')
    key = os.getenv('VESMOVE_AUTH_PUBLIC_KEY', '').strip()
    if not (url or key):
        return None
    if not re.fullmatch(r'https://[a-z0-9]+\.supabase\.co', url) or not key.startswith('sb_publishable_'):
        raise HTTPException(503, 'Falta completar la configuración de acceso.')
    return {'url':url, 'key':key}


@router.get('/providers')
def providers():
    return {'provider':config()}


def provider(path, body=None, token=None):
    settings = config()
    if not settings:
        raise HTTPException(503, 'La verificación externa todavía no está habilitada.')
    headers = {'apikey':settings['key']}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    try:
        result = httpx.request('GET' if body is None else 'POST',
                               settings['url'] + '/auth/v1/' + path,
                               json=body, headers=headers, timeout=12, follow_redirects=False)
        if result.status_code == 429:
            raise HTTPException(429, 'Espera antes de volver a solicitar un correo o iniciar sesión.')
        if result.status_code in (400, 401, 403, 422):
            if result.json().get('error_code') == 'email_not_confirmed':
                raise HTTPException(403,'Confirma tu correo antes de ingresar.')
            raise HTTPException(401, 'Verifica tu correo y contraseña o solicita la recuperación.')
        result.raise_for_status()
        return result.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(503, 'No se pudo contactar al proveedor de acceso.') from exc


def attach(user, request, response, reset=False):
    if not user.get('email_confirmed_at') or user.get('is_anonymous'):
        raise HTTPException(403, 'Confirma tu correo para continuar.')
    try:
        email = TypeAdapter(EmailStr).validate_python(user['email']).casefold()
        identity = 'external:' + config()['url'] + ':' + str(UUID(user['id']))
    except (ValueError, KeyError, TypeError):
        raise HTTPException(401, 'Identidad incompleta.') from None
    with a.database(request.app.state.db) as db:
        db.execute('INSERT INTO accounts(id,email,password_hash) VALUES (?,?,?) ON CONFLICT(email) DO NOTHING',
                   (str(uuid4()), email, identity))
        row = db.execute('SELECT id,email,password_hash FROM accounts WHERE email=?', (email,)).fetchone()
        if row[2].startswith('external:') and row[2] != identity:
            raise HTTPException(409, 'La cuenta ya está vinculada a otra identidad.')
        if reset or not row[2].startswith('external:'):
            # Retire the old password only after proof of email ownership. Preserve ID and trips.
            db.execute('UPDATE accounts SET password_hash=? WHERE id=?', (identity,row[0]))
            db.execute('DELETE FROM sessions WHERE user_id=?', (row[0],))
        return a.start_session(db,row[:2],request,response)


def password(body, request, response, registering=False):
    path = 'signup?redirect_to=' + PUBLIC + '/' if registering else 'token?grant_type=password'
    data = provider(path, {'email':body.email.casefold(), 'password':body.password.get_secret_value()})
    if registering and 'access_token' not in data:
        return {'pending':True, 'detail':'Confirma tu correo y vuelve a iniciar sesión.'}
    if not data.get('access_token') or not data.get('user'):
        raise HTTPException(401,'No se pudo validar tu cuenta.')
    return attach(data['user'],request,response)


class Verification(BaseModel):
    token: SecretStr = Field(min_length=20, max_length=8192)
    reset: bool = False


@router.post('/exchange')
def exchange(body:Verification, request:Request, response:Response):
    a.throttle(request)
    token = body.token.get_secret_value()
    if not re.fullmatch(r'[A-Za-z0-9._-]+', token):
        raise HTTPException(401, 'Enlace inválido.')
    return attach(provider('user',token=token),request,response,body.reset)


class Mail(BaseModel):
    email:EmailStr


@router.post('/resend')
def resend(body:Mail, request:Request):
    a.throttle(request)
    provider('resend?redirect_to='+PUBLIC+'/',{'type':'signup','email':body.email.casefold()})
    return {'ok':True}


@router.post('/logout-all')
def logout_all(request:Request, response:Response, account:a.Account=Depends(a.current_account)):
    with a.database(request.app.state.db) as db:
        db.execute('DELETE FROM sessions WHERE user_id=?',(account.id,))
    response.delete_cookie(a.COOKIE,httponly=True,samesite='strict')
    return {'ok':True}


# Hand-off from the system browser. The temporary code is never a session bearer.
@router.post('/mobile-code')
def new_code(request:Request, account:a.Account=Depends(a.current_account)):
    a.throttle(request)
    code = secrets.token_hex(6).upper()
    with a.database(request.app.state.db) as db:
        db.execute("DELETE FROM sessions WHERE user_id=? AND digest LIKE ?",(account.id,"pair:%"))
        db.execute("INSERT INTO sessions VALUES (?,?,?)",('pair:'+a.digest(code),account.id,int(time.time())+120))
    return {'code':code}


class Pair(BaseModel):
    code:str=Field(pattern='^[A-F0-9]{12}$')


@router.post('/mobile')
def mobile(body:Pair, request:Request, response:Response):
    a.throttle(request)
    if request.headers.get('x-vesmove-client')!='android':
        raise HTTPException(403,'Usa la app Android.')
    with a.database(request.app.state.db) as db:
        row = db.execute('DELETE FROM sessions WHERE digest=? AND expires>? RETURNING user_id',
                         ('pair:'+a.digest(body.code),int(time.time()))).fetchone()
        if not row:
            raise HTTPException(401,'Código incorrecto, usado o caducado.')
        user=db.execute('SELECT id,email FROM accounts WHERE id=?',row).fetchone()
        return a.start_session(db,user,request,response)


@router.get('/admin/summary')
def summary(request:Request, account:a.Account=Depends(a.current_account)):
    if account.public()['role']!='admin':
        raise HTTPException(403,'Se requiere el rol de administrador.')
    with a.database(request.app.state.db) as db:
        return {'accounts':db.execute('SELECT count(*) FROM accounts').fetchone()[0],
                'trips':db.execute('SELECT count(*) FROM trips').fetchone()[0]}
