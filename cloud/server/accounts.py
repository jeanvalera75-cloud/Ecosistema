"""Shared identities. Browsers use an HttpOnly cookie and Android an opaque bearer token."""
import hashlib
import os
import secrets
import sqlite3
from psycopg.errors import UniqueViolation
from server.postgres import Postgres, Queries
import time
import uuid
from contextlib import contextmanager, closing
from dataclasses import dataclass

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, EmailStr, Field, SecretStr

router = APIRouter(prefix="/auth", tags=["Cuenta"])
SESSION_SECONDS = 30 * 86400
COOKIE = "vesmove_session"
hasher = PasswordHasher(time_cost=3, memory_cost=32768, parallelism=1)
dummy_hash = hasher.hash(secrets.token_urlsafe(32))


@contextmanager
def database(path):
    if isinstance(path, Postgres):
        with path.connect() as conn:
            yield Queries(conn)
        return
    with closing(sqlite3.connect(path, timeout=10)) as conn, conn:
        conn.execute("PRAGMA foreign_keys = ON")
        yield conn


def initialize(path):
    with database(path) as db:
        db.execute("PRAGMA journal_mode = WAL")
        db.executescript("""
        CREATE TABLE IF NOT EXISTS accounts (
            id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sessions (
            digest TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE,
            expires INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
        CREATE TABLE IF NOT EXISTS auth_attempts (address TEXT NOT NULL, ts INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS recent_auth ON auth_attempts(ts);
        CREATE TABLE IF NOT EXISTS schedules (
            user_id TEXT PRIMARY KEY REFERENCES accounts ON DELETE CASCADE,
            activo INTEGER NOT NULL, dia TEXT NOT NULL, hora INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS trips (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE,
            client_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('real','simulated')),
            created INTEGER NOT NULL, payload TEXT NOT NULL,
            UNIQUE(user_id, client_id)
        );
        CREATE INDEX IF NOT EXISTS trip_panel ON trips(user_id,kind,id DESC);
        """)


class Credentials(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: EmailStr
    password: SecretStr = Field(min_length=8, max_length=128)


@dataclass(frozen=True)
class Account:
    id: str
    email: str
    expires: int
    digest: str

    def public(self):
        role = "admin" if self.id in os.getenv("VESMOVE_ADMIN_IDS","").split(",") else "user"
        return {"role":role, "id": self.id, "email": self.email, "expires": self.expires}


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def current_account(request: Request) -> Account:
    authorization = request.headers.get("authorization")
    if authorization is not None:
        scheme, _, token = authorization.partition(" ")
        if scheme.lower() != "bearer":
            token = ""
    else:
        token = request.cookies.get(COOKIE)
    if not token or len(token) > 128:
        raise HTTPException(401, "Inicia sesión para continuar.")
    with database(request.app.state.db) as db:
        row = db.execute("""
            SELECT a.id, a.email, s.expires, s.digest, a.password_hash FROM sessions s
            JOIN accounts a ON a.id = s.user_id WHERE s.digest = ? AND s.expires > ?
        """, (digest(token), int(time.time()))).fetchone()
    if not row:
        raise HTTPException(401, "La sesión caducó. Vuelve a iniciar sesión.")
    if os.getenv('VESMOVE_AUTH_URL') and not row[4].startswith("external:"):
        raise HTTPException(401, "Vuelve a iniciar sesión para verificar tu correo.")
    account = Account(*row[:4])
    # A different tab may have replaced the browser cookie during a trip.
    expected = request.headers.get("x-vesmove-account")
    if expected is not None and expected != account.id:
        raise HTTPException(401, "La cuenta cambió. Vuelve a abrir tu sesión.")
    return account


def throttle(request):
    now = int(time.time())
    address = request.client.host if request.client else "local"
    with database(request.app.state.db) as db:
        db.execute("DELETE FROM auth_attempts WHERE ts <= ?", (now - 60,))
        count = db.execute("SELECT count(*) FROM auth_attempts WHERE address=?", (address,)).fetchone()[0]
        if count >= 20:
            raise HTTPException(429, "Demasiados intentos. Espera un minuto.", headers={"Retry-After": "60"})
        db.execute("INSERT INTO auth_attempts VALUES (?,?)", (address, now))


def start_session(db, row, request, response):
    token = secrets.token_urlsafe(32)
    now = int(time.time())
    account = Account(*row, now + SESSION_SECONDS, digest(token))
    db.execute("DELETE FROM sessions WHERE expires <= ?", (now,))
    db.execute("INSERT INTO sessions VALUES (?,?,?)", (account.digest, account.id, account.expires))
    result = account.public()
    if request.headers.get("x-vesmove-client") == "android":
        result["token"] = token
    else:
        old = request.cookies.get(COOKIE)
        if old:
            db.execute("DELETE FROM sessions WHERE digest=?", (digest(old),))
        local = request.url.hostname in ("localhost", "127.0.0.1", "::1", "testserver")
        response.set_cookie(COOKIE, token, max_age=SESSION_SECONDS, httponly=True, samesite="strict",
                            secure=request.url.scheme == "https" or not local)
    return result


@router.post("/register", status_code=201)
def register(body: Credentials, request: Request, response: Response):
    throttle(request)
    password = body.password.get_secret_value()
    if not password.strip():
        raise HTTPException(422, "La contraseña no puede contener solo espacios.")
    from server import identity
    if identity.config():
        return identity.password(body, request, response, registering=True)
    if os.getenv("VESMOVE_REQUIRE_POSTGRES") == "1" and isinstance(request.app.state.db,Postgres):
        raise HTTPException(503,"El registro necesita verificación por correo. Inténtalo más tarde.")
    row = (str(uuid.uuid4()), body.email.casefold())
    encoded = hasher.hash(password)
    with database(request.app.state.db) as db:
        try:
            db.execute("INSERT INTO accounts VALUES (?,?,?)", (*row, encoded))
        except (sqlite3.IntegrityError, UniqueViolation) as exc:
            raise HTTPException(409, "Ese correo ya está registrado. Inicia sesión.") from exc
        return start_session(db, row, request, response)


@router.post("/login")
def login(body: Credentials, request: Request, response: Response):
    throttle(request)
    with database(request.app.state.db) as db:
        row = db.execute("SELECT id,email,password_hash FROM accounts WHERE email=?",
                         (body.email.casefold(),)).fetchone()
    from server import identity
    if (not row or row[2].startswith("external:")) and identity.config():
        return identity.password(body,request,response)
    try:
        hasher.verify(row[2] if row and row[2].startswith("$argon2") else dummy_hash,
                      body.password.get_secret_value())
    except VerificationError:
        if row and identity.config():
            return identity.password(body,request,response)
        raise HTTPException(401,"Correo o contraseña incorrectos.") from None
    if identity.config():
        return identity.password(body,request,response,legacy=True)
    if os.getenv("VESMOVE_REQUIRE_POSTGRES") == "1" and isinstance(request.app.state.db,Postgres):
        raise HTTPException(503,"Espera a que se restablezca el servicio de verificación.")
    with database(request.app.state.db) as db:
        if not row or not db.execute("SELECT 1 FROM accounts WHERE id=? AND password_hash=?", (row[0],row[2])).fetchone():
            raise HTTPException(401,"Vuelve a iniciar sesión.")
        return start_session(db, row[:2], request, response)


@router.get("/status")
def status(request: Request):
    # An anonymous visit to the public map does not require an error response.
    if not request.cookies.get(COOKIE):
        return {"account": None}
    try:
        return {"account": current_account(request).public()}
    except HTTPException as exc:
        if exc.status != 401:
            raise
        return {"account": None}


@router.get("/session")
def session(account: Account = Depends(current_account)):
    return account.public()


@router.post("/logout")
def logout(request: Request, response: Response, account: Account = Depends(current_account)):
    with database(request.app.state.db) as db:
        db.execute("DELETE FROM sessions WHERE digest=?", (account.digest,))
    response.delete_cookie(COOKIE, httponly=True, samesite="strict")
    return {"ok": True}
