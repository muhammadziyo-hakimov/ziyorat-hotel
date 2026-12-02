"""End-to-end API tests against a real server process and a throw-away database.

    python server/test_api.py

Covers: races for the last room and the last amenity place (real parallel requests), retries with the
same idempotency key, private-link access vs. the short reference, role checks, cleanup time between
spa treatments, check-in/out and cleaning, hours changes that flag bookings, and the static allowlist.
"""
import http.cookiejar
import json
import os
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
import uuid

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
TMP = tempfile.mkdtemp(prefix='ziyorat-test-')
os.environ['ZIYORAT_DB'] = os.path.join(TMP, 'test.db')
import store  # noqa: E402
import manage  # noqa: E402

PW = 'test-only-password-1'  # throw-away database, deleted after the run
BASE = None
PROC = None


def free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    p = s.getsockname()[1]
    s.close()
    return p


class Client:
    def __init__(self):
        self.jar = http.cookiejar.CookieJar()
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def req(self, method, path, body=None, headers=None, csrf=True):
        h = {'Content-Type': 'application/json'}
        if csrf and method != 'GET':
            h['X-ZL'] = '1'
        h.update(headers or {})
        data = json.dumps(body).encode() if body is not None else (b'{}' if method == 'POST' else None)
        rq = urllib.request.Request(BASE + path, data=data, method=method, headers=h)
        try:
            with self.op.open(rq, timeout=30) as r:
                raw = r.read()
                return r.status, (json.loads(raw) if r.headers.get('Content-Type', '').startswith('application/json') else raw)
        except urllib.error.HTTPError as e:
            raw = e.read()
            try:
                return e.code, json.loads(raw)
            except ValueError:
                return e.code, raw

    def get(self, path, **kw):
        return self.req('GET', path, **kw)

    def post(self, path, body=None, **kw):
        return self.req('POST', path, body, **kw)

    def login(self, user):
        st, r = self.post('/api/staff/login', {'username': user, 'password': PW})
        assert st == 200, r
        return self


def day(n):
    return store.add_days(store.today(), n)


def setUpModule():
    global BASE, PROC
    conn = store.connect()
    manage.seed_demo(conn, accounts=False)
    for u, role in (('manager', 'manager'), ('reception', 'hotel'), ('spa', 'spa')):
        manage.create_user(conn, u, role, u.title(), PW)
    # make "now" never fall outside opening hours while the tests run
    for code in ('gym', 'indoor-pool', 'spa'):
        fid = store.q1(conn, 'SELECT id FROM facilities WHERE code=?', code)['id']
        store.ex(conn, 'UPDATE facility_hours SET open_min=0, close_min=1440 WHERE facility_id=?', fid)
    store.ex(conn, 'UPDATE shifts SET start_min=0, end_min=1440, break_start=NULL, break_end=NULL')
    conn.close()
    port = free_port()
    BASE = f'http://127.0.0.1:{port}'
    env = dict(os.environ, ZIYORAT_QUIET='1')
    PROC = subprocess.Popen([sys.executable, os.path.join(HERE, 'app.py'), '--port', str(port)], env=env)
    for _ in range(100):
        try:
            urllib.request.urlopen(BASE + '/api/public/catalog', timeout=1)
            return
        except Exception:
            time.sleep(0.1)
    raise RuntimeError('server did not start')


def tearDownModule():
    PROC.terminate()
    PROC.wait(10)
    shutil.rmtree(TMP, ignore_errors=True)


def book_room(c, code='king', ci=None, co=None, guests=2, idem=None, name='Test Guest'):
    return c.post('/api/public/stays', {'room_type': code, 'check_in': ci or day(1), 'check_out': co or day(3), 'guests': guests,
                                        'name': name, 'phone': '+998 90 000 00 00', 'lang': 'en'},
                  headers={'Idempotency-Key': idem or uuid.uuid4().hex})


def parallel(fns):
    barrier = threading.Barrier(len(fns))
    out = [None] * len(fns)

    def run(i, fn):
        barrier.wait()
        out[i] = fn()
    ts = [threading.Thread(target=run, args=(i, f)) for i, f in enumerate(fns)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    return out


class T1Static(unittest.TestCase):
    def test_allowlist(self):
        c = Client()
        self.assertEqual(c.get('/index.html')[0], 200)
        self.assertEqual(c.get('/assets/css/style.css')[0], 200)
        for bad in ('/data/test.db', '/data/ziyorat.db', '/server/app.py', '/server/store.py', '/src/layout.html', '/README.md',
                    '/tools/build.py', '/files/', '/.claude/launch.json', '/assets/../server/app.py', '/%2e%2e/server/app.py',
                    '/assets/%2e%2e/%2e%2e/server/app.py', '/_unused-v1/'):
            self.assertEqual(c.get(bad)[0], 404, bad)


class T2Rooms(unittest.TestCase):
    def test_book_manage_and_private_access(self):
        c = Client()
        st, r = book_room(c)
        self.assertEqual(st, 200, r)
        self.assertTrue(r['ref'].startswith('ZR-') and len(r['token']) > 20)
        self.assertNotIn('id', r)
        # the private link works
        st, v = c.get('/api/public/booking', headers={'X-Booking-Token': r['token']})
        self.assertEqual(st, 200)
        self.assertEqual(v['ref'], r['ref'])
        # the short reference alone does not
        self.assertEqual(c.get('/api/public/booking', headers={'X-Booking-Token': r['ref']})[0], 401)
        self.assertEqual(c.get('/api/public/booking', headers={'X-Booking-Token': r['ref'] * 4})[0], 404)
        self.assertEqual(c.post('/api/public/booking/cancel', headers={'X-Booking-Token': r['ref'] * 4})[0], 404)
        self.assertEqual(c.get('/api/hotel/search?q=' + r['ref'])[0], 401)
        # reception finds it by reference
        h = Client().login('reception')
        st, found = h.get('/api/hotel/search?q=' + r['ref'].lower().replace('-', ''))
        self.assertEqual([x['ref'] for x in found], [r['ref']])
        self.assertEqual(found[0]['source'], 'online')

    def test_idempotent_retry(self):
        c, key = Client(), uuid.uuid4().hex
        st1, r1 = book_room(c, idem=key, name='Retry Person')
        st2, r2 = book_room(c, idem=key, name='Retry Person')
        self.assertEqual((st1, st2), (200, 200))
        self.assertEqual((r1['ref'], r1['token']), (r2['ref'], r2['token']))
        conn = store.connect()
        n = store.q1(conn, "SELECT COUNT(*) n FROM stays s JOIN guests g ON g.id=s.guest_id WHERE g.name='Retry Person'")['n']
        conn.close()
        self.assertEqual(n, 1)
        # double click: the same key sent twice at the same moment
        key2 = uuid.uuid4().hex
        res = parallel([lambda: book_room(Client(), idem=key2, name='Double Click')] * 2)
        self.assertEqual({x[1]['ref'] for x in res if x[0] == 200}.__len__(), 1)
        conn = store.connect()
        self.assertEqual(store.q1(conn, "SELECT COUNT(*) n FROM stays s JOIN guests g ON g.id=s.guest_id WHERE g.name='Double Click'")['n'], 1)
        conn.close()

    def test_last_room_race(self):
        ci, co = day(20), day(22)
        c = Client()
        self.assertEqual(book_room(c, 'suite', ci, co)[0], 200)  # 2 suites: one left
        res = parallel([lambda: book_room(Client(), 'suite', ci, co)] * 8)
        self.assertEqual(sorted(x[0] for x in res), [200] + [409] * 7)
        self.assertTrue(all(x[1]['error'] == 'no_availability' for x in res if x[0] == 409))
        st, av = c.get(f'/api/public/rooms/availability?check_in={ci}&check_out={co}&guests=2')
        self.assertFalse(next(x for x in av['room_types'] if x['code'] == 'suite')['available'])
        # check-out day is free for the next guest
        self.assertEqual(book_room(c, 'suite', co, day(23))[0], 200)

    def test_party_too_big(self):
        st, r = book_room(Client(), 'king', guests=3)
        self.assertEqual((st, r['error']), (409, 'too_many_guests'))

    def test_guest_change_then_cancel_frees_nights(self):
        c = Client()
        ci, co = day(40), day(42)
        assert book_room(c, 'suite', ci, co)[0] == 200
        st, r = book_room(c, 'suite', ci, co)
        self.assertEqual(st, 200)
        tok = {'X-Booking-Token': r['token']}
        full = lambda a, b: not next(x for x in c.get(f'/api/public/rooms/availability?check_in={a}&check_out={b}&guests=1')[1]['room_types'] if x['code'] == 'suite')['available']  # noqa: E731
        self.assertTrue(full(ci, co))
        st, v = c.post('/api/public/booking/change', {'check_in': day(45), 'check_out': day(47), 'guests': 1}, headers=tok)
        self.assertEqual(st, 200, v)
        self.assertEqual((v['check_in'], v['guests']), (day(45), 1))
        self.assertFalse(full(ci, co))   # the old nights are free again
        st, v = c.post('/api/public/booking/cancel', headers=tok)
        self.assertEqual((st, v['status']), (200, 'cancelled'))
        st, v = c.post('/api/public/booking/change', {'check_in': day(45), 'check_out': day(47)}, headers=tok)
        self.assertEqual(st, 409)


class T3Reception(unittest.TestCase):
    def test_checkin_amenity_checkout_cleaning(self):
        c = Client()
        st, r = book_room(c, 'twin', store.today(), day(2), 2)
        self.assertEqual(st, 200, r)
        h = Client().login('reception')
        sid = h.get('/api/hotel/search?q=' + r['ref'])[1][0]['id']
        self.assertEqual(h.post(f'/api/hotel/stays/{sid}/checkin')[1]['error'], 'no_room')
        stay = h.get(f'/api/hotel/stays/{sid}')[1]
        room = stay['free_rooms'][0]
        # a dirty room cannot be used for check-in
        h.post(f"/api/hotel/rooms/{room['id']}/clean", {'clean': False})
        self.assertEqual(h.post(f'/api/hotel/stays/{sid}/room', {'room_id': room['id']})[0], 200)
        self.assertEqual(h.post(f'/api/hotel/stays/{sid}/checkin')[1]['error'], 'room_not_ready')
        h.post(f"/api/hotel/rooms/{room['id']}/clean", {'clean': True})
        st, x = h.post(f'/api/hotel/stays/{sid}/checkin')
        self.assertEqual((st, x.get('status')), (200, 'in_house'), x)
        gym = next(f for f in h.get(f'/api/hotel/amenities?stay_id={sid}')[1]['facilities'] if f['code'] == 'gym')
        self.assertEqual(gym['eligibility'], 'ok')
        st, x = h.post('/api/hotel/amenity-entries', {'facility_id': gym['id'], 'stay_id': sid, 'party': 2})
        self.assertEqual(st, 200, x)
        st, x = h.post(f'/api/hotel/stays/{sid}/checkout')
        self.assertEqual((st, x.get('status')), (200, 'checked_out'), x)
        board = {b['id']: b for b in h.get('/api/hotel/rooms')[1]}
        self.assertFalse(board[room['id']]['clean'])
        self.assertFalse(board[room['id']]['occupied'])
        today = h.get('/api/hotel/today')[1]
        self.assertIn(room['id'], [x['id'] for x in today['dirty_rooms']])
        h.post(f"/api/hotel/rooms/{room['id']}/clean", {'clean': True})
        self.assertNotIn(room['id'], [x['id'] for x in h.get('/api/hotel/today')[1]['dirty_rooms']])

    def test_last_amenity_place_race(self):
        h = Client().login('reception')
        st, r = h.post('/api/hotel/stays', {'room_type_id': 1, 'check_in': day(5), 'check_out': day(7), 'guests': 2, 'source': 'phone',
                                            'guest': {'name': 'Pool Guest', 'phone': '+998901112233'}}, headers={'Idempotency-Key': uuid.uuid4().hex})
        self.assertEqual(st, 200, r)
        sid = r['id']
        pool = next(f for f in h.get(f'/api/hotel/amenities?date={day(5)}&stay_id={sid}')[1]['facilities'] if f['code'] == 'indoor-pool')
        start = pool['sessions'][3]['start_min']
        st, x = h.post('/api/hotel/amenity-bookings', {'facility_id': pool['id'], 'stay_id': sid, 'date': day(5), 'start_min': start, 'party': 5},
                       headers={'Idempotency-Key': uuid.uuid4().hex})
        self.assertEqual(st, 200, x)
        res = parallel([lambda: Client().login('reception').post('/api/hotel/amenity-bookings',
                                                                  {'facility_id': pool['id'], 'stay_id': sid, 'date': day(5), 'start_min': start, 'party': 1},
                                                                  headers={'Idempotency-Key': uuid.uuid4().hex})] * 6)
        self.assertEqual(sorted(x[0] for x in res), [200] + [409] * 5)
        ses = next(s for s in next(f for f in h.get(f'/api/hotel/amenities?date={day(5)}')[1]['facilities'] if f['code'] == 'indoor-pool')['sessions'] if s['start_min'] == start)
        self.assertEqual((ses['used'], ses['remaining']), (6, 0))


    def test_link_flags_blocks_and_extension(self):
        h, s = Client().login('reception'), Client().login('spa')
        ci, co = day(60), day(62)
        st, r = h.post('/api/hotel/stays', {'room_type_id': 3, 'check_in': ci, 'check_out': co, 'guests': 1, 'source': 'walk_in',
                                            'guest': {'name': 'Linked Guest', 'phone': '+998901234567'}}, headers={'Idempotency-Key': uuid.uuid4().hex})
        self.assertEqual(st, 200, r)
        sid = r['id']
        stay = h.get(f'/api/hotel/stays/{sid}')[1]
        room = stay['free_rooms'][0]
        h.post(f'/api/hotel/stays/{sid}/room', {'room_id': room['id']})
        # spa visit during the stay, linked by spa reception
        tr = next(t for t in s.get('/api/staff/catalog')[1]['treatments'] if t['code'] == 'back-30')
        st, a = s.post('/api/spa/appointments', {'treatment_id': tr['id'], 'date': day(61), 'start_min': 600, 'source': 'phone',
                                                 'guest': {'name': 'L', 'phone': '+998900000010'}}, headers={'Idempotency-Key': uuid.uuid4().hex})
        self.assertEqual(st, 200, a)
        self.assertEqual(s.post(f"/api/spa/appointments/{a['id']}/link", {'stay_id': sid})[0], 200)
        self.assertEqual(h.get(f'/api/hotel/stays/{sid}')[1]['spa'][0]['ref'], a['ref'])  # reception sees it
        # the stay moves: the appointment is kept but flagged
        self.assertEqual(h.post(f'/api/hotel/stays/{sid}/amend', {'check_in': day(64), 'check_out': day(66)})[0], 200)
        appt = s.get(f"/api/spa/appointments/{a['id']}")[1]
        self.assertEqual((appt['status'], appt['date']), ('booked', day(61)))
        self.assertTrue(appt['flags_list'])
        # maintenance on the assigned room flags the stay
        st, b = h.post('/api/hotel/blocks', {'room_id': room['id'], 'start_date': day(65), 'end_date': day(67), 'reason': 'plumbing'})
        self.assertEqual(st, 200, b)
        self.assertGreaterEqual(b['flagged'], 1)
        self.assertIn('room_blocked', [f['kind'] for f in h.get(f'/api/hotel/stays/{sid}')[1]['flags_list']])
        # extending into nights the room is taken: refused, booking unchanged, free rooms offered
        st, x = h.post(f'/api/hotel/stays/{sid}/amend', {'check_out': day(68)})
        self.assertEqual((st, x['error']), (409, 'room_taken'))
        self.assertEqual(h.get(f'/api/hotel/stays/{sid}')[1]['check_out'], day(66))

    def test_no_show_releases_room(self):
        h = Client().login('reception')
        st, r = h.post('/api/hotel/stays', {'room_type_id': 3, 'check_in': store.today(), 'check_out': day(1), 'guests': 1, 'source': 'phone',
                                            'guest': {'name': 'No Show', 'phone': '+998901234500'}}, headers={'Idempotency-Key': uuid.uuid4().hex})
        self.assertEqual(st, 200, r)
        before = h.get(f'/api/hotel/availability?check_in={store.today()}&check_out={day(1)}&guests=1')[1]
        self.assertEqual(h.post(f"/api/hotel/stays/{r['id']}/no_show")[1]['status'], 'no_show')
        after = h.get(f'/api/hotel/availability?check_in={store.today()}&check_out={day(1)}&guests=1')[1]
        self.assertEqual(after[2]['free'], before[2]['free'] + 1)


JPEG = b'\xff\xd8\xff\xe0' + b'\x00\x10JFIF' + b'fictitious passport A' * 20   # fake images: only the first bytes matter
PNG = b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR' + b'fictitious passport B' * 20
PNG2 = b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR' + b'fictitious passport C' * 20


def upload(c, oid, data, ctype='image/jpeg', csrf=True):
    h = {'Content-Type': ctype}
    if csrf:
        h['X-ZL'] = '1'
    rq = urllib.request.Request(BASE + f'/api/hotel/occupants/{oid}/passport', data=data, method='POST', headers=h)
    try:
        with c.op.open(rq, timeout=30) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        with e:
            return e.code, json.loads(e.read() or b'{}')


def download(c, oid):
    try:
        with c.op.open(BASE + f'/api/hotel/occupants/{oid}/passport', timeout=30) as r:
            return r.status, r.read(), r.headers
    except urllib.error.HTTPError as e:
        with e:
            return e.code, e.read(), e.headers


class T3bRoomGuests(unittest.TestCase):
    def test_two_guests_passports_and_spa(self):
        pub, h, m, s = Client(), Client().login('reception'), Client().login('manager'), Client().login('spa')
        st, b = book_room(pub, 'king', store.today(), day(2), 2, name='Booker Person')  # public flow: booker details only
        self.assertEqual(st, 200, b)
        sid = h.get('/api/hotel/search?q=' + b['ref'])[1][0]['id']
        stay = h.get(f'/api/hotel/stays/{sid}')[1]
        self.assertEqual(stay['registration'], {'required': 2, 'registered': 0, 'complete': False})
        # 1 of 2: the booker is staying
        st, r = h.post(f'/api/hotel/stays/{sid}/occupants', {'guest_id': stay['booker']['id'], 'position': 1, 'guest': {'doc_number': 'TEST000001'}})
        self.assertEqual((st, r['registration']['registered'], r['registration']['complete']), (200, 1, False), r)
        # the same person cannot fill the second place
        st, r = h.post(f'/api/hotel/stays/{sid}/occupants', {'position': 2, 'guest': {'name': 'Booker Person'}})
        self.assertEqual((st, r['error']), (409, 'same_person'))
        st, r = h.post(f'/api/hotel/stays/{sid}/occupants', {'position': 2, 'guest': {'name': 'Somebody', 'doc_number': 'test000001'}})
        self.assertEqual((st, r['error']), (409, 'same_person'))
        # companion: no login, no own booking, no e-mail needed
        st, r = h.post(f'/api/hotel/stays/{sid}/occupants', {'position': 2, 'guest': {'name': 'Companion Person', 'birth_date': '1990-05-01', 'doc_number': 'TEST000002'}})
        self.assertEqual((st, r['registration']['complete']), (200, True), r)
        # a third person cannot be added to a two-person stay
        self.assertEqual(h.post(f'/api/hotel/stays/{sid}/occupants', {'guest': {'name': 'Third'}})[1]['error'], 'occupancy_full')
        # the manager sees both people under one stay and one reference
        ms = m.get(f'/api/hotel/stays/{sid}')[1]
        self.assertEqual((ms['ref'], [o['name'] for o in ms['occupants']]), (b['ref'], ['Booker Person', 'Companion Person']))
        self.assertEqual(ms['guest_name'], 'Booker Person')  # the booking contact is unchanged
        self.assertEqual(self._count('stays', b['ref']), 1)
        o1, o2 = ms['occupants']
        self.assertNotIn('passport_file', json.dumps(ms))
        # passports: one per person, replace only touches that person
        self.assertEqual(upload(h, o1['id'], JPEG)[0], 200)
        self.assertEqual(upload(h, o2['id'], PNG, 'image/png')[0], 200)
        st, r = upload(h, o2['id'], PNG2, 'image/png')
        self.assertEqual((st, r['replaced']), (200, True))
        self.assertEqual(download(h, o1['id'])[1], JPEG)
        self.assertEqual(download(m, o2['id'])[1], PNG2)
        self.assertIn('no-store', download(h, o2['id'])[2]['Cache-Control'])
        self.assertEqual(len([f for f in os.listdir(os.path.join(TMP, 'private', 'passports'))]), 2)  # the replaced file is gone
        # bad files are refused with a reason; the registration stays as it was
        st, r = upload(h, o1['id'], b'%PDF-1.4 not an image', 'image/jpeg')
        self.assertEqual((st, r['error']), (415, 'bad_image'))
        st, r = upload(h, o1['id'], b'\xff\xd8\xff' + b'0' * (8 * 1024 * 1024), 'image/jpeg')
        self.assertEqual((st, r['error']), (413, 'too_large'))
        self.assertEqual(download(h, o1['id'])[1], JPEG)
        self.assertEqual(h.get(f'/api/hotel/stays/{sid}')[1]['registration']['registered'], 2)
        # nobody else gets the photos
        self.assertEqual(download(Client(), o1['id'])[0], 401)
        self.assertEqual(download(s, o1['id'])[0], 403)
        self.assertEqual(upload(s, o2['id'], JPEG)[0], 403)
        self.assertEqual(upload(h, o2['id'], JPEG, csrf=False)[0], 403)
        self.assertEqual(s.post(f'/api/hotel/occupants/{o2["id"]}', {'guest': {'name': 'Changed by spa'}})[0], 403)
        for bad in ('/data/private/passports/', '/data/test.db'):
            self.assertEqual(Client().get(bad)[0], 404)
        audit = json.dumps(m.get('/api/admin/audit?entity=stay&limit=50')[1])
        self.assertNotIn('.jpg', audit)
        self.assertNotIn('.png', audit)
        # after check-in both people are listed individually; the spa sees names and rooms only
        h.post(f"/api/hotel/stays/{sid}/room", {'room_id': h.get(f'/api/hotel/stays/{sid}')[1]['free_rooms'][0]['id']})
        self.assertEqual(h.post(f'/api/hotel/stays/{sid}/checkin')[0], 200)
        people = [x for x in h.get('/api/hotel/today')[1]['in_house'] if x['stay_id'] == sid]
        self.assertEqual([x['name'] for x in people], ['Booker Person', 'Companion Person'])
        spa_list = [x for x in s.get('/api/spa/in-house')[1] if x['stay_id'] == sid]
        self.assertEqual([x['name'] for x in spa_list], ['Booker Person', 'Companion Person'])
        raw = json.dumps(s.get('/api/spa/in-house')[1])
        for secret in ('TEST000002', 'passport', '+998', '1990-05-01'):
            self.assertNotIn(secret, raw)
        # spa assigns a treatment to the companion from that list
        comp = spa_list[1]
        tr = next(t for t in s.get('/api/staff/catalog')[1]['treatments'] if t['code'] == 'back-30')
        booker_before = self._appts(comp['stay_id'])
        st, a = s.post('/api/spa/appointments', {'treatment_id': tr['id'], 'date': day(1), 'start_min': 13 * 60, 'source': 'walk_in',
                                                 'stay_id': comp['stay_id'], 'guest_id': comp['guest_id']}, headers={'Idempotency-Key': uuid.uuid4().hex})
        self.assertEqual(st, 200, a)
        day_view = [x for x in s.get(f'/api/spa/day?date={day(1)}')[1]['appointments'] if x['ref'] == a['ref']]
        self.assertEqual([(x['guest_name'], x['stay_ref']) for x in day_view], [('Companion Person', b['ref'])])
        conn = store.connect()
        self.assertEqual(store.q1(conn, 'SELECT guest_id FROM appointments WHERE id=?', a['id'])['guest_id'], comp['guest_id'])
        self.assertEqual(store.q1(conn, "SELECT COUNT(*) n FROM guests WHERE name='Companion Person'")['n'], 1)  # no second profile
        conn.close()
        self.assertEqual(self._appts(comp['stay_id']) - {a['ref']}, booker_before)
        # a person who is not in that room cannot be used
        st, x = s.post('/api/spa/appointments', {'treatment_id': tr['id'], 'date': day(1), 'start_min': 15 * 60, 'source': 'walk_in',
                                                 'stay_id': comp['stay_id'], 'guest_id': 1}, headers={'Idempotency-Key': uuid.uuid4().hex})
        self.assertEqual((st, x['error']), (400, 'not_in_room'))

    def test_single_stay_and_legacy_two_person_stay(self):
        h = Client().login('reception')
        # a real single-occupancy stay: complete with one person, a second one is refused
        st, r = book_room(Client(), 'suite', day(8), day(9), 1, name='Solo Guest')
        sid = h.get('/api/hotel/search?q=' + r['ref'])[1][0]['id']
        stay = h.get(f'/api/hotel/stays/{sid}')[1]
        st, x = h.post(f'/api/hotel/stays/{sid}/occupants', {'guest_id': stay['booker']['id']})
        self.assertEqual(x['registration'], {'required': 1, 'registered': 1, 'complete': True})
        self.assertEqual(h.post(f'/api/hotel/stays/{sid}/occupants', {'guest': {'name': 'Fake Companion'}})[1]['error'], 'occupancy_full')
        # a legacy two-person stay that was in house before the migration: booker known, companion missing
        conn = store.connect()
        with store.tx(conn):
            gid = store.ex(conn, "INSERT INTO guests(name, phone, created_at) VALUES('Legacy Booker', '+998900001111', ?)", store.now_iso()).lastrowid
            lid = store.ex(conn, "INSERT INTO stays(ref, guest_id, room_type_id, check_in, check_out, guests, status, source, created_at, updated_at) "
                                 "VALUES('ZR-LEGACY', ?, 1, ?, ?, 2, 'in_house', 'phone', ?, ?)", gid, store.today(), day(3), store.now_iso(), store.now_iso()).lastrowid
            store.ex(conn, "INSERT INTO stay_occupants(stay_id, guest_id, position, created_at) SELECT id, guest_id, 1, created_at FROM stays WHERE id=?", lid)  # what migration 002 does
            store.ex(conn, "INSERT INTO appointments(ref, guest_id, treatment_id, therapist_id, troom_id, date, start_min, end_min, busy_end_min, status, source, stay_id, created_at, updated_at) "
                           "VALUES('ZS-LEGACY', ?, 1, 1, 2, ?, 600, 630, 645, 'booked', 'phone', ?, ?, ?)", gid, day(2), lid, store.now_iso(), store.now_iso())
        conn.close()
        ls = h.get(f'/api/hotel/stays/{lid}')[1]
        self.assertEqual(ls['registration'], {'required': 2, 'registered': 1, 'complete': False})
        self.assertIn(None, [x['name'] for x in h.get('/api/hotel/today')[1]['in_house'] if x['stay_id'] == lid])  # the missing place shows
        st, x = h.post(f'/api/hotel/stays/{lid}/occupants', {'guest': {'name': 'Legacy Companion'}})
        self.assertTrue(x['registration']['complete'])
        ls = h.get(f'/api/hotel/stays/{lid}')[1]
        self.assertEqual((ls['ref'], ls['guest_name'], ls['spa'][0]['ref'], ls['spa'][0]['guest_name']), ('ZR-LEGACY', 'Legacy Booker', 'ZS-LEGACY', 'Legacy Booker'))
        # fewer guests than registered people is refused
        self.assertEqual(h.post(f'/api/hotel/stays/{lid}/amend', {'guests': 1})[1]['error'], 'guests_registered')

    def test_migration_keeps_old_data(self):
        """Migration 002 on a database created with the first schema only."""
        path = os.path.join(TMP, 'legacy.db')
        conn = sqlite3.connect(path)
        with open(os.path.join(HERE, 'migrations', '001_init.sql'), encoding='utf-8') as f:
            conn.executescript(f.read())
        conn.executescript("""
            CREATE TABLE schema_migrations(name TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
            INSERT INTO schema_migrations VALUES('001_init.sql', '2026-01-01');
            INSERT INTO room_types(id, code, max_guests, draft) VALUES(1, 'king', 2, '{}');
            INSERT INTO guests(id, name, created_at) VALUES(1, 'Old In House', '2026-01-01'), (2, 'Old Future', '2026-01-01');
            INSERT INTO stays(id, ref, guest_id, room_type_id, check_in, check_out, guests, status, source, created_at, updated_at) VALUES
              (1, 'ZR-OLD001', 1, 1, '2026-11-29', '2026-12-02', 2, 'in_house', 'phone', '2026-01-01', '2026-01-01'),
              (2, 'ZR-OLD002', 2, 1, '2027-01-10', '2027-01-12', 2, 'confirmed', 'online', '2026-01-01', '2026-01-01');
        """)
        conn.commit()
        conn.close()
        c = store.connect(path)
        self.assertEqual(store.migrate(c), ['002_room_guests.sql', '003_facility_rules.sql'])
        self.assertEqual(store.q(c, 'SELECT stay_id, guest_id, position FROM stay_occupants'), [{'stay_id': 1, 'guest_id': 1, 'position': 1}])
        self.assertEqual([r['ref'] for r in store.q(c, 'SELECT ref FROM stays ORDER BY id')], ['ZR-OLD001', 'ZR-OLD002'])
        self.assertEqual(store.migrate(c), [])
        c.close()

    @staticmethod
    def _count(table, ref):
        conn = store.connect()
        n = store.q1(conn, f'SELECT COUNT(*) n FROM {table} WHERE ref=?', ref)['n']
        conn.close()
        return n

    @staticmethod
    def _appts(stay_id):
        conn = store.connect()
        out = {r['ref'] for r in store.q(conn, 'SELECT ref FROM appointments WHERE stay_id=?', stay_id)}
        conn.close()
        return out


class T4Spa(unittest.TestCase):
    def test_therapist_busy_through_cleanup(self):
        s = Client().login('spa')
        cat = s.get('/api/staff/catalog')[1]
        tr = next(t for t in cat['treatments'] if t['code'] == 'classic-60')
        d = day(3)
        st, a = Client().post('/api/public/appointments', {'treatment': 'classic-60', 'date': d, 'start_min': 600, 'name': 'Day Visitor', 'email': 'v@example.com'},
                              headers={'Idempotency-Key': uuid.uuid4().hex})
        self.assertEqual(st, 200, a)
        self.assertTrue(a['ref'].startswith('ZS-'))
        found = s.get('/api/spa/search?q=' + a['ref'])[1][0]
        self.assertEqual(found['stay_id'], None)
        th = found['therapist_id']
        day_view = s.get(f'/api/spa/day?date={d}')[1]
        self.assertIn(a['ref'], [x['ref'] for x in day_view['appointments']])
        end, busy_end = 600 + tr['duration_min'], 600 + tr['duration_min'] + tr['cleanup_min']
        for t in (600, 630, end, busy_end - 5):  # during the treatment and during cleanup
            st, x = s.post('/api/spa/appointments', {'treatment_id': tr['id'], 'date': d, 'start_min': t, 'therapist_ids': [th], 'source': 'phone',
                                                     'guest': {'name': 'X', 'phone': '+998900000001'}}, headers={'Idempotency-Key': uuid.uuid4().hex})
            self.assertEqual(st, 409, (t, x))
            self.assertEqual(x['error'], 'slot_taken')
            self.assertTrue(x['alternatives'])
        st, x = s.post('/api/spa/appointments', {'treatment_id': tr['id'], 'date': d, 'start_min': busy_end, 'therapist_ids': [th], 'source': 'walk_in',
                                                 'guest': {'name': 'Y', 'phone': '+998900000002'}}, headers={'Idempotency-Key': uuid.uuid4().hex})
        self.assertEqual(st, 200, x)
        slots = s.get(f"/api/spa/slots?treatment_id={tr['id']}&date={d}&therapist_id={th}")[1]['slots']
        self.assertFalse([x for x in slots if 600 - tr['duration_min'] - tr['cleanup_min'] < x['start_min'] < busy_end])

    def test_last_slot_race_and_retry(self):
        d = next(day(i) for i in range(12, 19) if store.weekday(day(i)) != 6)
        body = lambda n: {'treatment': 'stone-90', 'date': d, 'start_min': 600, 'name': f'Racer {n}', 'phone': '+998900000010'}  # noqa: E731
        res = parallel([(lambda n=n: Client().post('/api/public/appointments', body(n), headers={'Idempotency-Key': uuid.uuid4().hex})) for n in range(8)])
        self.assertEqual(sorted(x[0] for x in res), [200] + [409] * 7)
        self.assertTrue(all(x[1]['error'] == 'slot_taken' for x in res if x[0] == 409))
        # a retry with the same key returns the same booking and creates no second staff record
        key = uuid.uuid4().hex
        d2 = next(day(i) for i in range(19, 26) if store.weekday(day(i)) != 6)
        b2 = dict(body('retry'), date=d2)
        first = Client().post('/api/public/appointments', b2, headers={'Idempotency-Key': key})
        again = Client().post('/api/public/appointments', b2, headers={'Idempotency-Key': key})
        self.assertEqual((first[0], again[0]), (200, 200))
        self.assertEqual(first[1]['ref'], again[1]['ref'])
        refs = [x['ref'] for x in Client().login('spa').get(f'/api/spa/day?date={d2}')[1]['appointments']]
        self.assertEqual(refs.count(first[1]['ref']), 1)
        self.assertEqual(self._n(d2), 1)

    @staticmethod
    def _n(d):
        conn = store.connect()
        n = store.q1(conn, "SELECT COUNT(*) n FROM appointments WHERE date=? AND status!='cancelled'", d)['n']
        conn.close()
        return n

    def test_guest_reschedule_cancel_frees_slot(self):
        c = Client()
        d = next(day(i) for i in range(4, 11) if store.weekday(day(i)) != 6)  # the stone therapist has no Sunday shift
        # stone therapy needs the single stone set: the time is gone after one booking
        st, a = c.post('/api/public/appointments', {'treatment': 'stone-90', 'date': d, 'start_min': 660, 'name': 'Stone', 'phone': '+998900000003'},
                       headers={'Idempotency-Key': uuid.uuid4().hex})
        self.assertEqual(st, 200, a)
        times = lambda dd: [x['start_min'] for x in c.get(f'/api/public/spa/slots?treatment=stone-90&date={dd}')[1]['slots']]  # noqa: E731
        self.assertNotIn(660, times(d))
        tok = {'X-Booking-Token': a['token']}
        st, v = c.post('/api/public/booking/change', {'date': d, 'start_min': 900}, headers=tok)
        self.assertEqual((st, v.get('time')), (200, '15:00'), v)
        self.assertIn(660, times(d))
        self.assertNotIn(900, times(d))
        st, v = c.post('/api/public/booking/cancel', headers=tok)
        self.assertEqual((st, v['status']), (200, 'cancelled'))
        self.assertIn(900, times(d))
        s = Client().login('spa')
        self.assertEqual(next(x for x in s.get(f'/api/spa/day?date={d}')[1]['appointments'] if x['ref'] == a['ref'])['status'], 'cancelled')


class T5Manager(unittest.TestCase):
    def test_permissions(self):
        h, s, m, anon = Client().login('reception'), Client().login('spa'), Client().login('manager'), Client()
        for path in ('/api/admin/staff', '/api/admin/reports?from=2026-01-01&to=2026-01-02', '/api/admin/settings', '/api/admin/audit'):
            self.assertEqual(h.get(path)[0], 403, path)
            self.assertEqual(s.get(path)[0], 403, path)
            self.assertEqual(anon.get(path)[0], 401, path)
            self.assertEqual(m.get(path)[0], 200, path)
        self.assertEqual(h.post('/api/admin/staff', {'username': 'evil', 'name': 'E', 'role': 'manager', 'password': 'xxxxxxxxxxxx'})[0], 403)
        self.assertEqual(h.post('/api/admin/hours/1', {'days': [None] * 7})[0], 403)
        self.assertEqual(s.get('/api/hotel/today')[0], 403)
        self.assertEqual(h.get('/api/spa/day')[0], 403)
        # spa reception sees no hotel guest phone numbers when linking
        self.assertTrue(all('phone' not in x for x in s.get('/api/spa/stays?q=Guest')[1]))
        # no custom header = refused (cross-site form posts cannot add it)
        self.assertEqual(m.post('/api/admin/staff', {'username': 'x1', 'name': 'X', 'role': 'spa', 'password': 'xxxxxxxxxxxx'}, csrf=False)[0], 403)

    def test_staff_accounts(self):
        m = Client().login('manager')
        st, r = m.post('/api/admin/staff', {'username': 'newspa', 'name': 'New Spa', 'role': 'spa', 'password': PW})
        self.assertEqual(st, 200, r)
        n = Client().login('newspa')
        self.assertEqual(n.get('/api/spa/day')[0], 200)
        self.assertEqual(m.post(f"/api/admin/staff/{r['id']}", {'active': False})[0], 200)
        self.assertEqual(n.get('/api/spa/day')[0], 401)  # the session ends at once
        self.assertEqual(Client().post('/api/staff/login', {'username': 'newspa', 'password': PW})[0], 401)

    def test_hours_change(self):
        m, c = Client().login('manager'), Client()
        d = day(6)
        st, a = c.post('/api/public/appointments', {'treatment': 'back-30', 'date': d, 'start_min': 20 * 60, 'name': 'Late', 'phone': '+998900000004'},
                       headers={'Idempotency-Key': uuid.uuid4().hex})
        self.assertEqual(st, 200, a)
        spa = next(f for f in m.get('/api/admin/facilities')[1] if f['code'] == 'spa')
        st, x = m.post(f"/api/admin/hours/{spa['id']}", {'days': [{'open': '09:00', 'close': '19:00'}] * 7})
        self.assertEqual(st, 200, x)
        self.assertGreaterEqual(x['flagged'], 1)
        cat = c.get('/api/public/catalog')[1]
        self.assertEqual(next(f for f in cat['facilities'] if f['code'] == 'spa')['hours'][0], {'weekday': 0, 'open': '09:00', 'close': '19:00'})
        slots = c.get(f'/api/public/spa/slots?treatment=back-30&date={d}')[1]['slots']
        self.assertTrue(slots and max(x['start_min'] for x in slots) <= 19 * 60 - 30)
        st, x = c.post('/api/public/appointments', {'treatment': 'back-30', 'date': d, 'start_min': 19 * 60 + 30, 'name': 'Too late', 'phone': '+998900000005'},
                       headers={'Idempotency-Key': uuid.uuid4().hex})
        self.assertEqual((st, x['error']), (409, 'slot_taken'))
        flags = Client().login('spa').get('/api/flags')[1]
        self.assertIn(a['ref'], [f['ref'] for f in flags])
        self.assertEqual(Client().login('reception').post(f"/api/admin/hours/{spa['id']}", {'days': [None] * 7})[0], 403)
        m.post(f"/api/admin/hours/{spa['id']}", {'days': [{'open': '00:00', 'close': '24:00'}] * 7})
        audit = m.get('/api/admin/audit?entity=facilities')[1]
        self.assertEqual(audit[0]['action'], 'hours.update')

    def test_facility_rules_need_confirmation(self):
        m, c = Client().login('manager'), Client()
        gym = lambda: next(f for f in c.get('/api/public/catalog')[1]['facilities'] if f['code'] == 'gym')  # noqa: E731
        self.assertIsNone(gym()['rules'])  # the default "guests only / included" is not a verified fact
        fid = next(f for f in m.get('/api/admin/facilities')[1] if f['code'] == 'gym')['id']
        self.assertEqual(Client().login('spa').post(f'/api/admin/facilities/{fid}', {'rules_confirmed': True})[0], 403)
        self.assertEqual(m.post(f'/api/admin/facilities/{fid}', {'rules_confirmed': True, 'guests_only': True, 'included': True, 'mode': 'open'})[0], 200)
        self.assertEqual(gym()['rules'], {'mode': 'open', 'capacity': None, 'session_min': None, 'guests_only': 1, 'included': 1})
        st, x = m.post('/api/admin/closures', {'target': 'facility', 'target_id': fid, 'start_date': day(5), 'end_date': day(6), 'reason': 'service'})
        self.assertEqual(st, 200, x)
        self.assertIn({'from': day(5), 'to': day(6)}, gym()['closures'])
        self.assertNotIn('reason', str(gym()['closures']))
        m.post(f"/api/admin/closures/{x['id']}", {'active': False})
        m.post(f'/api/admin/facilities/{fid}', {'rules_confirmed': False})
        self.assertIsNone(gym()['rules'])

    def test_site_photo_upload(self):
        import base64
        png = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==')  # 1x1 test pixel
        m = Client().login('manager')
        def up(c, data, ctype='image/png'):
            rq = urllib.request.Request(BASE + '/api/admin/photos', data=data, method='POST', headers={'Content-Type': ctype, 'X-ZL': '1'})
            try:
                with c.op.open(rq, timeout=30) as r:
                    return r.status, json.loads(r.read())
            except urllib.error.HTTPError as e:
                return e.code, json.loads(e.read() or b'{}')
        st, x = up(m, png)
        self.assertEqual(st, 200, x)
        self.assertRegex(x['path'], r'^assets/img/up-[0-9a-f]{20}\.png$')
        path = os.path.join(store.ROOT, x['path'])
        try:
            self.assertEqual(urllib.request.urlopen(BASE + '/' + x['path']).read(), png)  # served like any site picture
            self.assertEqual(up(m, png)[1]['path'], x['path'])  # same file -> same name, stored once
            self.assertEqual(up(m, b'%PDF-1.4 not a photo', 'image/jpeg')[0], 415)
            self.assertEqual(up(Client().login('reception'), png)[0], 403)
            self.assertEqual(up(Client().login('spa'), png)[0], 403)
            self.assertEqual(up(Client(), png)[0], 401)
            audit = m.get('/api/admin/audit')[1]
            self.assertTrue(any(a['action'] == 'photo.upload' for a in audit))
        finally:
            os.remove(path)

    def test_content_draft_preview_publish(self):
        m, anon = Client().login('manager'), Client()
        king = next(x for x in m.get('/api/admin/content')[1] if x['kind'] == 'room_types' and x['code'] == 'king')
        draft = dict(king['draft'], price=1500000)
        self.assertEqual(m.post(f"/api/admin/content/room_types/{king['id']}", {'draft': draft})[0], 200)
        price = lambda c, q='': next(x for x in c.get('/api/public/catalog' + q)[1]['room_types'] if x['code'] == 'king')['content'].get('price')  # noqa: E731
        self.assertIsNone(price(anon))                      # guests still see the published version
        self.assertIsNone(price(anon, '?preview=1'))        # preview needs a manager session
        self.assertEqual(price(m, '?preview=1'), 1500000)   # the manager previews the draft
        self.assertEqual(Client().login('reception').post(f"/api/admin/content/room_types/{king['id']}/publish")[0], 403)
        self.assertEqual(m.post(f"/api/admin/content/room_types/{king['id']}/publish")[0], 200)
        self.assertEqual(price(anon), 1500000)
        self.assertEqual(m.get('/api/admin/audit?entity=room_types')[1][0]['action'], 'content.publish')

    def test_reports(self):
        m = Client().login('manager')
        st, r = m.get(f'/api/admin/reports?from={store.today()}&to={day(30)}')
        self.assertEqual(st, 200, r)
        self.assertEqual(len(r['occupancy']), 31)
        self.assertTrue(r['therapists'])


if __name__ == '__main__':
    unittest.main(verbosity=2)
