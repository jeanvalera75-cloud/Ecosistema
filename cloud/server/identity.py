"""Supabase Auth verifies identity. Only VesMove issues application sessions."""
import os
import re
from uuid import UUID, uuid4
import time
import secrets
import httpx
from fastapi import APIRouter, Request, Response, HTTPException, Depends
from fastapi.responses import JSONResponse
from pydantic import BaseModel, EmailStr, Field, SecretStr, TypeAdapter
from server import accounts as a

router = APIRouter(prefix='/auth')
PUBLIC = os.getenv('VESMOVE_PUBLIC_URL','https://vesmove-ecosistema.onrender.com').rstrip('/')


class Unconfirmed(Exception):
    """Only the password grant can trigger an automatic resend."""


class WrongPassword(Exception):
    pass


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
            code = result.json().get('error_code')
            if path == 'token?grant_type=password':
                if code == 'email_not_confirmed':
                    raise Unconfirmed()
                if code == 'invalid_credentials':
                    raise WrongPassword()
            if code in ('email_address_not_authorized','email_address_invalid'):
                raise HTTPException(422, 'No se pudo enviar a esa dirección. Revisa el correo o usa Google.')
            if path.startswith('resend?'):
                raise HTTPException(400, 'No se pudo reenviar el correo. Revisa la dirección o usa Google.')
            raise HTTPException(401, 'Verifica tu correo y contraseña o solicita la recuperación.')
        result.raise_for_status()
        return result.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(503, 'No se pudo contactar al proveedor de acceso.') from exc


def verified_email(user, google=False):
    if not user.get('email_confirmed_at') or user.get('is_anonymous'):
        raise HTTPException(403, 'Confirma tu correo para continuar.')
    try:
        email = TypeAdapter(EmailStr).validate_python(user['email']).casefold()
    except (ValueError, KeyError, TypeError):
        raise HTTPException(401, 'Falta el correo de la cuenta.') from None
    if google or (user.get('app_metadata') or {}).get('provider') == 'google':
        # Never trust the editable user_metadata field or an address sent by the app.
        for entry in user.get('identities') or []:
            if entry.get('provider') != 'google':
                continue
            data = entry.get('identity_data') or {}
            if data.get('email_verified') is True and str(data.get('email')).casefold() == email:
                break
        else:
            raise HTTPException(403, 'Google no confirmó este correo. Elige una cuenta verificada.')
    return email


def attach(user, request, response, reset=False, google=False):
    email = verified_email(user, google)
    try:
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


def reserve_mail(request, email):
    """A shared cooldown for web and Android, including concurrent requests."""
    key = 'mail:' + a.digest(email)
    now = int(time.time())
    with a.database(request.app.state.db) as db:
        if isinstance(request.app.state.db, a.Postgres):
            db.execute('SELECT pg_advisory_xact_lock(hashtext(?))', (key,))
        else:
            db.execute('BEGIN IMMEDIATE')
        row = db.execute('SELECT max(ts) FROM auth_attempts WHERE address=?', (key,)).fetchone()
        if row[0] is not None and row[0] > now - 60:
            return min(60, row[0] + 60 - now)
        db.execute('INSERT INTO auth_attempts VALUES (?,?)', (key,now))
    return 0


def confirmation(request, email):
    wait = reserve_mail(request, email)
    if wait:
        return {'detail':'Usa el último enlace que recibiste. Puedes pedir otro al terminar la cuenta atrás.', 'retry_after':wait}
    provider('resend?redirect_to='+PUBLIC+'/', {'type':'signup','email':email})
    return {'detail':'Si tu cuenta sigue pendiente, recibirás un enlace de confirmación.',
            'retry_after':60}


def password(body, request, response, registering=False, legacy=False):
    email = body.email.casefold()
    credentials = {'email':email, 'password':body.password.get_secret_value()}
    if not registering:
        try:
            data = provider('token?grant_type=password', credentials)
        except Unconfirmed:
            # A 403 keeps older clients from treating the pending state as a session.
            return JSONResponse({'pending':True, **confirmation(request,email)}, status_code=403)
        except WrongPassword:
            if not legacy:
                raise HTTPException(401,'Correo o contraseña incorrectos.') from None
            # A locally verified password can start migration but never proves ownership.
            registering = True
    if registering:
        wait = reserve_mail(request, email)
        if wait:
            raise HTTPException(429, f'Revisa tu último correo o vuelve a intentarlo en {wait} s.',
                                headers={'Retry-After':str(wait)})
        data = provider('signup?redirect_to=' + PUBLIC + '/', credentials)
        if data.get('access_token'):
            raise HTTPException(503, 'No se pudo solicitar una confirmación. Usa Google o contacta con soporte.')
        pending = {'pending':True, 'retry_after':60,
                   'detail':'Si ya confirmaste tu cuenta, puedes iniciar sesión o recuperar la contraseña.'}
        return JSONResponse(pending, status_code=403) if legacy else pending
    if not data.get('access_token') or not data.get('user'):
        raise HTTPException(401,'No se pudo validar tu cuenta.')
    if str(data['user'].get('email')).casefold() != email:
        raise HTTPException(401, 'La dirección de correo no coincide.')
    return attach(data['user'],request,response)


class Verification(BaseModel):
    token: SecretStr = Field(min_length=20, max_length=8192)
    reset: bool = False
    google: bool = False

    def user(self):
        token = self.token.get_secret_value()
        if not re.fullmatch(r'[A-Za-z0-9._-]+', token):
            raise HTTPException(401, 'Enlace inválido.')
        return provider('user', token=token)


@router.post('/confirm')
def confirm(body:Verification, request:Request):
    # Confirmation links can be opened on another device. Never install a browser session here.
    a.throttle(request)
    verified_email(body.user())
    return {'confirmed':True}


@router.post('/exchange')
def exchange(body:Verification, request:Request, response:Response):
    a.throttle(request)
    return attach(body.user(),request,response,body.reset,body.google)


class Mail(BaseModel):
    email:EmailStr


@router.post('/resend')
def resend(body:Mail, request:Request):
    a.throttle(request)
    return {'ok':True, **confirmation(request,body.email.casefold())}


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
        user=db.execute('SELECT id,email,password_hash FROM accounts WHERE id=?',row).fetchone()
        if not user or (config() and not user[2].startswith('external:')):
            raise HTTPException(403, 'Vuelve a entrar en la web con tu correo verificado.')
        return a.start_session(db,user[:2],request,response)


@router.get('/admin/summary')
def summary(request:Request, account:a.Account=Depends(a.current_account)):
    if account.public()['role']!='admin':
        raise HTTPException(403,'Se requiere el rol de administrador.')
    with a.database(request.app.state.db) as db:
        return {'accounts':db.execute('SELECT count(*) FROM accounts').fetchone()[0],
                'trips':db.execute('SELECT count(*) FROM trips').fetchone()[0]}
