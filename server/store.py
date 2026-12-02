"""Database and booking rules for the Ziyorat booking system. Python standard library only.

Every write runs inside `with tx(conn):` = BEGIN IMMEDIATE. SQLite then lets one writer in at a
time, so "check availability, then insert" cannot interleave between two requests: the second
request waits, re-reads, and sees the first booking. That is what stops two people from taking
the last room, therapist, treatment room, equipment unit or amenity place.
"""
import datetime as dt
import glob
import hashlib
import json
import os
import re
import secrets
import sqlite3

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DEFAULT_DB = os.path.join(ROOT, 'data', 'ziyorat.db')

try:
    from zoneinfo import ZoneInfo
    TZ = ZoneInfo('Asia/Tashkent')
except Exception:  # Windows without the tzdata package
    TZ = dt.timezone(dt.timedelta(hours=5))  # shortcut: Uzbekistan is UTC+5 with no daylight saving time since 1992

LANGS = ('ru', 'en', 'uz')
ACTIVE_STAY = ('confirmed', 'in_house')
BUSY_APPT = ('booked', 'arrived', 'completed')
DEFAULT_SETTINGS = {
    'checkin_time': '14:00',
    'checkout_time': '12:00',
    'room_change_cutoff_hours': 24,   # guests may change/cancel online until N hours before check-in time
    'spa_change_cutoff_hours': 3,     # ... and until N hours before a spa appointment
    'spa_slot_step_min': 15,
    'spa_online_lead_min': 60,        # online spa bookings start at least N minutes from now
    'max_nights': 30,
    'room_days_ahead': 365,
    'spa_days_ahead': 60,
    'contact_phone': '+998 90 633 89 00',
    'contact_address': 'Dodxox 2A, Fergana, Uzbekistan',
    'contact_instagram': 'ziyorat.luxury.hotel',
}


# ---------------------------------------------------------------- errors, time, small helpers
class ApiError(Exception):
    def __init__(self, status, code, message='', **extra):
        super().__init__(message or code)
        self.status, self.code, self.message, self.extra = status, code, message or code, extra


def now():
    return dt.datetime.now(TZ)


def today():
    return now().date().isoformat()


def now_iso():
    return now().isoformat(timespec='seconds')


def now_min():
    n = now()
    return n.hour * 60 + n.minute


def pdate(s, name='date'):
    try:
        return dt.date.fromisoformat(str(s))
    except (TypeError, ValueError):
        raise ApiError(400, 'bad_date', f'Неверная дата: {name}')


def add_days(s, n):
    return (pdate(s) + dt.timedelta(days=n)).isoformat()


def nights(ci, co):
    a, b = pdate(ci), pdate(co)
    return [(a + dt.timedelta(days=i)).isoformat() for i in range((b - a).days)]


def weekday(s):
    return pdate(s).weekday()


def hm(m):
    return '%02d:%02d' % divmod(int(m), 60) if m is not None else None


def parse_hm(v, name='time', optional=False):
    if v in (None, ''):
        if optional:
            return None
        raise ApiError(400, 'bad_time', f'Укажите время: {name}')
    if isinstance(v, int):
        m = v
    else:
        mt = re.fullmatch(r'(\d{1,2}):(\d{2})', str(v).strip())
        if not mt:
            raise ApiError(400, 'bad_time', f'Неверное время: {name}')
        m = int(mt.group(1)) * 60 + int(mt.group(2))
    if not 0 <= m <= 24 * 60:
        raise ApiError(400, 'bad_time', f'Неверное время: {name}')
    return m


def overlaps(a1, a2, b1, b2):
    return a1 < b2 and b1 < a2


def jload(s):
    return json.loads(s) if s else None


def q(conn, sql, *args):
    return [dict(r) for r in conn.execute(sql, args)]


def q1(conn, sql, *args):
    r = conn.execute(sql, args).fetchone()
    return dict(r) if r else None


def ex(conn, sql, *args):
    return conn.execute(sql, args)


def hash_token(t):
    return hashlib.sha256(t.encode()).hexdigest()


def new_token():
    t = secrets.token_urlsafe(24)
    return t, hash_token(t)


REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'


def new_ref(conn, table, prefix):
    while True:
        ref = prefix + '-' + ''.join(secrets.choice(REF_ALPHABET) for _ in range(6))
        if not q1(conn, f'SELECT 1 FROM {table} WHERE ref=?', ref):
            return ref


def norm_ref(s):
    s = re.sub(r'[^A-Za-z0-9]', '', str(s or '')).upper()
    return s[:2] + '-' + s[2:] if len(s) > 2 else s


# ---------------------------------------------------------------- connection, transactions, migrations
def connect(path=None):
    path = path or os.environ.get('ZIYORAT_DB') or DEFAULT_DB
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    conn = sqlite3.connect(path, isolation_level=None, timeout=20, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute('PRAGMA journal_mode=WAL')
    conn.execute('PRAGMA foreign_keys=ON')
    conn.execute('PRAGMA busy_timeout=20000')
    return conn


class tx:
    """BEGIN IMMEDIATE ... COMMIT; rolls back on any exception (the original booking stays intact)."""

    def __init__(self, conn):
        self.conn = conn

    def __enter__(self):
        self.conn.execute('BEGIN IMMEDIATE')
        return self.conn

    def __exit__(self, et, ev, tb):
        self.conn.execute('COMMIT' if et is None else 'ROLLBACK')
        return False


def migrate(conn):
    conn.execute('CREATE TABLE IF NOT EXISTS schema_migrations(name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)')
    done = {r['name'] for r in q(conn, 'SELECT name FROM schema_migrations')}
    applied = []
    for path in sorted(glob.glob(os.path.join(HERE, 'migrations', '*.sql'))):
        name = os.path.basename(path)
        if name in done:
            continue
        with open(path, encoding='utf-8') as f:
            sql = f.read()
        conn.executescript('BEGIN IMMEDIATE;\n' + sql + "\nINSERT INTO schema_migrations VALUES('" + name + "', '" + now_iso() + "');\nCOMMIT;")
        applied.append(name)
    return applied


# ---------------------------------------------------------------- audit, settings, idempotency, flags
def log(conn, user, action, entity=None, eid=None, details=None):
    actor = f"{user['name']} ({user['role']})" if user else 'guest (online)'
    ex(conn, 'INSERT INTO audit(at,staff_id,actor,action,entity,entity_id,details) VALUES(?,?,?,?,?,?,?)',
       now_iso(), user['id'] if user else None, actor, action, entity, eid,
       json.dumps(details, ensure_ascii=False) if details else None)


def settings(conn):
    s = dict(DEFAULT_SETTINGS)
    for r in q(conn, 'SELECT key, value FROM settings'):
        s[r['key']] = json.loads(r['value'])
    return s


def idem_get(conn, key, scope):
    if not key:
        return None
    r = q1(conn, 'SELECT scope, response FROM idempotency WHERE key=?', key)
    if not r:
        return None
    if r['scope'] != scope:
        raise ApiError(409, 'idempotency_conflict', 'Ключ запроса уже использован для другой операции')
    return json.loads(r['response'])


def idem_put(conn, key, scope, response):
    if key:
        ex(conn, "DELETE FROM idempotency WHERE created_at < ?", (now() - dt.timedelta(days=2)).isoformat(timespec='seconds'))
        ex(conn, 'INSERT INTO idempotency(key,scope,response,created_at) VALUES(?,?,?,?)', key, scope, json.dumps(response), now_iso())


def check_idem_key(key):
    if key is not None and not re.fullmatch(r'[A-Za-z0-9_-]{8,80}', str(key)):
        raise ApiError(400, 'bad_idempotency_key', 'Неверный ключ запроса')
    return key or None


def add_flag(conn, entity, eid, kind, message):
    if q1(conn, 'SELECT 1 FROM flags WHERE entity=? AND entity_id=? AND kind=? AND message=? AND resolved_at IS NULL',
          entity, eid, kind, message):
        return 0
    ex(conn, 'INSERT INTO flags(entity,entity_id,kind,message,created_at) VALUES(?,?,?,?,?)', entity, eid, kind, message, now_iso())
    return 1


def open_flags(conn, entity, eid=None):
    if eid is None:
        return q(conn, 'SELECT * FROM flags WHERE entity=? AND resolved_at IS NULL ORDER BY id DESC', entity)
    return q(conn, 'SELECT * FROM flags WHERE entity=? AND entity_id=? AND resolved_at IS NULL ORDER BY id', entity, eid)


# ---------------------------------------------------------------- input validation
def s_req(v, name, maxlen=200):
    v = (str(v).strip() if v is not None else '')
    if not v:
        raise ApiError(400, 'missing_' + name, f'Заполните поле: {name}')
    return v[:maxlen]


def s_opt(v, maxlen=500):
    v = str(v).strip() if v is not None else ''
    return v[:maxlen] or None


def i_req(v, name, lo=None, hi=None):
    try:
        n = int(v)
    except (TypeError, ValueError):
        raise ApiError(400, 'bad_' + name, f'Неверное число: {name}')
    if (lo is not None and n < lo) or (hi is not None and n > hi):
        raise ApiError(400, 'bad_' + name, f'Недопустимое значение: {name}')
    return n


def guest_fields(g):
    g = g or {}
    name = s_req(g.get('name'), 'name', 120)
    phone = s_opt(g.get('phone'), 40)
    email = s_opt(g.get('email'), 160)
    if phone and not re.fullmatch(r'\+?[\d\s()\-]{7,25}', phone):
        raise ApiError(400, 'bad_phone', 'Неверный номер телефона')
    if email and not re.fullmatch(r'[^@\s]+@[^@\s]+\.[^@\s]+', email):
        raise ApiError(400, 'bad_email', 'Неверный e-mail')
    if not phone and not email:
        raise ApiError(400, 'missing_contact', 'Укажите телефон или e-mail')
    return name, phone, email


def new_guest(conn, g):
    name, phone, email = guest_fields(g)
    return ex(conn, 'INSERT INTO guests(name,phone,email,created_at) VALUES(?,?,?,?)', name, phone, email, now_iso()).lastrowid


def content_of(row, preview=False):
    return jload(row['draft'] if preview else row['published']) or jload(row['draft']) or {}


def tname(c, lang='ru'):
    n = (c or {}).get('name') or {}
    return n.get(lang) or n.get('ru') or ''


# ================================================================ ROOMS
def type_nightly(conn, type_id, ci, co, exclude=None):
    """Free units of one room type for every night in [ci, co)."""
    room_ids = {r['id'] for r in q(conn, 'SELECT id FROM rooms WHERE room_type_id=? AND active=1', type_id)}
    blocks = q(conn, 'SELECT room_id, start_date, end_date FROM room_blocks WHERE active=1 AND start_date<? AND end_date>?', co, ci)
    stays = q(conn, "SELECT check_in, check_out FROM stays WHERE room_type_id=? AND status IN ('confirmed','in_house') "
                    "AND check_in<? AND check_out>? AND id IS NOT ?", type_id, co, ci, exclude)
    out = {}
    for n in nights(ci, co):
        blocked = {b['room_id'] for b in blocks if b['start_date'] <= n < b['end_date'] and b['room_id'] in room_ids}
        sold = sum(1 for s in stays if s['check_in'] <= n < s['check_out'])
        out[n] = len(room_ids) - len(blocked) - sold
    return out


def type_free(conn, type_id, ci, co, exclude=None):
    f = type_nightly(conn, type_id, ci, co, exclude)
    return min(f.values()) if f else 0


def room_conflicts(conn, room_id, ci, co, exclude=None):
    """What stops a specific room from being used for the nights [ci, co)."""
    out = []
    for s in q(conn, "SELECT ref, check_in, check_out FROM stays WHERE room_id=? AND status IN ('confirmed','in_house') "
                     "AND check_in<? AND check_out>? AND id IS NOT ?", room_id, co, ci, exclude):
        out.append(f"занят бронью {s['ref']} ({s['check_in']} – {s['check_out']})")
    for b in q(conn, 'SELECT start_date, end_date, reason FROM room_blocks WHERE room_id=? AND active=1 AND start_date<? AND end_date>?',
               room_id, co, ci):
        out.append(f"на обслуживании {b['start_date']} – {b['end_date']}" + (f" ({b['reason']})" if b['reason'] else ''))
    return out


def free_rooms(conn, type_id, ci, co, exclude=None):
    return [r for r in q(conn, 'SELECT id, number, clean FROM rooms WHERE room_type_id=? AND active=1 ORDER BY number', type_id)
            if not room_conflicts(conn, r['id'], ci, co, exclude)]


def check_stay_dates(conn, ci, co, staff=False, in_house=False):
    st = settings(conn)
    a, b = pdate(ci, 'check_in'), pdate(co, 'check_out')
    t = pdate(today())
    if b <= a:
        raise ApiError(400, 'dates_order', 'Дата выезда должна быть позже даты заезда')
    if (b - a).days > int(st['max_nights']):
        raise ApiError(400, 'too_long', f"Не больше {st['max_nights']} ночей за одно бронирование")
    if not in_house and a < t:
        raise ApiError(400, 'past_date', 'Дата заезда уже прошла')
    if in_house and b <= t:
        raise ApiError(400, 'past_date', 'Дата выезда должна быть позже сегодняшней')
    if not staff and (a - t).days > int(st['room_days_ahead']):
        raise ApiError(400, 'too_far', 'Слишком далёкая дата')


def room_type_row(conn, type_id=None, code=None, public=False):
    r = q1(conn, 'SELECT * FROM room_types WHERE ' + ('id=?' if type_id else 'code=?'), type_id or code)
    if not r or not r['active'] or (public and not r['published']):
        raise ApiError(404, 'room_type_not_found', 'Тип номера не найден')
    return r


def room_alternatives(conn, ci, co, guests, exclude=None, public=False):
    out = []
    for rt in q(conn, 'SELECT * FROM room_types WHERE active=1 AND max_guests>=? ORDER BY sort, id', guests):
        if public and not rt['published']:
            continue
        if type_free(conn, rt['id'], ci, co, exclude) > 0:
            out.append({'id': rt['id'], 'code': rt['code'], 'name': content_of(rt).get('name')})
    return out


def stay_public(conn, s, token=None):
    rt = q1(conn, 'SELECT * FROM room_types WHERE id=?', s['room_type_id'])
    st = settings(conn)
    out = {'kind': 'stay', 'ref': s['ref'], 'status': s['status'], 'check_in': s['check_in'], 'check_out': s['check_out'],
           'nights': len(nights(s['check_in'], s['check_out'])), 'guests': s['guests'],
           'room_type': {'code': rt['code'], 'name': content_of(rt).get('name'), 'photo': content_of(rt).get('photo')},
           'checkin_time': st['checkin_time'], 'checkout_time': st['checkout_time'],
           'contact': {'phone': st['contact_phone'], 'address': st['contact_address'], 'instagram': st['contact_instagram']}}
    if token:
        out['token'] = token
    return out


def create_stay(conn, user, data, source, idem=None, public=False):
    idem = check_idem_key(idem)
    guests = i_req(data.get('guests'), 'guests', 1, 20)
    ci, co = str(data.get('check_in') or ''), str(data.get('check_out') or '')
    with tx(conn):
        prev = idem_get(conn, idem, 'stay')
        if prev:
            return prev
        check_stay_dates(conn, ci, co, staff=not public)
        rt = room_type_row(conn, type_id=data.get('room_type_id'), code=data.get('room_type'), public=public)
        if guests > rt['max_guests']:
            raise ApiError(409, 'too_many_guests', f"В этом номере максимум {rt['max_guests']} гостя",
                           alternatives=room_alternatives(conn, ci, co, guests, public=public))
        if type_free(conn, rt['id'], ci, co) < 1:
            raise ApiError(409, 'no_availability', 'На эти даты номеров этого типа не осталось',
                           alternatives=room_alternatives(conn, ci, co, guests, public=public))
        room_id = data.get('room_id') or None
        if room_id:
            room = q1(conn, 'SELECT * FROM rooms WHERE id=? AND active=1', room_id)
            if not room or room['room_type_id'] != rt['id']:
                raise ApiError(400, 'bad_room', 'Номер не подходит к выбранному типу')
            c = room_conflicts(conn, room_id, ci, co)
            if c:
                raise ApiError(409, 'room_taken', 'Номер ' + room['number'] + ': ' + '; '.join(c),
                               rooms=free_rooms(conn, rt['id'], ci, co))
        gid = new_guest(conn, data.get('guest') or data)
        ref = new_ref(conn, 'stays', 'ZR')
        token, th = new_token()
        sid = ex(conn, 'INSERT INTO stays(ref,token_hash,guest_id,room_type_id,room_id,check_in,check_out,guests,status,source,lang,notes,created_at,updated_at) '
                       "VALUES(?,?,?,?,?,?,?,?,'confirmed',?,?,?,?,?)",
                 ref, th, gid, rt['id'], room_id, ci, co, guests, source, s_opt(data.get('lang'), 2),
                 s_opt(data.get('notes'), 1000), now_iso(), now_iso()).lastrowid
        log(conn, user, 'stay.create', 'stay', sid, {'ref': ref, 'source': source, 'room_type': rt['code'], 'check_in': ci,
                                                      'check_out': co, 'guests': guests, 'room_id': room_id})
        resp = stay_public(conn, q1(conn, 'SELECT * FROM stays WHERE id=?', sid), token)
        resp['id'] = sid
        idem_put(conn, idem, 'stay', resp)
        return resp


def flag_linked_appointments(conn, s):
    n = 0
    for a in q(conn, "SELECT id, ref, date FROM appointments WHERE stay_id=? AND status IN ('booked','arrived')", s['id']):
        if s['status'] in ('cancelled', 'no_show'):
            n += add_flag(conn, 'appointment', a['id'], 'stay_changed', f"Бронь {s['ref']} отменена или гость не приехал: проверьте запись {a['ref']}")
        elif not (s['check_in'] <= a['date'] <= s['check_out']):
            n += add_flag(conn, 'appointment', a['id'], 'stay_changed',
                          f"Даты проживания {s['ref']} изменились ({s['check_in']} – {s['check_out']}), запись {a['ref']} на {a['date']}")
    return n


def amend_stay(conn, user, sid, ch, by_guest=False):
    with tx(conn):
        s = q1(conn, 'SELECT * FROM stays WHERE id=?', sid)
        if not s:
            raise ApiError(404, 'not_found', 'Бронь не найдена')
        if s['status'] not in ACTIVE_STAY:
            raise ApiError(409, 'not_editable', 'Эту бронь уже нельзя изменить')
        in_house = s['status'] == 'in_house'
        ci = str(ch.get('check_in') or s['check_in'])
        co = str(ch.get('check_out') or s['check_out'])
        type_id = int(ch.get('room_type_id') or s['room_type_id'])
        if ch.get('room_type') and not ch.get('room_type_id'):
            type_id = room_type_row(conn, code=ch['room_type'], public=by_guest)['id']
        guests = i_req(ch.get('guests', s['guests']), 'guests', 1, 20)
        if in_house and (ci != s['check_in'] or type_id != s['room_type_id']):
            raise ApiError(409, 'in_house', 'Гость уже заселён: можно изменить только дату выезда или переселить в другой номер')
        check_stay_dates(conn, ci, co, staff=not by_guest, in_house=in_house)
        rt = room_type_row(conn, type_id=type_id, public=by_guest)
        if guests > rt['max_guests']:
            raise ApiError(409, 'too_many_guests', f"В этом номере максимум {rt['max_guests']} гостя",
                           alternatives=room_alternatives(conn, ci, co, guests, sid, by_guest))
        registered = q1(conn, 'SELECT COUNT(*) n FROM stay_occupants WHERE stay_id=?', sid)['n']
        if guests < registered:
            raise ApiError(409, 'guests_registered', f'В номере уже зарегистрировано гостей: {registered}. '
                                                      'Чтобы уменьшить число гостей, сначала уберите лишнюю регистрацию.')
        nights_changed = (ci, co, type_id) != (s['check_in'], s['check_out'], s['room_type_id'])
        room_id = s['room_id']
        if nights_changed:
            if type_free(conn, type_id, ci, co, exclude=sid) < 1:
                raise ApiError(409, 'no_availability', 'На новые даты свободных номеров этого типа нет',
                               alternatives=room_alternatives(conn, ci, co, guests, sid, by_guest))
            if room_id and type_id != s['room_type_id']:
                room_id = None  # a different category: reception assigns a new room
            elif room_id:
                c = room_conflicts(conn, room_id, ci, co, exclude=sid)
                if c and (by_guest and not in_house):
                    room_id = None
                    add_flag(conn, 'stay', sid, 'room_unassigned', f"Гость изменил даты {s['ref']}: прежний номер занят, назначьте новый")
                elif c:
                    room = q1(conn, 'SELECT number FROM rooms WHERE id=?', room_id)
                    raise ApiError(409, 'room_taken', f"Номер {room['number']}: " + '; '.join(c) + '. Переселите гостя или выберите другие даты.',
                                   rooms=free_rooms(conn, type_id, ci, co, exclude=sid))
        upd = {'check_in': ci, 'check_out': co, 'room_type_id': type_id, 'guests': guests, 'room_id': room_id}
        if 'notes' in ch and not by_guest:
            upd['notes'] = s_opt(ch.get('notes'), 1000)
        diff = {k: [s[k], v] for k, v in upd.items() if s[k] != v}
        if ch.get('guest') and not by_guest:
            name, phone, email = guest_fields(ch['guest'])
            ex(conn, 'UPDATE guests SET name=?, phone=?, email=? WHERE id=?', name, phone, email, s['guest_id'])
            diff['guest'] = 'contact details updated'
        if not diff:
            return {'ok': True, 'changed': False}
        sets = ', '.join(f'{k}=?' for k in upd)
        ex(conn, f'UPDATE stays SET {sets}, updated_at=? WHERE id=?', *upd.values(), now_iso(), sid)
        log(conn, user, 'stay.amend' if not by_guest else 'stay.amend_by_guest', 'stay', sid, diff)
        s2 = q1(conn, 'SELECT * FROM stays WHERE id=?', sid)
        flagged = flag_linked_appointments(conn, s2) if (ci, co) != (s['check_in'], s['check_out']) else 0
        return {'ok': True, 'changed': True, 'flagged': flagged}


def stay_set_status(conn, user, sid, action):
    with tx(conn):
        s = q1(conn, 'SELECT * FROM stays WHERE id=?', sid)
        if not s:
            raise ApiError(404, 'not_found', 'Бронь не найдена')
        t = today()
        if action == 'cancel':
            if s['status'] != 'confirmed':
                raise ApiError(409, 'bad_status', 'Отменить можно только подтверждённую бронь до заезда')
            ex(conn, "UPDATE stays SET status='cancelled', cancelled_at=?, updated_at=? WHERE id=?", now_iso(), now_iso(), sid)
        elif action == 'no_show':
            if s['status'] != 'confirmed' or s['check_in'] > t:
                raise ApiError(409, 'bad_status', 'Неявку можно отметить только в день заезда или позже')
            ex(conn, "UPDATE stays SET status='no_show', updated_at=? WHERE id=?", now_iso(), sid)
        elif action == 'checkin':
            if s['status'] != 'confirmed':
                raise ApiError(409, 'bad_status', 'Заселить можно только подтверждённую бронь')
            if not (s['check_in'] <= t < s['check_out']):
                raise ApiError(409, 'not_today', f"Заезд по брони — {s['check_in']}, сегодня {t}")
            if not s['room_id']:
                raise ApiError(409, 'no_room', 'Сначала назначьте номер')
            room = q1(conn, 'SELECT * FROM rooms WHERE id=?', s['room_id'])
            if not room['clean']:
                raise ApiError(409, 'room_not_ready', f"Номер {room['number']} ещё не убран")
            if q1(conn, "SELECT 1 FROM stays WHERE room_id=? AND status='in_house' AND id<>?", room['id'], sid):
                raise ApiError(409, 'room_occupied', f"В номере {room['number']} ещё живёт гость")
            if room_conflicts(conn, room['id'], t, add_days(t, 1), exclude=sid):
                raise ApiError(409, 'room_blocked', f"Номер {room['number']} сегодня недоступен")
            ex(conn, "UPDATE stays SET status='in_house', checked_in_at=?, updated_at=? WHERE id=?", now_iso(), now_iso(), sid)
        elif action == 'checkout':
            if s['status'] != 'in_house':
                raise ApiError(409, 'bad_status', 'Выселить можно только проживающего гостя')
            co = max(t, add_days(s['check_in'], 1)) if t < s['check_out'] else s['check_out']  # early departure frees the rest
            ex(conn, "UPDATE stays SET status='checked_out', checked_out_at=?, check_out=?, updated_at=? WHERE id=?", now_iso(), co, now_iso(), sid)
            ex(conn, 'UPDATE rooms SET clean=0 WHERE id=?', s['room_id'])
        else:
            raise ApiError(400, 'bad_action', 'Неизвестное действие')
        log(conn, user, 'stay.' + action, 'stay', sid, {'ref': s['ref'], 'from': s['status']})
        s2 = q1(conn, 'SELECT * FROM stays WHERE id=?', sid)
        flag_linked_appointments(conn, s2)
        return {'ok': True, 'status': s2['status']}


def assign_room(conn, user, sid, room_id):
    with tx(conn):
        s = q1(conn, 'SELECT * FROM stays WHERE id=?', sid)
        if not s or s['status'] not in ACTIVE_STAY:
            raise ApiError(409, 'bad_status', 'Номер можно назначить только активной брони')
        if room_id in (None, '', 0):
            if s['status'] == 'in_house':
                raise ApiError(409, 'in_house', 'Гость уже живёт в номере')
            ex(conn, 'UPDATE stays SET room_id=NULL, updated_at=? WHERE id=?', now_iso(), sid)
            log(conn, user, 'stay.unassign', 'stay', sid, {'ref': s['ref']})
            return {'ok': True}
        room = q1(conn, 'SELECT * FROM rooms WHERE id=? AND active=1', room_id)
        if not room or room['room_type_id'] != s['room_type_id']:
            raise ApiError(400, 'bad_room', 'Номер другого типа: сначала измените тип в брони')
        t = today()
        start = max(s['check_in'], t) if s['status'] == 'in_house' else s['check_in']
        c = room_conflicts(conn, room['id'], start, s['check_out'], exclude=sid)
        if c:
            raise ApiError(409, 'room_taken', f"Номер {room['number']}: " + '; '.join(c),
                           rooms=free_rooms(conn, s['room_type_id'], start, s['check_out'], exclude=sid))
        if s['status'] == 'in_house':
            if not room['clean']:
                raise ApiError(409, 'room_not_ready', f"Номер {room['number']} ещё не убран")
            if q1(conn, "SELECT 1 FROM stays WHERE room_id=? AND status='in_house' AND id<>?", room['id'], sid):
                raise ApiError(409, 'room_occupied', f"В номере {room['number']} живёт гость")
            if s['room_id'] and s['room_id'] != room['id']:
                ex(conn, 'UPDATE rooms SET clean=0 WHERE id=?', s['room_id'])  # the room the guest left needs cleaning
        old = q1(conn, 'SELECT number FROM rooms WHERE id=?', s['room_id']) if s['room_id'] else None
        ex(conn, 'UPDATE stays SET room_id=?, updated_at=? WHERE id=?', room['id'], now_iso(), sid)
        log(conn, user, 'stay.move' if old else 'stay.assign', 'stay', sid, {'ref': s['ref'], 'from': old and old['number'], 'to': room['number']})
        ex(conn, "UPDATE flags SET resolved_at=?, resolved_by=? WHERE entity='stay' AND entity_id=? AND kind='room_unassigned' AND resolved_at IS NULL",
           now_iso(), user['id'] if user else None, sid)
        return {'ok': True}


def set_room_clean(conn, user, room_id, clean):
    with tx(conn):
        r = q1(conn, 'SELECT * FROM rooms WHERE id=?', room_id)
        if not r:
            raise ApiError(404, 'not_found', 'Номер не найден')
        ex(conn, 'UPDATE rooms SET clean=? WHERE id=?', 1 if clean else 0, room_id)
        log(conn, user, 'room.clean' if clean else 'room.dirty', 'room', room_id, {'number': r['number']})
    return {'ok': True}


def add_room_block(conn, user, room_id, start, end, reason):
    if pdate(end) <= pdate(start):
        raise ApiError(400, 'dates_order', 'Конец блокировки должен быть позже начала')
    with tx(conn):
        r = q1(conn, 'SELECT * FROM rooms WHERE id=?', room_id)
        if not r:
            raise ApiError(404, 'not_found', 'Номер не найден')
        bid = ex(conn, 'INSERT INTO room_blocks(room_id,start_date,end_date,reason,created_at,created_by) VALUES(?,?,?,?,?,?)',
                 room_id, start, end, s_opt(reason, 200), now_iso(), user['id']).lastrowid
        log(conn, user, 'room.block', 'room', room_id, {'number': r['number'], 'from': start, 'to': end, 'reason': reason})
        flagged = revalidate(conn)
    return {'ok': True, 'id': bid, 'flagged': flagged}


# ================================================================ FACILITIES, HOURS, CLOSURES
def facility(conn, code=None, fid=None):
    return q1(conn, 'SELECT * FROM facilities WHERE ' + ('code=?' if code else 'id=?'), code or fid)


def hours_for(conn, fid, date):
    h = q1(conn, 'SELECT open_min, close_min FROM facility_hours WHERE facility_id=? AND weekday=?', fid, weekday(date))
    return (h['open_min'], h['close_min']) if h else None


def in_season(f, date):
    if not f['season_from'] or not f['season_to']:
        return True
    md = date[5:]
    a, b = f['season_from'], f['season_to']
    return a <= md <= b if a <= b else (md >= a or md <= b)


def closure_windows(conn, target, tid, date):
    """[(from_min, to_min, reason)] of active closures for one target on one date."""
    out = []
    for c in q(conn, 'SELECT * FROM closures WHERE active=1 AND target=? AND target_id=? AND start_date<=? AND end_date>=?', target, tid, date, date):
        a = c['start_min'] if (c['start_min'] is not None and c['start_date'] == date) else 0
        b = c['end_min'] if (c['end_min'] is not None and c['end_date'] == date) else 24 * 60
        out.append((a, b, c['reason'] or ''))
    return out


def blocked_by(windows, a, b):
    return next((w for w in windows if overlaps(a, b, w[0], w[1])), None)


def open_window(conn, f, date):
    """Opening hours that apply on a date, or None (closed, out of season, inactive)."""
    if not f['active'] or not in_season(f, date):
        return None
    return hours_for(conn, f['id'], date)


# ================================================================ SPA
class SpaDay:
    """Everything needed to test spa start times for one date, read once."""

    def __init__(self, conn, date, exclude=None):
        self.conn, self.date, self.exclude = conn, date, exclude
        self.spa = facility(conn, 'spa')
        self.hours = open_window(conn, self.spa, date) if self.spa else None
        self.spa_closed = closure_windows(conn, 'facility', self.spa['id'], date) if self.spa else []
        wd = weekday(date)
        self.therapists = {t['id']: t for t in q(conn, 'SELECT * FROM therapists WHERE active=1')}
        self.shifts = {}
        for sh in q(conn, 'SELECT * FROM shifts WHERE weekday=?', wd):
            self.shifts.setdefault(sh['therapist_id'], []).append(sh)
        self.skills = {}
        for r in q(conn, 'SELECT * FROM therapist_skills'):
            self.skills.setdefault(r['treatment_id'], set()).add(r['therapist_id'])
        self.rooms = q(conn, 'SELECT * FROM treatment_rooms WHERE active=1 ORDER BY id')
        self.equipment = {e['id']: e for e in q(conn, 'SELECT * FROM equipment')}
        self.closed = {}
        for kind, ids in (('therapist', self.therapists), ('troom', [r['id'] for r in self.rooms]), ('equipment', self.equipment)):
            for i in ids:
                self.closed[(kind, i)] = closure_windows(conn, kind, i, date)
        self.appts = q(conn, "SELECT a.*, t.equipment_id FROM appointments a JOIN treatments t ON t.id=a.treatment_id "
                             "WHERE a.date=? AND a.status IN ('booked','arrived','completed') AND a.id IS NOT ?", date, exclude)

    def busy(self, field, value, a, b):
        return any(overlaps(a, b, x['start_min'], x['busy_end_min']) for x in self.appts
                   if x[field] == value or (field == 'therapist_id' and x['therapist2_id'] == value))

    def therapist_ok(self, tid, s, e, be):
        if tid not in self.therapists:
            return 'не работает'
        sh = [x for x in self.shifts.get(tid, []) if x['start_min'] <= s and e <= x['end_min']]
        if not sh:
            return 'вне смены'
        if all(x['break_start'] is not None and overlaps(s, e, x['break_start'], x['break_end']) for x in sh):
            return 'перерыв'
        if blocked_by(self.closed.get(('therapist', tid), []), s, e):
            return 'выходной'
        if self.busy('therapist_id', tid, s, be):
            return 'занят'
        return None

    def check(self, tr, s, want=None, need_now=True):
        """Resources for treatment `tr` starting at minute s, or (None, reason)."""
        e, be = s + tr['duration_min'], s + tr['duration_min'] + tr['cleanup_min']
        if not self.hours:
            return None, 'спа закрыт в этот день'
        if s < self.hours[0] or e > self.hours[1]:
            return None, f'вне часов работы спа ({hm(self.hours[0])}–{hm(self.hours[1])})'
        w = blocked_by(self.spa_closed, s, e)
        if w:
            return None, 'спа закрыт' + (f': {w[2]}' if w[2] else '')
        if need_now and self.date == today() and s <= now_min():
            return None, 'время уже прошло'
        eq = tr['equipment_id']
        if eq:
            unit = self.equipment.get(eq)
            if not unit or not unit['active'] or blocked_by(self.closed.get(('equipment', eq), []), s, be):
                return None, 'оборудование недоступно'
            used = sum(1 for x in self.appts if x['equipment_id'] == eq and overlaps(s, be, x['start_min'], x['busy_end_min']))
            if used >= unit['quantity']:
                return None, 'оборудование занято'
        room = next((r for r in self.rooms if r['kind'] == tr['room_kind']
                     and not blocked_by(self.closed.get(('troom', r['id']), []), s, be)
                     and not self.busy('troom_id', r['id'], s, be)), None)
        if not room:
            return None, 'нет свободного кабинета'
        qualified = self.skills.get(tr['id'], set())
        if want:
            want = [int(x) for x in want]
            for tid in want:
                if tid not in qualified:
                    return None, f"мастер {self.therapists.get(tid, {}).get('name', tid)} не делает эту процедуру"
                why = self.therapist_ok(tid, s, e, be)
                if why:
                    return None, f"мастер {self.therapists[tid]['name'] if tid in self.therapists else tid}: {why}"
            chosen = want
        else:
            chosen = []
        free = [t for t in sorted(qualified) if t not in chosen and not self.therapist_ok(t, s, e, be)]
        # balance the day: the least busy therapist first
        free.sort(key=lambda t: sum(x['end_min'] - x['start_min'] for x in self.appts if t in (x['therapist_id'], x['therapist2_id'])))
        chosen = (chosen + free)[:tr['therapists_needed']]
        if len(chosen) < tr['therapists_needed']:
            return None, 'нет свободного мастера'
        return {'therapists': chosen, 'troom_id': room['id'], 'start_min': s, 'end_min': e, 'busy_end_min': be}, None

    def slots(self, tr, online=False, want=None):
        if not self.hours:
            return []
        st = settings(self.conn)
        step = int(st['spa_slot_step_min'])
        lead = int(st['spa_online_lead_min']) if online else 0
        out = []
        for s in range(self.hours[0], self.hours[1] - tr['duration_min'] + 1, step):
            if self.date == today() and s < now_min() + lead + 1:
                continue
            res, _ = self.check(tr, s, want)
            if res:
                out.append({'start_min': s, 'time': hm(s), 'therapists': res['therapists']})
        return out


def treatment_row(conn, tid=None, code=None, public=False):
    r = q1(conn, 'SELECT * FROM treatments WHERE ' + ('id=?' if tid else 'code=?'), tid or code)
    if not r or not r['active'] or (public and not r['published']):
        raise ApiError(404, 'treatment_not_found', 'Процедура не найдена')
    return r


def check_spa_date(conn, date, online):
    t = today()
    if date < t:
        raise ApiError(400, 'past_date', 'Дата уже прошла')
    if online and (pdate(date) - pdate(t)).days > int(settings(conn)['spa_days_ahead']):
        raise ApiError(400, 'too_far', 'Слишком далёкая дата')


def spa_alternatives(conn, tr, date, start, online, exclude=None, want=None, limit=6):
    out = []
    for i in range(0, 8):
        dd = add_days(date, i)
        if dd < today():
            continue
        sl = SpaDay(conn, dd, exclude).slots(tr, online, want)
        sl.sort(key=lambda x: abs(x['start_min'] - start) if i == 0 else x['start_min'])
        out += [{'date': dd, 'start_min': x['start_min'], 'time': x['time']} for x in sl[:limit - len(out)]]
        if len(out) >= limit:
            break
    return out


def appt_public(conn, a, token=None):
    tr = q1(conn, 'SELECT * FROM treatments WHERE id=?', a['treatment_id'])
    spa = facility(conn, 'spa')
    st = settings(conn)
    c = content_of(tr)
    out = {'kind': 'appointment', 'ref': a['ref'], 'status': a['status'], 'date': a['date'], 'start_min': a['start_min'],
           'time': hm(a['start_min']), 'end_time': hm(a['end_min']), 'duration_min': a['end_min'] - a['start_min'],
           'treatment': {'code': tr['code'], 'name': c.get('name'), 'desc': c.get('desc')},
           'instructions': content_of(spa).get('instructions') if spa else None, 'timezone': 'Asia/Tashkent (UTC+5)',
           'contact': {'phone': st['contact_phone'], 'address': st['contact_address'], 'instagram': st['contact_instagram']}}
    if token:
        out['token'] = token
    return out


def create_appointment(conn, user, data, source, idem=None, public=False):
    idem = check_idem_key(idem)
    date = pdate(data.get('date')).isoformat()
    start = parse_hm(data.get('start_min') if data.get('start_min') is not None else data.get('time'), 'time')
    want = [int(x) for x in (data.get('therapist_ids') or [])] or None
    with tx(conn):
        prev = idem_get(conn, idem, 'appointment')
        if prev:
            return prev
        check_spa_date(conn, date, public)
        tr = treatment_row(conn, tid=data.get('treatment_id'), code=data.get('treatment'), public=public)
        day = SpaDay(conn, date)
        res, why = day.check(tr, start, want)
        if res and public and date == today() and start < now_min() + int(settings(conn)['spa_online_lead_min']):
            res, why = None, 'слишком скоро для онлайн-записи'
        if not res:
            raise ApiError(409, 'slot_taken', f'Время {hm(start)} недоступно: {why}',
                           alternatives=spa_alternatives(conn, tr, date, start, public, want=want))
        stay_id = data.get('stay_id') or None
        if stay_id:
            stay = q1(conn, 'SELECT * FROM stays WHERE id=?', stay_id)
            if not stay or stay['status'] not in ACTIVE_STAY:
                raise ApiError(400, 'bad_stay', 'Проживание не найдено или не активно')
            gid = stay_person(conn, stay, data.get('guest_id'))
        else:
            gid = new_guest(conn, data.get('guest') or data)
        ref = new_ref(conn, 'appointments', 'ZS')
        token, th = new_token()
        t1, t2 = res['therapists'][0], (res['therapists'][1] if len(res['therapists']) > 1 else None)
        aid = ex(conn, 'INSERT INTO appointments(ref,token_hash,guest_id,treatment_id,therapist_id,therapist2_id,troom_id,date,start_min,end_min,busy_end_min,'
                       "status,source,stay_id,stay_hint,lang,notes,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,'booked',?,?,?,?,?,?,?)",
                 ref, th, gid, tr['id'], t1, t2, res['troom_id'], date, res['start_min'], res['end_min'], res['busy_end_min'],
                 source, stay_id, s_opt(data.get('stay_hint'), 40), s_opt(data.get('lang'), 2), s_opt(data.get('notes'), 1000),
                 now_iso(), now_iso()).lastrowid
        log(conn, user, 'appointment.create', 'appointment', aid, {'ref': ref, 'source': source, 'treatment': tr['code'],
                                                                   'date': date, 'time': hm(start), 'therapists': res['therapists']})
        resp = appt_public(conn, q1(conn, 'SELECT * FROM appointments WHERE id=?', aid), token)
        resp['id'] = aid
        idem_put(conn, idem, 'appointment', resp)
        return resp


def reschedule_appointment(conn, user, aid, data, by_guest=False):
    with tx(conn):
        a = q1(conn, 'SELECT * FROM appointments WHERE id=?', aid)
        if not a:
            raise ApiError(404, 'not_found', 'Запись не найдена')
        if a['status'] != 'booked':
            raise ApiError(409, 'not_editable', 'Эту запись уже нельзя перенести')
        date = pdate(data.get('date') or a['date']).isoformat()
        start = parse_hm(data.get('start_min') if data.get('start_min') is not None else data.get('time'), 'time')
        tr = treatment_row(conn, tid=data.get('treatment_id') or a['treatment_id'], public=by_guest)
        want = None if by_guest else ([int(x) for x in (data.get('therapist_ids') or [])] or None)
        check_spa_date(conn, date, by_guest)
        res, why = SpaDay(conn, date, exclude=aid).check(tr, start, want)
        if res and by_guest and date == today() and start < now_min() + int(settings(conn)['spa_online_lead_min']):
            res, why = None, 'слишком скоро для онлайн-записи'
        if not res:
            raise ApiError(409, 'slot_taken', f'Время {hm(start)} недоступно: {why}',
                           alternatives=spa_alternatives(conn, tr, date, start, by_guest, exclude=aid, want=want))
        t1, t2 = res['therapists'][0], (res['therapists'][1] if len(res['therapists']) > 1 else None)
        ex(conn, 'UPDATE appointments SET treatment_id=?, therapist_id=?, therapist2_id=?, troom_id=?, date=?, start_min=?, end_min=?, busy_end_min=?, updated_at=? WHERE id=?',
           tr['id'], t1, t2, res['troom_id'], date, res['start_min'], res['end_min'], res['busy_end_min'], now_iso(), aid)
        log(conn, user, 'appointment.reschedule' if not by_guest else 'appointment.reschedule_by_guest', 'appointment', aid,
            {'ref': a['ref'], 'from': f"{a['date']} {hm(a['start_min'])}", 'to': f'{date} {hm(start)}', 'therapists': res['therapists']})
        ex(conn, "UPDATE flags SET resolved_at=?, resolved_by=? WHERE entity='appointment' AND entity_id=? AND resolved_at IS NULL",
           now_iso(), user['id'] if user else None, aid)
        return {'ok': True}


APPT_MOVES = {'arrived': ('booked',), 'completed': ('arrived', 'booked'), 'no_show': ('booked',), 'cancelled': ('booked',)}


def appt_set_status(conn, user, aid, status):
    if status not in APPT_MOVES:
        raise ApiError(400, 'bad_status', 'Неизвестный статус')
    with tx(conn):
        a = q1(conn, 'SELECT * FROM appointments WHERE id=?', aid)
        if not a:
            raise ApiError(404, 'not_found', 'Запись не найдена')
        if a['status'] not in APPT_MOVES[status]:
            raise ApiError(409, 'bad_status', f"Нельзя перевести запись из «{a['status']}» в «{status}»")
        if status in ('arrived', 'completed', 'no_show') and a['date'] > today():
            raise ApiError(409, 'not_today', 'Запись ещё не наступила')
        ex(conn, 'UPDATE appointments SET status=?, updated_at=? WHERE id=?', status, now_iso(), aid)
        log(conn, user, 'appointment.' + status, 'appointment', aid, {'ref': a['ref'], 'from': a['status']})
        if status == 'cancelled':
            ex(conn, "UPDATE flags SET resolved_at=?, resolved_by=? WHERE entity='appointment' AND entity_id=? AND resolved_at IS NULL",
               now_iso(), user['id'] if user else None, aid)
        return {'ok': True, 'status': status}


def stay_person(conn, stay, guest_id):
    """Guest profile for spa use: a registered person in that room, or the booker when none is named."""
    if not guest_id:
        return stay['guest_id']
    if not q1(conn, 'SELECT 1 FROM stay_occupants WHERE stay_id=? AND guest_id=?', stay['id'], int(guest_id)):
        raise ApiError(400, 'not_in_room', 'Этот гость не зарегистрирован в выбранной брони')
    return int(guest_id)


def link_appointment(conn, user, aid, stay_id, guest_id=None):
    with tx(conn):
        a = q1(conn, 'SELECT * FROM appointments WHERE id=?', aid)
        if not a:
            raise ApiError(404, 'not_found', 'Запись не найдена')
        if not stay_id:
            ex(conn, 'UPDATE appointments SET stay_id=NULL, updated_at=? WHERE id=?', now_iso(), aid)
            log(conn, user, 'appointment.unlink', 'appointment', aid, {'ref': a['ref']})
            return {'ok': True}
        s = q1(conn, 'SELECT * FROM stays WHERE id=?', stay_id)
        if not s or s['status'] not in ACTIVE_STAY:
            raise ApiError(400, 'bad_stay', 'Проживание не найдено или не активно')
        # one guest profile: the appointment now uses the profile of the chosen person in the room
        gid = stay_person(conn, s, guest_id)
        ex(conn, 'UPDATE appointments SET stay_id=?, guest_id=?, updated_at=? WHERE id=?', s['id'], gid, now_iso(), aid)
        log(conn, user, 'appointment.link', 'appointment', aid, {'ref': a['ref'], 'stay': s['ref'], 'guest_id': gid})
        flag_linked_appointments(conn, s)
        return {'ok': True}


# ================================================================ ROOM GUESTS AND PASSPORT PHOTOS
PASSPORT_MAX = 8 * 1024 * 1024
PASSPORT_EXT = {'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp'}
PASSPORT_NAME = re.compile(r'[0-9a-f]{32}\.(jpg|png|webp)')


def private_dir():
    """Passport photos: a folder outside everything the web server publishes (data/ is never served).
    Default: data/private/passports next to the database; ZIYORAT_PRIVATE_DIR moves it elsewhere."""
    d = os.environ.get('ZIYORAT_PRIVATE_DIR') or os.path.join(os.path.dirname(os.path.abspath(os.environ.get('ZIYORAT_DB') or DEFAULT_DB)), 'private')
    return os.path.join(d, 'passports')


def sniff_image(b):
    """The file's real type from its first bytes; the browser's label is not trusted."""
    if b[:3] == b'\xff\xd8\xff':
        return 'image/jpeg'
    if b[:8] == b'\x89PNG\r\n\x1a\n' and b[12:16] == b'IHDR':
        return 'image/png'
    if b[:4] == b'RIFF' and b[8:12] == b'WEBP' and b[12:15] == b'VP8':
        return 'image/webp'
    return None


SITE_PHOTO_MAX = 8 * 1024 * 1024


def save_site_photo(conn, user, data):
    """A public photo for the site (room pictures). Named by its content, so the same file is stored once
    and an existing picture is never overwritten. It only reaches guests when the manager publishes the text."""
    if not data:
        raise ApiError(400, 'empty_file', 'Файл пустой. Выберите фото ещё раз.')
    if len(data) > SITE_PHOTO_MAX:
        raise ApiError(413, 'too_large', 'Файл больше 8 МБ. Уменьшите фото и загрузите снова.')
    kind = sniff_image(data)
    if not kind:
        raise ApiError(415, 'bad_image', 'Это не фото в формате JPEG, PNG или WebP. Сохраните его в одном из этих форматов и загрузите снова.')
    name = 'up-' + hashlib.sha256(data).hexdigest()[:20] + '.' + PASSPORT_EXT[kind]
    path = os.path.join(ROOT, 'assets', 'img', name)
    if not os.path.exists(path):
        tmp = path + '.part'
        with open(tmp, 'wb') as fh:
            fh.write(data)
        os.replace(tmp, path)
    with tx(conn):
        log(conn, user, 'photo.upload', None, None, {'file': name, 'bytes': len(data)})
    return {'ok': True, 'path': 'assets/img/' + name}


def reg_fields(g, contact=True):
    g = g or {}
    out = {'birth_date': None, 'nationality': s_opt(g.get('nationality'), 60), 'doc_number': (s_opt(g.get('doc_number'), 40) or '').upper() or None}
    if g.get('birth_date'):
        b = pdate(g['birth_date'], 'birth_date').isoformat()
        if not ('1900-01-01' <= b <= today()):
            raise ApiError(400, 'bad_birth_date', 'Проверьте дату рождения')
        out['birth_date'] = b
    if contact:
        out['name'] = s_req(g.get('name'), 'name', 120)
        out['phone'], out['email'] = s_opt(g.get('phone'), 40), s_opt(g.get('email'), 160)
        if out['phone'] and not re.fullmatch(r'\+?[\d\s()\-]{7,25}', out['phone']):
            raise ApiError(400, 'bad_phone', 'Неверный номер телефона')
        if out['email'] and not re.fullmatch(r'[^@\s]+@[^@\s]+\.[^@\s]+', out['email']):
            raise ApiError(400, 'bad_email', 'Неверный e-mail')
    return out


def occupants(conn, sid):
    """People registered in the stay's room. The stored file name never leaves the server."""
    return q(conn, 'SELECT o.id, o.position, o.guest_id, o.passport_file IS NOT NULL AS has_passport, o.passport_updated_at, '
                   'g.name, g.phone, g.email, g.birth_date, g.nationality, g.doc_number, (g.id = s.guest_id) AS is_booker '
                   'FROM stay_occupants o JOIN guests g ON g.id=o.guest_id JOIN stays s ON s.id=o.stay_id WHERE o.stay_id=? ORDER BY o.position', sid)


def registration(conn, s):
    """Complete only when as many distinct people as the stay's actual guest count are registered."""
    n = q1(conn, 'SELECT COUNT(*) n FROM stay_occupants WHERE stay_id=?', s['id'])['n']
    return {'required': s['guests'], 'registered': n, 'complete': n >= s['guests']}


def same_person_check(conn, sid, fields, skip_guest=None):
    for o in occupants(conn, sid):
        if o['guest_id'] == skip_guest:
            continue
        same_doc = fields.get('doc_number') and fields['doc_number'] == o['doc_number']
        same_name = fields.get('name') and fields['name'].strip().lower() == (o['name'] or '').strip().lower() and \
            (fields.get('birth_date') or None) == (o['birth_date'] or None)
        if same_doc or same_name:
            raise ApiError(409, 'same_person', f"{o['name']} уже зарегистрирован(а) в этом номере: второй гость должен быть другим человеком")


def add_occupant(conn, user, sid, data):
    with tx(conn):
        s = q1(conn, 'SELECT * FROM stays WHERE id=?', sid)
        if not s:
            raise ApiError(404, 'not_found', 'Бронь не найдена')
        if s['status'] in ('cancelled', 'no_show'):
            raise ApiError(409, 'not_editable', 'Бронь отменена: регистрация не нужна')
        if registration(conn, s)['registered'] >= s['guests']:
            raise ApiError(409, 'occupancy_full', f"В брони гостей: {s['guests']}, все уже зарегистрированы. "
                                                  'Если в номере живёт больше людей, сначала измените число гостей в брони.')
        if data.get('guest_id'):
            gid = i_req(data['guest_id'], 'guest_id', 1)
            g = q1(conn, 'SELECT * FROM guests WHERE id=?', gid)
            if not g:
                raise ApiError(404, 'not_found', 'Гость не найден')
            if q1(conn, 'SELECT 1 FROM stay_occupants WHERE stay_id=? AND guest_id=?', sid, gid):
                raise ApiError(409, 'same_person', f"{g['name']} уже зарегистрирован(а) в этом номере")
            extra = reg_fields(data.get('guest'), contact=False)
            same_person_check(conn, sid, dict(extra, name=g['name'], birth_date=extra['birth_date'] or g['birth_date']))
            sets = {k: v for k, v in extra.items() if v}  # an existing profile keeps its name and contact details
            if sets:
                ex(conn, f"UPDATE guests SET {', '.join(k + '=?' for k in sets)} WHERE id=?", *sets.values(), gid)
            existing = True
        else:
            f = reg_fields(data.get('guest'))
            same_person_check(conn, sid, f)
            gid = ex(conn, 'INSERT INTO guests(name, phone, email, birth_date, nationality, doc_number, created_at) VALUES(?,?,?,?,?,?,?)',
                     f['name'], f['phone'], f['email'], f['birth_date'], f['nationality'], f['doc_number'], now_iso()).lastrowid
            existing = False
        taken = {r['position'] for r in q(conn, 'SELECT position FROM stay_occupants WHERE stay_id=?', sid)}
        want = int(data['position']) if str(data.get('position') or '').isdigit() else 0
        pos = want if want and want not in taken and want <= s['guests'] else min(set(range(1, s['guests'] + 1)) - taken)
        oid = ex(conn, 'INSERT INTO stay_occupants(stay_id, guest_id, position, created_at, created_by) VALUES(?,?,?,?,?)',
                 sid, gid, pos, now_iso(), user['id']).lastrowid
        log(conn, user, 'occupant.add', 'stay', sid, {'ref': s['ref'], 'position': pos, 'guest_id': gid, 'existing_profile': existing,
                                                      'booker': gid == s['guest_id']})
        return {'ok': True, 'id': oid, 'registration': registration(conn, s)}


def update_occupant(conn, user, oid, data):
    with tx(conn):
        o = q1(conn, 'SELECT o.*, s.guest_id AS booker_id, s.ref FROM stay_occupants o JOIN stays s ON s.id=o.stay_id WHERE o.id=?', oid)
        if not o:
            raise ApiError(404, 'not_found', 'Регистрация не найдена')
        g = q1(conn, 'SELECT * FROM guests WHERE id=?', o['guest_id'])
        booker = o['guest_id'] == o['booker_id']
        f = reg_fields(data.get('guest'), contact=not booker)  # the booker's name and contact stay the booking contact
        same_person_check(conn, o['stay_id'], dict(f, name=f.get('name', g['name'])), skip_guest=o['guest_id'])
        changed = [k for k, v in f.items() if g[k] != v]
        if changed:
            ex(conn, f"UPDATE guests SET {', '.join(k + '=?' for k in changed)} WHERE id=?", *[f[k] for k in changed], g['id'])
            log(conn, user, 'occupant.update', 'stay', o['stay_id'], {'ref': o['ref'], 'position': o['position'], 'fields': changed})
        return {'ok': True, 'changed': changed}


def remove_occupant(conn, user, oid):
    with tx(conn):
        o = q1(conn, 'SELECT o.*, s.ref FROM stay_occupants o JOIN stays s ON s.id=o.stay_id WHERE o.id=?', oid)
        if not o:
            raise ApiError(404, 'not_found', 'Регистрация не найдена')
        ex(conn, 'DELETE FROM stay_occupants WHERE id=?', oid)  # the guest profile and their spa appointments stay
        log(conn, user, 'occupant.remove', 'stay', o['stay_id'], {'ref': o['ref'], 'position': o['position'], 'guest_id': o['guest_id']})
    drop_passport_file(o['passport_file'])
    return {'ok': True}


def drop_passport_file(name):
    if name and PASSPORT_NAME.fullmatch(name):
        try:
            os.remove(os.path.join(private_dir(), name))
        except OSError:
            pass


def save_passport(conn, user, oid, data):
    if not data:
        raise ApiError(400, 'empty_file', 'Файл пустой. Выберите фото паспорта ещё раз.')
    if len(data) > PASSPORT_MAX:
        raise ApiError(413, 'too_large', 'Файл больше 8 МБ. Уменьшите фото или сфотографируйте страницу заново.')
    kind = sniff_image(data)
    if not kind:
        raise ApiError(415, 'bad_image', 'Это не фото в формате JPEG, PNG или WebP. Сохраните снимок в одном из этих форматов и загрузите снова.')
    if not q1(conn, 'SELECT 1 FROM stay_occupants WHERE id=?', oid):
        raise ApiError(404, 'not_found', 'Регистрация не найдена: сначала сохраните гостя')
    folder = private_dir()
    os.makedirs(folder, exist_ok=True)
    name = secrets.token_hex(16) + '.' + PASSPORT_EXT[kind]  # a new random name every time: one person's file can never replace another's
    tmp = os.path.join(folder, name + '.part')
    with open(tmp, 'wb') as fh:
        fh.write(data)
    os.replace(tmp, os.path.join(folder, name))
    try:
        with tx(conn):
            o = q1(conn, 'SELECT o.*, g.name, s.ref FROM stay_occupants o JOIN guests g ON g.id=o.guest_id JOIN stays s ON s.id=o.stay_id WHERE o.id=?', oid)
            if not o:
                raise ApiError(404, 'not_found', 'Регистрация не найдена')
            ex(conn, 'UPDATE stay_occupants SET passport_file=?, passport_type=?, passport_updated_at=? WHERE id=?', name, kind, now_iso(), oid)
            log(conn, user, 'passport.replace' if o['passport_file'] else 'passport.upload', 'stay', o['stay_id'],
                {'ref': o['ref'], 'position': o['position'], 'guest': o['name']})  # no file names or image data in the log
    except Exception:
        drop_passport_file(name)
        raise
    drop_passport_file(o['passport_file'])  # the replaced photo of this same person
    return {'ok': True, 'replaced': bool(o['passport_file']), 'updated_at': now_iso()}


def read_passport(conn, oid):
    o = q1(conn, 'SELECT passport_file, passport_type FROM stay_occupants WHERE id=?', oid)
    if not o or not o['passport_file'] or not PASSPORT_NAME.fullmatch(o['passport_file']):
        raise ApiError(404, 'not_found', 'Фото паспорта не загружено')
    try:
        with open(os.path.join(private_dir(), o['passport_file']), 'rb') as fh:
            return fh.read(), o['passport_type']
    except OSError:
        raise ApiError(404, 'not_found', 'Файл фото не найден в хранилище')


# ================================================================ AMENITIES
def amenity_sessions(conn, f, date):
    w = open_window(conn, f, date)
    if not w:
        return []
    closed = closure_windows(conn, 'facility', f['id'], date)
    if f['mode'] not in ('exclusive', 'shared') or not f['session_min']:
        return []
    out = []
    taken = q(conn, "SELECT start_min, end_min, party FROM amenity_bookings WHERE facility_id=? AND date=? AND status<>'cancelled'", f['id'], date)
    for s in range(w[0], w[1] - f['session_min'] + 1, f['session_min']):
        e = s + f['session_min']
        if blocked_by(closed, s, e):
            continue
        used = sum(b['party'] for b in taken if overlaps(s, e, b['start_min'], b['end_min']))
        cnt = sum(1 for b in taken if overlaps(s, e, b['start_min'], b['end_min']))
        cap = (f['capacity'] or 0) if f['mode'] == 'shared' else 1
        remaining = cap - used if f['mode'] == 'shared' else (0 if cnt else 1)
        out.append({'start_min': s, 'end_min': e, 'time': hm(s), 'end_time': hm(e), 'used': used, 'capacity': cap, 'remaining': max(0, remaining)})
    return out


def amenity_eligibility(conn, f, stay, date):
    if not f['active']:
        return 'удобство отключено'
    if not stay:
        return 'нужна бронь проживания' if f['guests_only'] else None
    if stay['status'] not in ACTIVE_STAY:
        return 'бронь не активна'
    if not (stay['check_in'] <= date <= stay['check_out']):
        return f"дата вне проживания ({stay['check_in']} – {stay['check_out']})"
    if not open_window(conn, f, date):
        return 'в этот день закрыто или не сезон'
    return None


def book_amenity(conn, user, data, idem=None):
    idem = check_idem_key(idem)
    with tx(conn):
        prev = idem_get(conn, idem, 'amenity')
        if prev:
            return prev
        f = facility(conn, fid=data.get('facility_id'))
        if not f or f['kind'] != 'amenity':
            raise ApiError(404, 'not_found', 'Удобство не найдено')
        if f['mode'] not in ('exclusive', 'shared'):
            raise ApiError(409, 'no_reservation', 'Здесь свободный вход: бронь не нужна, отметьте вход')
        date = pdate(data.get('date')).isoformat()
        if date < today():
            raise ApiError(400, 'past_date', 'Дата уже прошла')
        stay = q1(conn, 'SELECT * FROM stays WHERE id=?', data.get('stay_id')) if data.get('stay_id') else None
        why = amenity_eligibility(conn, f, stay, date)
        if why:
            raise ApiError(409, 'not_eligible', 'Нельзя забронировать: ' + why)
        party = i_req(data.get('party', 1), 'party', 1, 20)
        start = parse_hm(data.get('start_min'), 'start')
        ses = next((x for x in amenity_sessions(conn, f, date) if x['start_min'] == start), None)
        if not ses:
            raise ApiError(409, 'no_session', 'Такого сеанса нет в расписании')
        if date == today() and ses['end_min'] <= now_min():
            raise ApiError(409, 'past_session', 'Сеанс уже закончился')
        if (f['mode'] == 'shared' and party > ses['remaining']) or (f['mode'] == 'exclusive' and not ses['remaining']):
            free = [x for x in amenity_sessions(conn, f, date) if x['remaining'] >= (party if f['mode'] == 'shared' else 1)]
            raise ApiError(409, 'session_full', f"Сеанс {ses['time']} заполнен (осталось мест: {ses['remaining']})",
                           alternatives=[{'start_min': x['start_min'], 'time': x['time'], 'remaining': x['remaining']} for x in free[:6]])
        gid = stay['guest_id'] if stay else new_guest(conn, data.get('guest'))
        ref = new_ref(conn, 'amenity_bookings', 'ZA')
        bid = ex(conn, "INSERT INTO amenity_bookings(ref,facility_id,stay_id,guest_id,date,start_min,end_min,party,status,created_at,created_by) "
                       "VALUES(?,?,?,?,?,?,?,?,'booked',?,?)", ref, f['id'], stay and stay['id'], gid, date, start, ses['end_min'],
                 party, now_iso(), user['id']).lastrowid
        log(conn, user, 'amenity.book', 'amenity', bid, {'ref': ref, 'facility': f['code'], 'date': date, 'time': hm(start), 'party': party,
                                                         'stay': stay and stay['ref']})
        resp = {'ok': True, 'id': bid, 'ref': ref}
        idem_put(conn, idem, 'amenity', resp)
        return resp


def cancel_amenity(conn, user, bid):
    with tx(conn):
        b = q1(conn, 'SELECT * FROM amenity_bookings WHERE id=?', bid)
        if not b or b['status'] != 'booked':
            raise ApiError(409, 'bad_status', 'Отменить можно только активную бронь')
        ex(conn, "UPDATE amenity_bookings SET status='cancelled' WHERE id=?", bid)
        log(conn, user, 'amenity.cancel', 'amenity', bid, {'ref': b['ref']})
    return {'ok': True}


def amenity_entry(conn, user, data):
    with tx(conn):
        f = facility(conn, fid=data.get('facility_id'))
        if not f or f['kind'] != 'amenity':
            raise ApiError(404, 'not_found', 'Удобство не найдено')
        t = today()
        b = None
        if data.get('booking_id'):
            b = q1(conn, 'SELECT * FROM amenity_bookings WHERE id=? AND facility_id=?', data['booking_id'], f['id'])
            if not b or b['status'] != 'booked' or b['date'] != t:
                raise ApiError(409, 'bad_booking', 'Бронь не найдена, уже использована или не на сегодня')
        stay_id = (b and b['stay_id']) or data.get('stay_id')
        stay = q1(conn, 'SELECT * FROM stays WHERE id=?', stay_id) if stay_id else None
        if f['guests_only'] and (not stay or stay['status'] != 'in_house'):
            raise ApiError(409, 'not_eligible', 'Вход только для проживающих гостей: гость не заселён')
        why = amenity_eligibility(conn, f, stay, t)
        if why:
            raise ApiError(409, 'not_eligible', 'Вход невозможен: ' + why)
        w = open_window(conn, f, t)
        if not (w[0] <= now_min() < w[1]) or blocked_by(closure_windows(conn, 'facility', f['id'], t), now_min(), now_min() + 1):
            raise ApiError(409, 'closed_now', f'Сейчас закрыто (часы: {hm(w[0])}–{hm(w[1])})')
        if f['mode'] in ('exclusive', 'shared') and not b:
            raise ApiError(409, 'need_booking', 'Здесь вход по брони сеанса: сначала забронируйте')
        party = b['party'] if b else i_req(data.get('party', 1), 'party', 1, 20)
        eid = ex(conn, 'INSERT INTO amenity_entries(facility_id,stay_id,booking_id,party,at,date,staff_id) VALUES(?,?,?,?,?,?,?)',
                 f['id'], stay and stay['id'], b and b['id'], party, now_iso(), t, user['id']).lastrowid
        if b:
            ex(conn, "UPDATE amenity_bookings SET status='entered' WHERE id=?", b['id'])
        log(conn, user, 'amenity.entry', 'amenity', b['id'] if b else None, {'facility': f['code'], 'stay': stay and stay['ref'], 'party': party})
    return {'ok': True, 'id': eid}


# ================================================================ FLAGS FOR CHANGED RULES
def appt_issues(conn, a, day_cache):
    day = day_cache.get(a['date']) or day_cache.setdefault(a['date'], SpaDay(conn, a['date']))
    tr = q1(conn, 'SELECT * FROM treatments WHERE id=?', a['treatment_id'])
    s, e, be = a['start_min'], a['end_min'], a['busy_end_min']
    out = []
    if not day.hours:
        out.append('спа закрыт в этот день')
    elif s < day.hours[0] or e > day.hours[1]:
        out.append(f'вне новых часов спа ({hm(day.hours[0])}–{hm(day.hours[1])})')
    if blocked_by(day.spa_closed, s, e):
        out.append('спа закрыт в это время')
    for tid in filter(None, (a['therapist_id'], a['therapist2_id'])):
        why = day.therapist_ok(tid, s, e, s)  # s..s: ignore other appointments, they were valid when booked
        if why and why != 'занят':
            out.append(f"мастер {day.therapists.get(tid, {}).get('name', '#' + str(tid))}: {why}")
        if tid not in day.skills.get(tr['id'], set()):
            out.append('мастер больше не делает эту процедуру')
    room = q1(conn, 'SELECT * FROM treatment_rooms WHERE id=?', a['troom_id'])
    if not room['active'] or blocked_by(day.closed.get(('troom', room['id']), []), s, be):
        out.append(f"кабинет «{room['name']}» недоступен")
    if tr['equipment_id'] and blocked_by(day.closed.get(('equipment', tr['equipment_id']), []), s, be):
        out.append('оборудование недоступно')
    return out


def revalidate(conn):
    """After a rule change: flag future bookings that no longer fit hours, closures, shifts or rooms."""
    t, n = today(), 0
    cache = {}
    for a in q(conn, "SELECT * FROM appointments WHERE status='booked' AND date>=?", t):
        for msg in appt_issues(conn, a, cache):
            n += add_flag(conn, 'appointment', a['id'], 'rules_changed', f"{a['ref']} {a['date']} {hm(a['start_min'])}: {msg}")
    for b in q(conn, "SELECT b.*, f.code FROM amenity_bookings b JOIN facilities f ON f.id=b.facility_id WHERE b.status='booked' AND b.date>=?", t):
        f = facility(conn, fid=b['facility_id'])
        w = open_window(conn, f, b['date'])
        bad = (not w) or b['start_min'] < w[0] or b['end_min'] > w[1] or blocked_by(closure_windows(conn, 'facility', f['id'], b['date']), b['start_min'], b['end_min'])
        if bad:
            n += add_flag(conn, 'amenity', b['id'], 'rules_changed', f"{b['ref']} {b['date']} {hm(b['start_min'])}: удобство закрыто в это время")
    for s in q(conn, "SELECT * FROM stays WHERE status IN ('confirmed','in_house') AND check_out>?", t):
        start = max(s['check_in'], t)
        if s['room_id']:
            for b in q(conn, 'SELECT * FROM room_blocks WHERE room_id=? AND active=1 AND start_date<? AND end_date>?', s['room_id'], s['check_out'], start):
                n += add_flag(conn, 'stay', s['id'], 'room_blocked', f"{s['ref']}: назначенный номер на обслуживании {b['start_date']} – {b['end_date']}")
        short = [k for k, v in type_nightly(conn, s['room_type_id'], start, s['check_out']).items() if v < 0]
        if short:
            n += add_flag(conn, 'stay', s['id'], 'overbooked', f"{s['ref']}: не хватает номеров этого типа на ночи {', '.join(short)}")
    return n
