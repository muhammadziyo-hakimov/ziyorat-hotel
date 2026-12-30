"""Ziyorat web server: the public site, the staff panel (/admin/) and the booking API (/api/...).

    python server/app.py                     # http://127.0.0.1:8765  (this computer only)
    python server/app.py --port 8080
    python server/app.py --host 0.0.0.0      # also other devices on the network: only on a trusted network
    python server/app.py --db data/demo.db   # the local demo database

Environment: ZIYORAT_DB=path/to.db (default data/ziyorat.db), ZIYORAT_SECURE_COOKIE=1 behind HTTPS.
Only the website's own files are served: the database, sources, tools and original media are not.
"""
import argparse
import json
import mimetypes
import os
import posixpath
import sys
import traceback
import urllib.parse
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import store  # noqa: E402
import web  # noqa: E402
import api  # noqa: E402,F401  (registers routes)
import admin  # noqa: E402,F401  (registers routes)

ROOT = store.ROOT
STATIC_DIRS = ('assets', 'en', 'uz', 'admin')
TOP_FILES = ('favicon.ico',)
MAX_BODY = 64 * 1024
MAX_UPLOAD = store.PASSPORT_MAX  # image uploads (passport photos) only
UPLOAD_TYPES = ('image/', 'application/octet-stream')
mimetypes.add_type('image/webp', '.webp')
mimetypes.add_type('video/mp4', '.mp4')
mimetypes.add_type('image/svg+xml', '.svg')
mimetypes.add_type('text/javascript', '.js')
mimetypes.add_type('text/css', '.css')


def static_path(url_path):
    """Map a URL path to a file inside the allowed folders, or None."""
    p = urllib.parse.unquote(url_path)
    if '\x00' in p or '\\' in p:
        return None
    if p.endswith('/'):
        p += 'index.html'
    p = posixpath.normpath(p).lstrip('/')
    if p.startswith('..') or '/.' in '/' + p:
        return None
    parts = p.split('/')
    allowed = (len(parts) == 1 and (parts[0] in TOP_FILES or (parts[0].endswith('.html') and parts[0] != 'README.html'))) or \
              (len(parts) > 1 and parts[0] in STATIC_DIRS)
    if not allowed:
        return None
    full = os.path.realpath(os.path.join(ROOT, *parts))
    if os.path.commonpath([full, os.path.realpath(ROOT)]) != os.path.realpath(ROOT) or not os.path.isfile(full):
        return None
    return full


class Handler(BaseHTTPRequestHandler):
    server_version = 'Ziyorat'
    sys_version = ''
    protocol_version = 'HTTP/1.1'

    def log_message(self, fmt, *args):
        if os.environ.get('ZIYORAT_QUIET') != '1':
            sys.stderr.write('%s %s\n' % (self.log_date_time_string(), fmt % args))

    def common_headers(self):
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'same-origin')
        self.send_header('X-Frame-Options', 'SAMEORIGIN')

    def send_json(self, status, obj, cookies=()):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        for ck in cookies:
            self.send_header('Set-Cookie', ck)
        self.common_headers()
        self.end_headers()
        self.wfile.write(body)

    def send_private_file(self, out):
        self.send_response(200)
        self.send_header('Content-Type', out.ctype)
        self.send_header('Content-Length', str(len(out.data)))
        self.send_header('Cache-Control', 'no-store, private')
        self.send_header('Content-Disposition', 'inline; filename="passport.' + out.ctype.split('/')[1].replace('jpeg', 'jpg') + '"')
        self.send_header('Content-Security-Policy', "default-src 'none'")
        self.common_headers()
        self.end_headers()
        self.wfile.write(out.data)

    def do_GET(self):
        self.handle_any('GET')

    def do_HEAD(self):
        self.handle_any('HEAD')

    def do_POST(self):
        self.handle_any('POST')

    def handle_any(self, method):
        u = urllib.parse.urlsplit(self.path)
        if u.path.startswith('/api/'):
            return self.handle_api(method if method != 'HEAD' else 'GET', u)
        if method == 'POST':
            return self.send_json(405, {'error': 'method'})
        if u.path == '/admin':
            self.send_response(301)
            self.send_header('Location', u.path + '/')
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        full = static_path(u.path)
        if not full:
            body = b'Not found'
            self.send_response(404)
            self.send_header('Content-Type', 'text/plain; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.common_headers()
            self.end_headers()
            if method != 'HEAD':
                self.wfile.write(body)
            return
        self.send_file(full, method)

    def send_file(self, full, method):
        size = os.path.getsize(full)
        ctype = mimetypes.guess_type(full)[0] or 'application/octet-stream'
        if ctype.startswith('text/') or ctype in ('application/json', 'image/svg+xml'):
            ctype += '; charset=utf-8'
        start, end, status = 0, size - 1, 200
        rng = self.headers.get('Range')
        if rng and rng.startswith('bytes='):  # video seeking (Safari needs this)
            a, _, b = rng[6:].split(',')[0].partition('-')
            try:
                if a:
                    start, end = int(a), (int(b) if b else size - 1)
                else:
                    start, end = max(0, size - int(b)), size - 1
                end = min(end, size - 1)
                status = 206 if start <= end else 416
            except ValueError:
                status = 200
        if status == 416:
            self.send_response(416)
            self.send_header('Content-Range', f'bytes */{size}')
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        self.send_response(status)
        self.send_header('Content-Type', ctype)
        self.send_header('Accept-Ranges', 'bytes')
        self.send_header('Content-Length', str(end - start + 1))
        if status == 206:
            self.send_header('Content-Range', f'bytes {start}-{end}/{size}')
        self.send_header('Cache-Control', 'no-cache' if full.endswith('.html') else 'public, max-age=3600')
        self.common_headers()
        self.end_headers()
        if method == 'HEAD':
            return
        with open(full, 'rb') as f:
            f.seek(start)
            left = end - start + 1
            while left > 0:
                chunk = f.read(min(65536, left))
                if not chunk:
                    break
                try:
                    self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                    return
                left -= len(chunk)

    def handle_api(self, method, u):
        body, upload = {}, b''
        ctype = (self.headers.get('Content-Type') or '').lower()
        if method == 'POST':
            n = int(self.headers.get('Content-Length') or 0)
            is_file = ctype.startswith(UPLOAD_TYPES)
            if n > (MAX_UPLOAD if is_file else MAX_BODY):
                self.close_connection = True
                if is_file and n <= 8 * MAX_UPLOAD:  # read and drop it, so the browser receives the explanation
                    left = n
                    while left > 0:
                        chunk = self.rfile.read(min(65536, left))
                        if not chunk:
                            break
                        left -= len(chunk)
                msg = 'Файл больше 8 МБ. Уменьшите фото или сфотографируйте страницу заново.' if is_file else 'Слишком большой запрос'
                return self.send_json(413, {'error': 'too_large', 'message': msg})
            raw = self.rfile.read(n) if n else b''
            if is_file:
                upload, raw = raw, b''
            if raw:
                if 'application/json' not in (self.headers.get('Content-Type') or ''):
                    return self.send_json(415, {'error': 'json_only', 'message': 'Нужен JSON'})
                try:
                    body = json.loads(raw)
                except ValueError:
                    return self.send_json(400, {'error': 'bad_json', 'message': 'Неверный JSON'})
                if not isinstance(body, dict):
                    return self.send_json(400, {'error': 'bad_json', 'message': 'Неверный JSON'})
        query = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
        conn = store.connect()
        r = web.Req(conn, method, u.path, query, body, self.headers, self.client_address[0])
        r.raw = upload
        try:
            out = web.dispatch(r, self.headers.get('Cookie'))
            status = 200
            if isinstance(out, tuple):
                status, out = out
            if isinstance(out, web.Raw):
                return self.send_private_file(out)
            self.send_json(status, out, r.cookies_out)
        except store.ApiError as e:
            self.send_json(e.status, dict({'error': e.code, 'message': e.message}, **e.extra), r.cookies_out)
        except Exception:
            traceback.print_exc()
            self.send_json(500, {'error': 'server', 'message': 'Внутренняя ошибка сервера'})
        finally:
            conn.close()


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 128  # a page asks for many photos at once; the default 5 drops some of them


def main():
    ap = argparse.ArgumentParser(description='Ziyorat web server')
    ap.add_argument('--host', default='127.0.0.1')
    ap.add_argument('--port', type=int, default=int(os.environ.get('PORT') or 8765))  # PORT: set by the desktop preview
    ap.add_argument('--db', help='database file (default data/ziyorat.db or $ZIYORAT_DB)')
    a = ap.parse_args()
    if a.db:
        os.environ['ZIYORAT_DB'] = os.path.abspath(a.db)
    conn = store.connect()
    applied = store.migrate(conn)
    if applied:
        print('applied migrations:', ', '.join(applied))
    if not store.q1(conn, 'SELECT 1 FROM room_types LIMIT 1'):
        print('The database is empty. Run:  python server/manage.py init   (see README.md)')
    conn.close()
    srv = Server((a.host, a.port), Handler)
    print(f'Ziyorat server: http://{"127.0.0.1" if a.host == "0.0.0.0" else a.host}:{a.port}/   staff panel: /admin/', flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
