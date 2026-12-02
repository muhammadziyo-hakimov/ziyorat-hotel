"""Public booking API (no account, no payment) and the hotel / spa reception API.
Each staff route returns only what that workflow needs: spa reception sees no hotel guest phone
numbers, hotel reception sees no spa guest contacts, reports carry no personal data."""
import datetime as dt

import store
import web
from store import ApiError, q, q1, ex, hm, content_of, tname
from web import route, PUBLIC, ANY, HOTEL, SPA, MANAGER


def lang_of(r):
    l = (r.body.get('lang') if isinstance(r.body, dict) else None) or r.arg('lang') or 'ru'
    return l if l in store.LANGS else 'ru'


# ================================================================ staff session
@route('POST', '/api/staff/login')
def staff_login(r):
    return web.login(r)


@route('POST', '/api/staff/logout')
def staff_logout(r):
    return web.logout(r, r.cookie_header)


@route('GET', '/api/staff/me')
def staff_me(r):
    if not r.user:
        raise ApiError(401, 'login_required', 'Войдите в систему')
    return r.user


@route('GET', '/api/staff/catalog', ANY)
def staff_catalog(r):
    c = r.conn
    return {
        'today': store.today(),
        'room_types': [{'id': x['id'], 'code': x['code'], 'name': tname(content_of(x)), 'max_guests': x['max_guests'], 'active': x['active']}
                       for x in q(c, 'SELECT * FROM room_types ORDER BY sort, id')],
        'rooms': q(c, 'SELECT id, number, room_type_id, active, clean FROM rooms ORDER BY number'),
        'treatments': [{'id': x['id'], 'code': x['code'], 'category': x['category'], 'name': tname(content_of(x)), 'duration_min': x['duration_min'],
                        'cleanup_min': x['cleanup_min'], 'therapists_needed': x['therapists_needed'], 'active': x['active']}
                       for x in q(c, 'SELECT * FROM treatments ORDER BY sort, id')],
        'therapists': q(c, 'SELECT id, name, active FROM therapists ORDER BY name'),
        'treatment_rooms': q(c, 'SELECT id, name, kind, active FROM treatment_rooms ORDER BY id'),
        'facilities': [{'id': x['id'], 'code': x['code'], 'kind': x['kind'], 'mode': x['mode'], 'name': tname(content_of(x))}
                       for x in q(c, 'SELECT * FROM facilities ORDER BY sort, id')],
    }


# ================================================================ public catalog
def hours_list(c, fid):
    return [{'weekday': h['weekday'], 'open': hm(h['open_min']), 'close': hm(h['close_min'])}
            for h in q(c, 'SELECT * FROM facility_hours WHERE facility_id=? ORDER BY weekday', fid)]


@route('GET', '/api/public/catalog')
def public_catalog(r):
    c = r.conn
    preview = r.arg('preview') == '1' and bool(r.user) and r.user['role'] == 'manager'
    st = store.settings(c)
    pol = q1(c, "SELECT * FROM content WHERE key='policies'")
    t = store.today()
    facs = []
    for f in q(c, 'SELECT * FROM facilities WHERE active=1 ORDER BY sort, id'):
        facs.append({'code': f['code'], 'kind': f['kind'], 'mode': f['mode'], 'season_from': f['season_from'], 'season_to': f['season_to'],
                     'in_season': store.in_season(f, t), 'hours': hours_list(c, f['id']),
                     'closed_today': [{'from': hm(a), 'to': hm(b)} for a, b, _ in store.closure_windows(c, 'facility', f['id'], t)],
                     'rules': {k: f[k] for k in ('mode', 'capacity', 'session_min', 'guests_only', 'included')} if f['rules_confirmed'] else None,
                     'closures': [{'from': x['start_date'], 'to': x['end_date']} for x in q(
                         c, 'SELECT start_date, end_date FROM closures WHERE active=1 AND target=? AND target_id=? AND end_date>=? AND start_date<=? '
                            'AND start_min IS NULL AND end_min IS NULL ORDER BY start_date', 'facility', f['id'], t, store.add_days(t, 30))],
                     'content': content_of(f, preview)})
    return {
        'preview': preview, 'today': t, 'now': hm(store.now_min()),
        'room_types': [{'code': x['code'], 'max_guests': x['max_guests'], 'content': content_of(x, preview)}
                       for x in q(c, 'SELECT * FROM room_types WHERE active=1 ORDER BY sort, id') if preview or x['published']],
        'treatments': [{'code': x['code'], 'category': x['category'], 'duration_min': x['duration_min'], 'content': content_of(x, preview)}
                       for x in q(c, 'SELECT * FROM treatments WHERE active=1 ORDER BY sort, id') if preview or x['published']],
        'facilities': facs,
        'policies': content_of(pol, preview) if pol else {},
        'settings': {k: st[k] for k in ('checkin_time', 'checkout_time', 'room_change_cutoff_hours', 'spa_change_cutoff_hours',
                                        'spa_online_lead_min', 'max_nights', 'contact_phone', 'contact_address', 'contact_instagram')},
    }


@route('GET', '/api/public/rooms/availability')
def public_room_availability(r):
    c = r.conn
    ci, co = r.arg('check_in', ''), r.arg('check_out', '')
    guests = store.i_req(r.arg('guests', 1), 'guests', 1, 20)
    store.check_stay_dates(c, ci, co)
    out = []
    for x in q(c, 'SELECT * FROM room_types WHERE active=1 AND published IS NOT NULL ORDER BY sort, id'):
        fits = guests <= x['max_guests']
        out.append({'code': x['code'], 'fits': fits, 'available': fits and store.type_free(c, x['id'], ci, co) > 0})
    return {'check_in': ci, 'check_out': co, 'nights': len(store.nights(ci, co)), 'guests': guests, 'room_types': out}


def strip_internal(resp):
    return {k: v for k, v in resp.items() if k != 'id'}


@route('POST', '/api/public/stays')
def public_create_stay(r):
    b = r.body
    data = {'room_type': b.get('room_type'), 'check_in': b.get('check_in'), 'check_out': b.get('check_out'), 'guests': b.get('guests'),
            'guest': {'name': b.get('name'), 'phone': b.get('phone'), 'email': b.get('email')}, 'notes': b.get('notes'), 'lang': lang_of(r)}
    return strip_internal(store.create_stay(r.conn, None, data, 'online', idem=r.headers.get('Idempotency-Key'), public=True))


@route('GET', '/api/public/spa/slots')
def public_spa_slots(r):
    c = r.conn
    tr = store.treatment_row(c, code=r.arg('treatment'), public=True)
    date = store.pdate(r.arg('date')).isoformat()
    store.check_spa_date(c, date, True)
    day = store.SpaDay(c, date)
    return {'date': date, 'hours': day.hours and [hm(day.hours[0]), hm(day.hours[1])],
            'slots': [{'start_min': s['start_min'], 'time': s['time']} for s in day.slots(tr, online=True)]}


@route('POST', '/api/public/appointments')
def public_create_appointment(r):
    b = r.body
    data = {'treatment': b.get('treatment'), 'date': b.get('date'), 'start_min': b.get('start_min'),
            'guest': {'name': b.get('name'), 'phone': b.get('phone'), 'email': b.get('email')},
            'stay_hint': b.get('stay_hint'), 'notes': b.get('notes'), 'lang': lang_of(r)}
    return strip_internal(store.create_appointment(r.conn, None, data, 'online', idem=r.headers.get('Idempotency-Key'), public=True))


# ---------------------------------------------------------------- guest self-service (private token only)
def by_token(r):
    token = r.headers.get('X-Booking-Token') or ''
    if len(token) < 20:
        raise ApiError(401, 'token_required', 'Нужна личная ссылка на бронь')
    th = store.hash_token(token)
    s = q1(r.conn, 'SELECT * FROM stays WHERE token_hash=?', th)
    if s:
        return 'stay', s
    a = q1(r.conn, 'SELECT * FROM appointments WHERE token_hash=?', th)
    if a:
        return 'appointment', a
    raise ApiError(404, 'not_found', 'Бронь не найдена')


def cutoff_of(c, kind, row):
    st = store.settings(c)
    if kind == 'stay':
        h, m = map(int, st['checkin_time'].split(':'))
        start = dt.datetime.fromisoformat(row['check_in']).replace(hour=h, minute=m, tzinfo=store.TZ)
        return start - dt.timedelta(hours=int(st['room_change_cutoff_hours'])), row['status'] == 'confirmed'
    start = dt.datetime.fromisoformat(row['date']).replace(hour=row['start_min'] // 60, minute=row['start_min'] % 60, tzinfo=store.TZ)
    return start - dt.timedelta(hours=int(st['spa_change_cutoff_hours'])), row['status'] == 'booked'


def guest_view(c, kind, row):
    out = store.stay_public(c, row) if kind == 'stay' else store.appt_public(c, row)
    cut, active = cutoff_of(c, kind, row)
    out['can_change'] = active and store.now() < cut
    out['change_until'] = cut.strftime('%Y-%m-%d %H:%M')
    g = q1(c, 'SELECT name, phone, email FROM guests WHERE id=?', row['guest_id'])
    out['guest'] = g
    return out


@route('GET', '/api/public/booking')
def public_booking(r):
    kind, row = by_token(r)
    return guest_view(r.conn, kind, row)


def require_changeable(c, kind, row):
    cut, active = cutoff_of(c, kind, row)
    if not active:
        raise ApiError(409, 'not_editable', 'Эту бронь уже нельзя изменить')
    if store.now() >= cut:
        raise ApiError(409, 'too_late', 'Срок для онлайн-изменений прошёл: позвоните нам')


@route('POST', '/api/public/booking/change')
def public_booking_change(r):
    c = r.conn
    kind, row = by_token(r)
    require_changeable(c, kind, row)
    b = r.body
    if kind == 'stay':
        store.amend_stay(c, None, row['id'], {'check_in': b.get('check_in'), 'check_out': b.get('check_out'),
                                              'guests': b.get('guests', row['guests']), 'room_type': b.get('room_type')}, by_guest=True)
    else:
        store.reschedule_appointment(c, None, row['id'], {'date': b.get('date'), 'start_min': b.get('start_min')}, by_guest=True)
    kind, row = by_token(r)
    return guest_view(c, kind, row)


@route('POST', '/api/public/booking/cancel')
def public_booking_cancel(r):
    c = r.conn
    kind, row = by_token(r)
    require_changeable(c, kind, row)
    if kind == 'stay':
        store.stay_set_status(c, None, row['id'], 'cancel')
    else:
        store.appt_set_status(c, None, row['id'], 'cancelled')
    kind, row = by_token(r)
    return guest_view(c, kind, row)


@route('GET', '/api/public/spa/manage-slots')
def public_manage_slots(r):
    """Free times for rescheduling one's own appointment (its current time counts as free)."""
    c = r.conn
    kind, row = by_token(r)
    if kind != 'appointment':
        raise ApiError(400, 'bad_kind', 'Это не запись в спа')
    tr = store.treatment_row(c, tid=row['treatment_id'], public=True)
    date = store.pdate(r.arg('date')).isoformat()
    store.check_spa_date(c, date, True)
    return {'date': date, 'slots': [{'start_min': s['start_min'], 'time': s['time']} for s in store.SpaDay(c, date, exclude=row['id']).slots(tr, online=True)]}


# ================================================================ hotel reception
STAY_COLS = ("s.id, s.ref, s.status, s.source, s.check_in, s.check_out, s.guests, s.room_type_id, s.room_id, s.notes, s.created_at, "
             "g.name AS guest_name, g.phone, g.email, rt.code AS type_code, rt.draft AS type_draft, rt.published AS type_pub, "
             "r.number AS room_number, r.clean AS room_clean, "
             "(SELECT COUNT(*) FROM flags f WHERE f.entity='stay' AND f.entity_id=s.id AND f.resolved_at IS NULL) AS flags, "
             "(SELECT COUNT(*) FROM stay_occupants o WHERE o.stay_id=s.id) AS registered")


def stays_where(c, where, *args, order='s.check_in, g.name', limit=500):
    rows = q(c, f'SELECT {STAY_COLS} FROM stays s JOIN guests g ON g.id=s.guest_id JOIN room_types rt ON rt.id=s.room_type_id '
                f'LEFT JOIN rooms r ON r.id=s.room_id WHERE {where} ORDER BY {order} LIMIT {int(limit)}', *args)
    for x in rows:
        x['type_name'] = tname(store.jload(x.pop('type_pub')) or store.jload(x.pop('type_draft', None)) or {})
        x.pop('type_draft', None)
    return rows


def room_board(c):
    t = store.today()
    out = []
    for rm in q(c, 'SELECT r.*, rt.code AS type_code, rt.draft, rt.published FROM rooms r JOIN room_types rt ON rt.id=r.room_type_id WHERE r.active=1 ORDER BY r.number'):
        occ = q1(c, "SELECT s.id, s.ref, s.check_out, g.name FROM stays s JOIN guests g ON g.id=s.guest_id WHERE s.room_id=? AND s.status='in_house'", rm['id'])
        blk = q1(c, 'SELECT * FROM room_blocks WHERE room_id=? AND active=1 AND start_date<=? AND end_date>? ORDER BY start_date', rm['id'], t, t)
        nxt = q1(c, "SELECT s.ref, s.check_in FROM stays s WHERE s.room_id=? AND s.status='confirmed' AND s.check_in>=? ORDER BY s.check_in LIMIT 1", rm['id'], t)
        out.append({'id': rm['id'], 'number': rm['number'], 'type_code': rm['type_code'], 'type_name': tname(store.jload(rm['published']) or store.jload(rm['draft'])),
                    'clean': bool(rm['clean']), 'occupied': bool(occ), 'stay': occ, 'block': blk, 'next': nxt,
                    'blocks': q(c, 'SELECT * FROM room_blocks WHERE room_id=? AND active=1 AND end_date>? ORDER BY start_date', rm['id'], t)})
    return out


def flag_rows(c, entities):
    out = []
    for e in entities:
        table = {'stay': 'stays', 'appointment': 'appointments', 'amenity': 'amenity_bookings'}[e]
        for f in q(c, f'SELECT f.*, x.ref FROM flags f JOIN {table} x ON x.id=f.entity_id WHERE f.entity=? AND f.resolved_at IS NULL ORDER BY f.id DESC', e):
            out.append(f)
    return out


def spa_for_stays(c, where, *args):
    rows = q(c, 'SELECT a.id, a.ref, a.date, a.start_min, a.end_min, a.status, a.stay_id, t.draft, t.published, s.ref AS stay_ref, g.name AS guest_name, r.number AS room_number '
                'FROM appointments a JOIN treatments t ON t.id=a.treatment_id JOIN stays s ON s.id=a.stay_id JOIN guests g ON g.id=a.guest_id '
                f'LEFT JOIN rooms r ON r.id=s.room_id WHERE {where} ORDER BY a.date, a.start_min', *args)
    for x in rows:
        x['treatment'] = tname(store.jload(x.pop('published')) or store.jload(x.pop('draft', None)))
        x.pop('draft', None)
        x['time'], x['end_time'] = hm(x['start_min']), hm(x['end_min'])
    return rows


@route('GET', '/api/hotel/today', HOTEL)
def hotel_today(r):
    c, t = r.conn, store.today()
    board = room_board(c)
    amen = q(c, "SELECT b.id, b.ref, b.date, b.start_min, b.end_min, b.party, b.status, f.code, f.draft, f.published, s.ref AS stay_ref, g.name AS guest_name "
                "FROM amenity_bookings b JOIN facilities f ON f.id=b.facility_id JOIN guests g ON g.id=b.guest_id LEFT JOIN stays s ON s.id=b.stay_id "
                "WHERE b.date=? AND b.status<>'cancelled' ORDER BY b.start_min", t)
    for x in amen:
        x['facility'] = tname(store.jload(x.pop('published')) or store.jload(x.pop('draft')))
        x['time'], x['end_time'] = hm(x['start_min']), hm(x['end_min'])
    return {
        'date': t,
        'arrivals': stays_where(c, "s.status='confirmed' AND s.check_in<=? AND s.check_out>?", t, t),
        'departures': stays_where(c, "s.status='in_house' AND s.check_out<=?", t),
        'in_house': in_house_people(c, contacts=True),
        'dirty_rooms': [x for x in board if not x['clean'] and not x['occupied']],
        'blocked_rooms': [x for x in board if x['block']],
        'amenities': amen,
        'entries_today': q1(c, 'SELECT COUNT(*) AS n, COALESCE(SUM(party),0) AS people FROM amenity_entries WHERE date=?', t),
        'spa': spa_for_stays(c, "a.date=? AND a.status<>'cancelled'", t),
        'flags': flag_rows(c, ('stay', 'amenity')),
        'counts': {'rooms': len(board), 'occupied': sum(1 for x in board if x['occupied']), 'dirty': sum(1 for x in board if not x['clean']),
                   'blocked': sum(1 for x in board if x['block'])},
    }


@route('GET', '/api/hotel/search', HOTEL)
def hotel_search(r):
    s = (r.arg('q') or '').strip()
    if len(s) < 2:
        return []
    ref = store.norm_ref(s)
    digits = '' if any(ch.isalpha() for ch in s) else ''.join(ch for ch in s if ch.isdigit())  # a reference like ZR-7K3Q2M is not a phone number
    return stays_where(r.conn, "(s.ref=? OR s.ref LIKE ? OR g.name LIKE ? OR (? <> '' AND REPLACE(REPLACE(g.phone,' ',''),'-','') LIKE ?))",
                       ref, ref + '%', '%' + s + '%', digits, '%' + digits + '%', order='s.check_in DESC', limit=50)


@route('GET', '/api/hotel/calendar', HOTEL)
def hotel_calendar(r):
    c = r.conn
    start = store.pdate(r.arg('from') or store.today()).isoformat()
    days = store.i_req(r.arg('days', 14), 'days', 1, 62)
    end = store.add_days(start, days)
    types = q(c, 'SELECT id, code, draft, published, max_guests FROM room_types WHERE active=1 ORDER BY sort, id')
    free = {}
    for t in types:
        free[t['id']] = store.type_nightly(c, t['id'], start, end)
        t['name'] = tname(store.jload(t.pop('published')) or store.jload(t.pop('draft')))
        t.pop('draft', None)
    return {'from': start, 'to': end, 'days': store.nights(start, end), 'types': types, 'free': free,
            'rooms': q(c, 'SELECT id, number, room_type_id, clean FROM rooms WHERE active=1 ORDER BY number'),
            'stays': stays_where(c, "s.status IN ('confirmed','in_house','checked_out') AND s.check_in<? AND s.check_out>?", end, start),
            'blocks': q(c, 'SELECT * FROM room_blocks WHERE active=1 AND start_date<? AND end_date>?', end, start)}


@route('GET', '/api/hotel/availability', HOTEL)
def hotel_availability(r):
    c = r.conn
    ci, co = r.arg('check_in', ''), r.arg('check_out', '')
    exclude = int(r.arg('exclude')) if r.arg('exclude') else None
    guests = store.i_req(r.arg('guests', 1), 'guests', 1, 20)
    store.pdate(ci), store.pdate(co)
    if co <= ci:
        raise ApiError(400, 'dates_order', 'Дата выезда должна быть позже даты заезда')
    out = []
    for t in q(c, 'SELECT * FROM room_types WHERE active=1 ORDER BY sort, id'):
        out.append({'id': t['id'], 'code': t['code'], 'name': tname(content_of(t)), 'max_guests': t['max_guests'], 'fits': guests <= t['max_guests'],
                    'free': store.type_free(c, t['id'], ci, co, exclude), 'rooms': store.free_rooms(c, t['id'], ci, co, exclude)})
    return out


def in_house_people(c, contacts=False):
    """One row per person in each occupied room, plus a row for every place still unregistered.
    contacts=False (spa reception): names and rooms only, never documents, contacts or photos."""
    out = []
    for s in q(c, "SELECT s.id, s.ref, s.guests, s.check_in, s.check_out, s.guest_id, r.number AS room_number FROM stays s "
                  "LEFT JOIN rooms r ON r.id=s.room_id WHERE s.status='in_house' ORDER BY r.number, s.id"):
        people = store.occupants(c, s['id'])
        base = {'stay_id': s['id'], 'ref': s['ref'], 'room_number': s['room_number'], 'check_in': s['check_in'], 'check_out': s['check_out'],
                'guests': s['guests'], 'registered_count': len(people)}
        for o in people:
            row = dict(base, guest_id=o['guest_id'], name=o['name'], position=o['position'], is_booker=bool(o['is_booker']), registered=True)
            if contacts:
                row.update(phone=o['phone'], email=o['email'])
            out.append(row)
        taken = {o['position'] for o in people}
        for pos in range(1, s['guests'] + 1):
            if pos not in taken and len(people) < s['guests']:
                out.append(dict(base, guest_id=None, name=None, position=pos, is_booker=False, registered=False))
                people.append({'position': pos})
    return out


@route('GET', r'/api/hotel/stays/(\d+)', HOTEL)
def hotel_stay(r):
    c, sid = r.conn, int(r.params[0])
    rows = stays_where(c, 's.id=?', sid)
    if not rows:
        raise ApiError(404, 'not_found', 'Бронь не найдена')
    s = rows[0]
    start = max(s['check_in'], store.today()) if s['status'] == 'in_house' else s['check_in']
    s['free_rooms'] = store.free_rooms(c, s['room_type_id'], start, s['check_out'], exclude=sid) if s['status'] in store.ACTIVE_STAY and start < s['check_out'] else []
    s['spa'] = spa_for_stays(c, 'a.stay_id=?', sid)
    s['amenities'] = [dict(x, time=hm(x['start_min']), facility=tname(store.jload(x.pop('published')) or store.jload(x.pop('draft'))))
                      for x in q(c, 'SELECT b.*, f.draft, f.published FROM amenity_bookings b JOIN facilities f ON f.id=b.facility_id WHERE b.stay_id=? ORDER BY b.date, b.start_min', sid)]
    s['flags_list'] = store.open_flags(c, 'stay', sid)
    s['history'] = q(c, "SELECT at, actor, action, details FROM audit WHERE entity='stay' AND entity_id=? ORDER BY id DESC", sid)
    s['occupants'] = store.occupants(c, sid)
    s['registration'] = store.registration(c, s)
    s['booker'] = q1(c, 'SELECT g.id, g.name, g.phone, g.email, g.birth_date, g.nationality, g.doc_number FROM guests g WHERE g.id=?',
                     q1(c, 'SELECT guest_id FROM stays WHERE id=?', sid)['guest_id'])
    return s


def staff_source(v):
    if v not in ('phone', 'walk_in'):
        raise ApiError(400, 'bad_source', 'Укажите источник: телефон или без брони (walk-in)')
    return v


@route('POST', '/api/hotel/stays', HOTEL)
def hotel_create_stay(r):
    b = r.body
    resp = store.create_stay(r.conn, r.user, {'room_type_id': b.get('room_type_id'), 'check_in': b.get('check_in'), 'check_out': b.get('check_out'),
                                             'guests': b.get('guests'), 'room_id': b.get('room_id'), 'guest': b.get('guest'), 'notes': b.get('notes'), 'lang': b.get('lang')},
                             staff_source(b.get('source')), idem=r.headers.get('Idempotency-Key'))
    return {'id': resp['id'], 'ref': resp['ref'], 'token': resp.get('token')}


@route('POST', r'/api/hotel/stays/(\d+)/amend', HOTEL)
def hotel_amend(r):
    return store.amend_stay(r.conn, r.user, int(r.params[0]), r.body)


@route('POST', r'/api/hotel/stays/(\d+)/(checkin|checkout|cancel|no_show)', HOTEL)
def hotel_status(r):
    return store.stay_set_status(r.conn, r.user, int(r.params[0]), r.params[1])


@route('POST', r'/api/hotel/stays/(\d+)/room', HOTEL)
def hotel_assign(r):
    return store.assign_room(r.conn, r.user, int(r.params[0]), r.body.get('room_id'))


@route('POST', r'/api/hotel/stays/(\d+)/link', HOTEL)
def hotel_new_link(r):
    """Issue a new private management link (the old one stops working)."""
    sid = int(r.params[0])
    token, th = store.new_token()
    with store.tx(r.conn):
        if not ex(r.conn, 'UPDATE stays SET token_hash=? WHERE id=?', th, sid).rowcount:
            raise ApiError(404, 'not_found', 'Бронь не найдена')
        store.log(r.conn, r.user, 'stay.new_link', 'stay', sid)
    return {'token': token}


@route('POST', r'/api/hotel/stays/(\d+)/occupants', HOTEL)
def hotel_add_occupant(r):
    return store.add_occupant(r.conn, r.user, int(r.params[0]), r.body)


@route('POST', r'/api/hotel/occupants/(\d+)', HOTEL)
def hotel_update_occupant(r):
    return store.update_occupant(r.conn, r.user, int(r.params[0]), r.body)


@route('POST', r'/api/hotel/occupants/(\d+)/remove', HOTEL)
def hotel_remove_occupant(r):
    return store.remove_occupant(r.conn, r.user, int(r.params[0]))


@route('POST', r'/api/hotel/occupants/(\d+)/passport', HOTEL)
def hotel_passport_upload(r):
    """Raw image body (Content-Type image/*). Real format and size are checked on the server."""
    return store.save_passport(r.conn, r.user, int(r.params[0]), r.raw)


@route('GET', r'/api/hotel/occupants/(\d+)/passport', HOTEL)
def hotel_passport_view(r):
    data, ctype = store.read_passport(r.conn, int(r.params[0]))
    return web.Raw(data, ctype)


@route('GET', '/api/hotel/guests', HOTEL)
def hotel_guest_search(r):
    """Existing guest profiles, to register a returning guest without creating a duplicate."""
    s = (r.arg('q') or '').strip()
    if len(s) < 2:
        return []
    digits = '' if any(ch.isalpha() for ch in s) else ''.join(ch for ch in s if ch.isdigit())  # a reference like ZR-7K3Q2M is not a phone number
    return q(r.conn, "SELECT id, name, phone, email, birth_date, nationality, doc_number FROM guests WHERE name LIKE ? OR doc_number=? "
                     "OR (? <> '' AND REPLACE(REPLACE(phone,' ',''),'-','') LIKE ?) ORDER BY id DESC LIMIT 20",
             '%' + s + '%', s.upper(), digits, '%' + digits + '%')


@route('GET', '/api/hotel/rooms', HOTEL)
def hotel_rooms(r):
    return room_board(r.conn)


@route('POST', r'/api/hotel/rooms/(\d+)/clean', HOTEL)
def hotel_room_clean(r):
    return store.set_room_clean(r.conn, r.user, int(r.params[0]), bool(r.body.get('clean', True)))


@route('POST', '/api/hotel/blocks', HOTEL)
def hotel_block(r):
    b = r.body
    return store.add_room_block(r.conn, r.user, int(b.get('room_id') or 0), store.pdate(b.get('start_date')).isoformat(),
                                store.pdate(b.get('end_date')).isoformat(), b.get('reason'))


@route('POST', r'/api/hotel/blocks/(\d+)/remove', HOTEL)
def hotel_block_remove(r):
    with store.tx(r.conn):
        b = q1(r.conn, 'SELECT * FROM room_blocks WHERE id=?', int(r.params[0]))
        if not b:
            raise ApiError(404, 'not_found', 'Блокировка не найдена')
        ex(r.conn, 'UPDATE room_blocks SET active=0 WHERE id=?', b['id'])
        store.log(r.conn, r.user, 'room.unblock', 'room', b['room_id'], {'from': b['start_date'], 'to': b['end_date']})
    return {'ok': True}


@route('GET', '/api/hotel/amenities', HOTEL)
def hotel_amenities(r):
    c = r.conn
    date = store.pdate(r.arg('date') or store.today()).isoformat()
    stay = None
    if r.arg('stay_id'):
        rows = stays_where(c, 's.id=?', int(r.arg('stay_id')))
        stay = rows[0] if rows else None
    out = []
    for f in q(c, "SELECT * FROM facilities WHERE kind='amenity' ORDER BY sort, id"):
        w = store.open_window(c, f, date)
        bookings = q(c, "SELECT b.id, b.ref, b.start_min, b.end_min, b.party, b.status, s.ref AS stay_ref, g.name AS guest_name, b.stay_id FROM amenity_bookings b "
                        "JOIN guests g ON g.id=b.guest_id LEFT JOIN stays s ON s.id=b.stay_id WHERE b.facility_id=? AND b.date=? AND b.status<>'cancelled' ORDER BY b.start_min",
                     f['id'], date)
        for x in bookings:
            x['time'], x['end_time'] = hm(x['start_min']), hm(x['end_min'])
        entries = q1(c, 'SELECT COUNT(*) AS n, COALESCE(SUM(party),0) AS people FROM amenity_entries WHERE facility_id=? AND date=?', f['id'], date)
        out.append({'id': f['id'], 'code': f['code'], 'name': tname(content_of(f)), 'mode': f['mode'], 'capacity': f['capacity'], 'session_min': f['session_min'],
                    'included': bool(f['included']), 'guests_only': bool(f['guests_only']), 'active': bool(f['active']),
                    'hours': w and [hm(w[0]), hm(w[1])], 'week': hours_list(c, f['id']),
                    'closures': [{'from': hm(a), 'to': hm(b), 'reason': why} for a, b, why in store.closure_windows(c, 'facility', f['id'], date)],
                    'sessions': store.amenity_sessions(c, f, date), 'bookings': bookings, 'entries': entries,
                    'eligibility': (store.amenity_eligibility(c, f, q1(c, 'SELECT * FROM stays WHERE id=?', stay['id']), date) or 'ok') if stay else None})
    return {'date': date, 'stay': stay, 'facilities': out}


@route('POST', '/api/hotel/amenity-bookings', HOTEL)
def hotel_amenity_book(r):
    return store.book_amenity(r.conn, r.user, r.body, idem=r.headers.get('Idempotency-Key'))


@route('POST', r'/api/hotel/amenity-bookings/(\d+)/cancel', HOTEL)
def hotel_amenity_cancel(r):
    return store.cancel_amenity(r.conn, r.user, int(r.params[0]))


@route('POST', '/api/hotel/amenity-entries', HOTEL)
def hotel_amenity_entry(r):
    return store.amenity_entry(r.conn, r.user, r.body)


# ================================================================ spa reception
APPT_COLS = ("a.id, a.ref, a.date, a.start_min, a.end_min, a.busy_end_min, a.status, a.source, a.treatment_id, a.therapist_id, a.therapist2_id, a.troom_id, "
             "a.stay_id, a.stay_hint, a.notes, g.name AS guest_name, g.phone, g.email, t.draft AS t_draft, t.published AS t_pub, t.duration_min, "
             "th.name AS therapist, th2.name AS therapist2, tr.name AS room, s.ref AS stay_ref, s.check_in AS stay_in, s.check_out AS stay_out, "
             "(SELECT COUNT(*) FROM flags f WHERE f.entity='appointment' AND f.entity_id=a.id AND f.resolved_at IS NULL) AS flags")


def appts_where(c, where, *args, order='a.date, a.start_min', limit=500):
    rows = q(c, f'SELECT {APPT_COLS} FROM appointments a JOIN guests g ON g.id=a.guest_id JOIN treatments t ON t.id=a.treatment_id '
                'JOIN therapists th ON th.id=a.therapist_id LEFT JOIN therapists th2 ON th2.id=a.therapist2_id JOIN treatment_rooms tr ON tr.id=a.troom_id '
                f'LEFT JOIN stays s ON s.id=a.stay_id WHERE {where} ORDER BY {order} LIMIT {int(limit)}', *args)
    for x in rows:
        x['treatment'] = tname(store.jload(x.pop('t_pub')) or store.jload(x.pop('t_draft', None)))
        x.pop('t_draft', None)
        x['time'], x['end_time'], x['busy_end'] = hm(x['start_min']), hm(x['end_min']), hm(x['busy_end_min'])
    return rows


@route('GET', '/api/spa/day', SPA)
def spa_day(r):
    c = r.conn
    date = store.pdate(r.arg('date') or store.today()).isoformat()
    day = store.SpaDay(c, date)
    ths = []
    for t in q(c, 'SELECT * FROM therapists WHERE active=1 ORDER BY name'):
        ths.append({'id': t['id'], 'name': t['name'],
                    'shifts': [{'start': hm(s['start_min']), 'end': hm(s['end_min']), 'break_start': hm(s['break_start']), 'break_end': hm(s['break_end'])}
                               for s in day.shifts.get(t['id'], [])],
                    'closures': [{'from': hm(a), 'to': hm(b), 'reason': w} for a, b, w in day.closed.get(('therapist', t['id']), [])]})
    rooms = [{'id': x['id'], 'name': x['name'], 'kind': x['kind'],
              'closures': [{'from': hm(a), 'to': hm(b), 'reason': w} for a, b, w in day.closed.get(('troom', x['id']), [])]} for x in day.rooms]
    return {'date': date, 'today': store.today(), 'hours': day.hours and [hm(day.hours[0]), hm(day.hours[1])],
            'spa_closures': [{'from': hm(a), 'to': hm(b), 'reason': w} for a, b, w in day.spa_closed],
            'therapists': ths, 'rooms': rooms, 'appointments': appts_where(c, 'a.date=?', date),
            'flags': flag_rows(c, ('appointment',))}


@route('GET', '/api/spa/search', SPA)
def spa_search(r):
    s = (r.arg('q') or '').strip()
    if len(s) < 2:
        return []
    ref = store.norm_ref(s)
    digits = '' if any(ch.isalpha() for ch in s) else ''.join(ch for ch in s if ch.isdigit())  # a reference like ZR-7K3Q2M is not a phone number
    return appts_where(r.conn, "(a.ref=? OR a.ref LIKE ? OR g.name LIKE ? OR (? <> '' AND REPLACE(REPLACE(g.phone,' ',''),'-','') LIKE ?))",
                       ref, ref + '%', '%' + s + '%', digits, '%' + digits + '%', order='a.date DESC, a.start_min', limit=50)


@route('GET', r'/api/spa/appointments/(\d+)', SPA)
def spa_appt(r):
    c, aid = r.conn, int(r.params[0])
    rows = appts_where(c, 'a.id=?', aid)
    if not rows:
        raise ApiError(404, 'not_found', 'Запись не найдена')
    a = rows[0]
    a['flags_list'] = store.open_flags(c, 'appointment', aid)
    a['history'] = q(c, "SELECT at, actor, action, details FROM audit WHERE entity='appointment' AND entity_id=? ORDER BY id DESC", aid)
    return a


@route('GET', '/api/spa/slots', SPA)
def spa_slots(r):
    c = r.conn
    tr = store.treatment_row(c, tid=int(r.arg('treatment_id') or 0))
    date = store.pdate(r.arg('date')).isoformat()
    exclude = int(r.arg('exclude')) if r.arg('exclude') else None
    want = [int(r.arg('therapist_id'))] if r.arg('therapist_id') else None
    names = {t['id']: t['name'] for t in q(c, 'SELECT id, name FROM therapists')}
    day = store.SpaDay(c, date, exclude)
    sl = day.slots(tr, online=False, want=want)
    # all qualified therapists free at each time, so staff can choose
    for s in sl:
        e, be = s['start_min'] + tr['duration_min'], s['start_min'] + tr['duration_min'] + tr['cleanup_min']
        s['free_therapists'] = [{'id': t, 'name': names.get(t)} for t in sorted(day.skills.get(tr['id'], set())) if not day.therapist_ok(t, s['start_min'], e, be)]
    return {'date': date, 'hours': day.hours and [hm(day.hours[0]), hm(day.hours[1])], 'slots': sl}


@route('POST', '/api/spa/appointments', SPA)
def spa_create(r):
    b = r.body
    resp = store.create_appointment(r.conn, r.user, {'treatment_id': b.get('treatment_id'), 'date': b.get('date'), 'start_min': b.get('start_min'),
                                                    'therapist_ids': b.get('therapist_ids'), 'guest': b.get('guest'), 'stay_id': b.get('stay_id'),
                                                    'guest_id': b.get('guest_id'), 'notes': b.get('notes')}, staff_source(b.get('source')),
                             idem=r.headers.get('Idempotency-Key'))
    return {'id': resp['id'], 'ref': resp['ref'], 'token': resp.get('token')}


@route('POST', r'/api/spa/appointments/(\d+)/reschedule', SPA)
def spa_reschedule(r):
    return store.reschedule_appointment(r.conn, r.user, int(r.params[0]), r.body)


@route('POST', r'/api/spa/appointments/(\d+)/status', SPA)
def spa_status(r):
    return store.appt_set_status(r.conn, r.user, int(r.params[0]), r.body.get('status'))


@route('POST', r'/api/spa/appointments/(\d+)/link', SPA)
def spa_link(r):
    return store.link_appointment(r.conn, r.user, int(r.params[0]), r.body.get('stay_id'), r.body.get('guest_id'))


@route('GET', '/api/spa/in-house', SPA)
def spa_in_house(r):
    """Hotel guests now staying, read-only for the spa: name, room and stay dates per person."""
    return in_house_people(r.conn, contacts=False)


@route('GET', '/api/spa/stays', SPA)
def spa_stays(r):
    """Stay lookup for linking: no phone or e-mail, only what is needed to recognise the guest."""
    s = (r.arg('q') or '').strip()
    if len(s) < 2:
        return []
    ref = store.norm_ref(s)
    return [{k: x[k] for k in ('id', 'ref', 'guest_name', 'check_in', 'check_out', 'status', 'room_number')}
            for x in stays_where(r.conn, "s.status IN ('confirmed','in_house') AND (s.ref=? OR s.ref LIKE ? OR g.name LIKE ?)", ref, ref + '%', '%' + s + '%', limit=20)]


# ================================================================ flags
FLAG_SCOPE = {'hotel': ('stay', 'amenity'), 'spa': ('appointment',), 'manager': ('stay', 'amenity', 'appointment')}


@route('GET', '/api/flags', ANY)
def flags_list(r):
    return flag_rows(r.conn, FLAG_SCOPE[r.user['role']])


@route('POST', r'/api/flags/(\d+)/resolve', ANY)
def flags_resolve(r):
    with store.tx(r.conn):
        f = q1(r.conn, 'SELECT * FROM flags WHERE id=?', int(r.params[0]))
        if not f or f['entity'] not in FLAG_SCOPE[r.user['role']]:
            raise ApiError(404, 'not_found', 'Отметка не найдена')
        ex(r.conn, 'UPDATE flags SET resolved_at=?, resolved_by=? WHERE id=?', store.now_iso(), r.user['id'], f['id'])
        store.log(r.conn, r.user, 'flag.resolve', f['entity'], f['entity_id'], {'message': f['message']})
    return {'ok': True}
