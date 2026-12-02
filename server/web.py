"""Routing, staff sessions and permissions. Every protected route names the roles allowed to call it;
the check runs on the server before the handler, so hiding a button in the admin page is never the
only protection."""
import hashlib
import hmac
import os
import re
import secrets
import threading
import time
import datetime as dt

import store
from store import ApiError, q1, ex

PUBLIC = None
ANY = frozenset({'hotel', 'spa', 'manager'})
HOTEL = frozenset({'hotel', 'manager'})
SPA = frozenset({'spa', 'manager'})
MANAGER = frozenset({'manager'})
ROLES = ('hotel', 'spa', 'manager')
SESSION_HOURS = 12
COOKIE = 'zl_s'

ROUTES = []


def route(method, pattern, roles=PUBLIC):
    def deco(fn):
        ROUTES.append((method, re.compile('^' + pattern + '$'), roles, fn))
        return fn
    return deco


class Req:
    def __init__(self, conn, method, path, query, body, headers, ip):
        self.conn, self.method, self.path, self.query, self.body, self.headers, self.ip = conn, method, path, query, body, headers, ip
        self.user, self.params, self.cookies_out = None, (), []
        self.raw = b''  # body of an image upload (only routes that expect a file read it)

    def arg(self, name, default=None):
        return self.query.get(name, default)


class Raw:
    """A private binary answer (passport photo): never cached, never shown as a page."""

    def __init__(self, data, ctype):
        self.data, self.ctype = data, ctype


# ---------------------------------------------------------------- passwords
def hash_pw(pw):
    if len(pw or '') < 10:
        raise ApiError(400, 'weak_password', 'Пароль: не короче 10 символов')
    salt = os.urandom(16)
    h = hashlib.scrypt(pw.encode(), salt=salt, n=2 ** 14, r=8, p=1, dklen=32)
    return f'scrypt$16384$8$1${salt.hex()}${h.hex()}'


def check_pw(pw, stored):
    try:
        _, n, r, p, salt, h = stored.split('$')
        got = hashlib.scrypt((pw or '').encode(), salt=bytes.fromhex(salt), n=int(n), r=int(r), p=int(p), dklen=32)
        return hmac.compare_digest(got.hex(), h)
    except (ValueError, TypeError):
        return False


# ---------------------------------------------------------------- sessions
def session_user(conn, cookie_header):
    token = None
    for part in (cookie_header or '').split(';'):
        k, _, v = part.strip().partition('=')
        if k == COOKIE:
            token = v
    if not token:
        return None
    row = q1(conn, 'SELECT s.expires_at, st.* FROM sessions s JOIN staff st ON st.id=s.staff_id WHERE s.token_hash=?', store.hash_token(token))
    if not row or not row['active'] or row['expires_at'] < store.now_iso():
        return None
    return {'id': row['id'], 'username': row['username'], 'name': row['name'], 'role': row['role']}


def cookie(value, max_age):
    secure = '; Secure' if os.environ.get('ZIYORAT_SECURE_COOKIE') == '1' else ''
    return f'{COOKIE}={value}; Path=/; HttpOnly; SameSite=Strict; Max-Age={max_age}{secure}'


_fails, _fails_lock = {}, threading.Lock()


def login(r):
    username = str(r.body.get('username') or '').strip().lower()[:60]
    key = username + '|' + r.ip
    with _fails_lock:
        n, until = _fails.get(key, (0, 0))
        if until > time.time():
            raise ApiError(429, 'locked', 'Слишком много попыток. Подождите 5 минут.')
    row = q1(r.conn, 'SELECT * FROM staff WHERE username=?', username)
    if not row or not row['active'] or not check_pw(r.body.get('password'), row['pw_hash']):
        with _fails_lock:
            n += 1
            _fails[key] = (n, time.time() + 300 if n >= 5 else 0)
        raise ApiError(401, 'bad_login', 'Неверный логин или пароль')
    with _fails_lock:
        _fails.pop(key, None)
    token = secrets.token_urlsafe(32)
    expires = (store.now() + dt.timedelta(hours=SESSION_HOURS)).isoformat(timespec='seconds')
    with store.tx(r.conn):
        ex(r.conn, 'DELETE FROM sessions WHERE expires_at < ?', store.now_iso())
        ex(r.conn, 'INSERT INTO sessions(token_hash, staff_id, expires_at) VALUES(?,?,?)', store.hash_token(token), row['id'], expires)
        store.log(r.conn, dict(row), 'staff.login', 'staff', row['id'])
    r.cookies_out.append(cookie(token, SESSION_HOURS * 3600))
    return {'name': row['name'], 'role': row['role'], 'username': row['username']}


def logout(r, cookie_header):
    for part in (cookie_header or '').split(';'):
        k, _, v = part.strip().partition('=')
        if k == COOKIE:
            ex(r.conn, 'DELETE FROM sessions WHERE token_hash=?', store.hash_token(v))
    r.cookies_out.append(cookie('', 0))
    return {'ok': True}


def dispatch(r, cookie_header):
    """Find the route, enforce the role and CSRF rules, run the handler."""
    allowed_methods = False
    for method, rx, roles, fn in ROUTES:
        m = rx.match(r.path)
        if not m:
            continue
        allowed_methods = True
        if method != r.method:
            continue
        r.params = m.groups()
        r.cookie_header = cookie_header
        r.user = session_user(r.conn, cookie_header)
        if r.method != 'GET':
            # a custom header cannot be sent cross-site without CORS approval, which this server never gives
            if r.headers.get('X-ZL') != '1':
                raise ApiError(403, 'csrf', 'Запрос отклонён')
        if roles is not PUBLIC:
            if not r.user:
                raise ApiError(401, 'login_required', 'Войдите в систему')
            if r.user['role'] not in roles:
                raise ApiError(403, 'forbidden', 'Недостаточно прав для этого действия')
        return fn(r)
    if allowed_methods:
        raise ApiError(405, 'method', 'Метод не поддерживается')
    raise ApiError(404, 'not_found', 'Не найдено')
