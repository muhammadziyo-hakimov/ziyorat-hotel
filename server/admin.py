"""Manager-only API: catalog and rules, opening hours, guest-facing content (draft -> preview -> publish),
staff accounts, reports and the audit log. Every rule change re-checks future bookings and flags the
ones that no longer fit."""
import json
import re

import store
import web
from store import ApiError, q, q1, ex, hm, tname, content_of
from web import route, MANAGER

# column type: (kind, required)
ENTITIES = {
    'room_types': {'code': 'code', 'max_guests': 'int+', 'sort': 'int', 'active': 'bool'},
    'rooms': {'number': 'str', 'room_type_id': 'fk:room_types', 'active': 'bool', 'notes': 'str?'},
    'facilities': {'code': 'code', 'kind': 'enum:spa,amenity,dining', 'mode': 'enum:none,open,exclusive,shared', 'capacity': 'int?',
                   'session_min': 'int?', 'guests_only': 'bool', 'included': 'bool', 'season_from': 'mmdd?', 'season_to': 'mmdd?',
                   'rules_confirmed': 'bool', 'active': 'bool', 'sort': 'int'},
    'treatments': {'code': 'code', 'category': 'str', 'duration_min': 'int+', 'cleanup_min': 'int', 'therapists_needed': 'enum:1,2',
                   'room_kind': 'str', 'equipment_id': 'fk?:equipment', 'active': 'bool', 'sort': 'int'},
    'therapists': {'name': 'str', 'active': 'bool'},
    'treatment_rooms': {'name': 'str', 'kind': 'str', 'active': 'bool'},
    'equipment': {'name': 'str', 'quantity': 'int', 'active': 'bool'},
    'shifts': {'therapist_id': 'fk:therapists', 'weekday': 'enum:0,1,2,3,4,5,6', 'start_min': 'time', 'end_min': 'time',
               'break_start': 'time?', 'break_end': 'time?'},
    'closures': {'target': 'enum:facility,therapist,troom,equipment', 'target_id': 'int+', 'start_date': 'date', 'end_date': 'date',
                 'start_min': 'time?', 'end_min': 'time?', 'reason': 'str?', 'active': 'bool'},
}
CONTENT_TABLES = ('room_types', 'treatments', 'facilities')


def clean_value(c, kind, v, name):
    opt = kind.endswith('?') or kind.startswith('fk?')
    if v in (None, '') and opt:
        return None
    k = kind.rstrip('?')
    if k == 'str':
        return store.s_req(v, name, 300)
    if k == 'code':
        v = store.s_req(v, name, 60)
        if not re.fullmatch(r'[a-z0-9][a-z0-9-]*', v):
            raise ApiError(400, 'bad_code', 'Код: латиница в нижнем регистре, цифры и дефис')
        return v
    if k in ('int', 'int+'):
        return store.i_req(v, name, 1 if k == 'int+' else 0, 100000)
    if k == 'bool':
        return 1 if v in (True, 1, '1', 'true', 'on') else 0
    if k.startswith('enum:'):
        opts = k[5:].split(',')
        if str(v) not in opts:
            raise ApiError(400, 'bad_' + name, f'Недопустимое значение: {name}')
        return int(v) if opts[0].isdigit() else str(v)
    if k == 'time':
        return store.parse_hm(v, name)
    if k == 'date':
        return store.pdate(v, name).isoformat()
    if k == 'mmdd':
        if not re.fullmatch(r'(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])', str(v)):
            raise ApiError(400, 'bad_' + name, 'Формат сезона: ММ-ДД')
        return str(v)
    if k.startswith('fk'):
        n = store.i_req(v, name, 1)
        if not q1(c, f"SELECT 1 FROM {k.split(':')[1]} WHERE id=?", n):
            raise ApiError(400, 'bad_' + name, f'Не найдено: {name}')
        return n
    raise ApiError(500, 'schema', kind)



def entity_rows(c, ent):
    rows = q(c, f'SELECT * FROM {ent} ORDER BY id')
    for x in rows:
        if ent in CONTENT_TABLES:
            x['name'] = tname(content_of(x))
            x['unpublished'] = x['draft'] != x['published']
            x.pop('draft'), x.pop('published')
        for k in ('start_min', 'end_min', 'break_start', 'break_end'):
            if k in x:
                x[k] = hm(x[k])
    return rows


@route('GET', r'/api/admin/(room_types|rooms|facilities|treatments|therapists|treatment_rooms|equipment|shifts|closures)', MANAGER)
def admin_list(r):
    return entity_rows(r.conn, r.params[0])


def save_entity(r, ent, eid):
    c = r.conn
    cols = ENTITIES[ent]
    vals = {}
    for k, kind in cols.items():
        if k in r.body or eid is None:
            vals[k] = clean_value(c, kind, r.body.get(k, (0 if k == 'rules_confirmed' else 1) if kind == 'bool' else None), k)  # rules are unconfirmed until ticked
    if ent == 'shifts' and vals.get('break_start') is not None and vals.get('break_end') is None:
        raise ApiError(400, 'bad_break', 'Укажите конец перерыва')
    if ent == 'closures' and vals.get('end_date') and vals.get('start_date') and vals['end_date'] < vals['start_date']:
        raise ApiError(400, 'dates_order', 'Конец закрытия раньше начала')
    if ent == 'facilities' and vals.get('mode') == 'shared' and not (vals.get('capacity') and vals.get('session_min')):
        raise ApiError(400, 'need_capacity', 'Для общих сеансов укажите вместимость и длительность сеанса')
    if ent == 'facilities' and vals.get('mode') == 'exclusive' and not vals.get('session_min'):
        raise ApiError(400, 'need_session', 'Для эксклюзивной брони укажите длительность сеанса')
    with store.tx(c):
        if eid is None:
            if ent in CONTENT_TABLES:
                name = r.body.get('name') or vals.get('code')
                vals['draft'] = json.dumps({'name': {l: name for l in store.LANGS}}, ensure_ascii=False)
            if ent in ('closures',):
                vals['created_at'], vals['created_by'] = store.now_iso(), r.user['id']
            keys = list(vals)
            try:
                eid = ex(c, f"INSERT INTO {ent}({','.join(keys)}) VALUES({','.join('?' * len(keys))})", *vals.values()).lastrowid
            except store.sqlite3.IntegrityError as e:
                raise ApiError(409, 'duplicate', 'Такая запись уже есть: ' + str(e))
            store.log(c, r.user, ent + '.create', ent, eid, vals if ent not in CONTENT_TABLES else {k: v for k, v in vals.items() if k != 'draft'})
        else:
            old = q1(c, f'SELECT * FROM {ent} WHERE id=?', eid)
            if not old:
                raise ApiError(404, 'not_found', 'Запись не найдена')
            diff = {k: [old[k], v] for k, v in vals.items() if old[k] != v}
            if diff:
                try:
                    ex(c, f"UPDATE {ent} SET {', '.join(k + '=?' for k in diff)} WHERE id=?", *[v[1] for v in diff.values()], eid)
                except store.sqlite3.IntegrityError as e:
                    raise ApiError(409, 'duplicate', 'Такая запись уже есть: ' + str(e))
                store.log(c, r.user, ent + '.update', ent, eid, diff)
        flagged = store.revalidate(c)
    return {'ok': True, 'id': eid, 'flagged': flagged}


@route('POST', r'/api/admin/(room_types|rooms|facilities|treatments|therapists|treatment_rooms|equipment|shifts|closures)', MANAGER)
def admin_create(r):
    return save_entity(r, r.params[0], None)


@route('POST', r'/api/admin/(room_types|rooms|facilities|treatments|therapists|treatment_rooms|equipment|shifts|closures)/(\d+)', MANAGER)
def admin_update(r):
    return save_entity(r, r.params[0], int(r.params[1]))


@route('POST', r'/api/admin/shifts/(\d+)/delete', MANAGER)
def admin_shift_delete(r):
    with store.tx(r.conn):
        sh = q1(r.conn, 'SELECT * FROM shifts WHERE id=?', int(r.params[0]))
        if not sh:
            raise ApiError(404, 'not_found', 'Смена не найдена')
        ex(r.conn, 'DELETE FROM shifts WHERE id=?', sh['id'])
        store.log(r.conn, r.user, 'shifts.delete', 'shifts', sh['id'], {k: sh[k] for k in ('therapist_id', 'weekday', 'start_min', 'end_min')})
        flagged = store.revalidate(r.conn)
    return {'ok': True, 'flagged': flagged}


# ---------------------------------------------------------------- opening hours and qualifications
@route('GET', r'/api/admin/hours/(\d+)', MANAGER)
def admin_hours(r):
    fid = int(r.params[0])
    have = {h['weekday']: h for h in q(r.conn, 'SELECT * FROM facility_hours WHERE facility_id=?', fid)}
    return [{'weekday': d, 'open': hm(have[d]['open_min']) if d in have else None, 'close': hm(have[d]['close_min']) if d in have else None} for d in range(7)]


@route('POST', r'/api/admin/hours/(\d+)', MANAGER)
def admin_hours_save(r):
    c, fid = r.conn, int(r.params[0])
    days = r.body.get('days')
    if not isinstance(days, list) or len(days) != 7:
        raise ApiError(400, 'bad_hours', 'Нужны часы для 7 дней')
    rows = []
    for d, x in enumerate(days):
        o, cl = store.parse_hm((x or {}).get('open'), 'open', True), store.parse_hm((x or {}).get('close'), 'close', True)
        if (o is None) != (cl is None):
            raise ApiError(400, 'bad_hours', 'Укажите и открытие, и закрытие (или оставьте оба пустыми)')
        if o is not None:
            if cl <= o:
                raise ApiError(400, 'bad_hours', 'Закрытие должно быть позже открытия')
            rows.append((fid, d, o, cl))
    with store.tx(c):
        f = q1(c, 'SELECT * FROM facilities WHERE id=?', fid)
        if not f:
            raise ApiError(404, 'not_found', 'Объект не найден')
        old = [(h['weekday'], hm(h['open_min']), hm(h['close_min'])) for h in q(c, 'SELECT * FROM facility_hours WHERE facility_id=? ORDER BY weekday', fid)]
        ex(c, 'DELETE FROM facility_hours WHERE facility_id=?', fid)
        for row in rows:
            ex(c, 'INSERT INTO facility_hours(facility_id, weekday, open_min, close_min) VALUES(?,?,?,?)', *row)
        store.log(c, r.user, 'hours.update', 'facilities', fid, {'code': f['code'], 'before': old, 'after': [(d, hm(o), hm(cl)) for _, d, o, cl in rows]})
        flagged = store.revalidate(c)
    return {'ok': True, 'flagged': flagged}


@route('GET', r'/api/admin/skills/(\d+)', MANAGER)
def admin_skills(r):
    return [x['treatment_id'] for x in q(r.conn, 'SELECT treatment_id FROM therapist_skills WHERE therapist_id=?', int(r.params[0]))]


@route('POST', r'/api/admin/skills/(\d+)', MANAGER)
def admin_skills_save(r):
    c, tid = r.conn, int(r.params[0])
    ids = sorted({int(x) for x in (r.body.get('treatment_ids') or [])})
    with store.tx(c):
        if not q1(c, 'SELECT 1 FROM therapists WHERE id=?', tid):
            raise ApiError(404, 'not_found', 'Мастер не найден')
        ex(c, 'DELETE FROM therapist_skills WHERE therapist_id=?', tid)
        for i in ids:
            if q1(c, 'SELECT 1 FROM treatments WHERE id=?', i):
                ex(c, 'INSERT INTO therapist_skills VALUES(?,?)', tid, i)
        store.log(c, r.user, 'skills.update', 'therapists', tid, {'treatments': ids})
        flagged = store.revalidate(c)
    return {'ok': True, 'flagged': flagged}


# ---------------------------------------------------------------- guest-facing content
def content_item(c, kind, eid):
    if kind == 'content':
        row = q1(c, 'SELECT * FROM content WHERE key=?', eid)
    elif kind in CONTENT_TABLES:
        row = q1(c, f'SELECT * FROM {kind} WHERE id=?', int(eid))
    else:
        row = None
    if not row:
        raise ApiError(404, 'not_found', 'Не найдено')
    return row


@route('GET', '/api/admin/content', MANAGER)
def admin_content(r):
    c = r.conn
    out = []
    for kind in CONTENT_TABLES:
        for x in q(c, f'SELECT * FROM {kind} ORDER BY sort, id'):
            out.append({'kind': kind, 'id': x['id'], 'code': x['code'], 'name': tname(content_of(x)), 'draft': store.jload(x['draft']),
                        'published': store.jload(x['published']), 'unpublished': x['draft'] != x['published']})
    for x in q(c, 'SELECT * FROM content ORDER BY key'):
        out.append({'kind': 'content', 'id': x['key'], 'code': x['key'], 'name': x['key'], 'draft': store.jload(x['draft']),
                    'published': store.jload(x['published']), 'unpublished': x['draft'] != x['published']})
    return out


def check_content(d):
    if not isinstance(d, dict):
        raise ApiError(400, 'bad_content', 'Неверный формат')
    s = json.dumps(d, ensure_ascii=False)
    if len(s) > 20000:
        raise ApiError(400, 'too_big', 'Слишком длинный текст')
    photo = d.get('photo')
    if photo and not re.fullmatch(r'assets/img/[\w.-]+\.(webp|jpg|jpeg|png)', photo):
        raise ApiError(400, 'bad_photo', 'Фото: путь вида assets/img/имя.webp')
    if d.get('price') not in (None, '') and not isinstance(d.get('price'), (int, float)):
        raise ApiError(400, 'bad_price', 'Цена: число или пусто')
    return s


@route('POST', r'/api/admin/content/(room_types|treatments|facilities|content)/([\w-]+)', MANAGER)
def admin_content_save(r):
    c, kind, eid = r.conn, r.params[0], r.params[1]
    s = check_content(r.body.get('draft'))
    with store.tx(c):
        content_item(c, kind, eid)
        if kind == 'content':
            ex(c, 'UPDATE content SET draft=?, updated_at=? WHERE key=?', s, store.now_iso(), eid)
        else:
            ex(c, f'UPDATE {kind} SET draft=? WHERE id=?', s, int(eid))
        store.log(c, r.user, 'content.draft', kind, None if kind == 'content' else int(eid), {'item': eid})
    return {'ok': True}


@route('POST', r'/api/admin/content/(room_types|treatments|facilities|content)/([\w-]+)/publish', MANAGER)
def admin_content_publish(r):
    c, kind, eid = r.conn, r.params[0], r.params[1]
    with store.tx(c):
        row = content_item(c, kind, eid)
        if kind == 'content':
            ex(c, 'UPDATE content SET published=draft, published_at=? WHERE key=?', store.now_iso(), eid)
        else:
            ex(c, f'UPDATE {kind} SET published=draft WHERE id=?', int(eid))
        store.log(c, r.user, 'content.publish', kind, None if kind == 'content' else int(eid),
                  {'item': eid, 'before': store.jload(row['published']), 'after': store.jload(row['draft'])})
    return {'ok': True}


@route('POST', '/api/admin/photos', MANAGER)
def admin_photo_upload(r):
    """Raw image body. The real format and size are checked on the server."""
    return store.save_site_photo(r.conn, r.user, r.raw)


# ---------------------------------------------------------------- settings
NUM_SETTINGS = ('room_change_cutoff_hours', 'spa_change_cutoff_hours', 'spa_slot_step_min', 'spa_online_lead_min', 'max_nights', 'room_days_ahead', 'spa_days_ahead')


@route('GET', '/api/admin/settings', MANAGER)
def admin_settings(r):
    return store.settings(r.conn)


@route('POST', '/api/admin/settings', MANAGER)
def admin_settings_save(r):
    c = r.conn
    new = {}
    for k, v in r.body.items():
        if k not in store.DEFAULT_SETTINGS:
            continue
        if k in NUM_SETTINGS:
            v = store.i_req(v, k, 0, 1000) if k != 'spa_slot_step_min' else store.i_req(v, k, 5, 120)
        elif k in ('checkin_time', 'checkout_time'):
            v = hm(store.parse_hm(v, k))
        else:
            v = store.s_req(v, k, 200)
        new[k] = v
    with store.tx(c):
        old = store.settings(c)
        for k, v in new.items():
            ex(c, 'INSERT INTO settings(key, value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, json.dumps(v, ensure_ascii=False))
        store.log(c, r.user, 'settings.update', 'settings', None, {k: [old.get(k), v] for k, v in new.items() if old.get(k) != v})
    return store.settings(c)


# ---------------------------------------------------------------- staff accounts
@route('GET', '/api/admin/staff', MANAGER)
def admin_staff(r):
    return q(r.conn, 'SELECT id, username, name, role, active, created_at FROM staff ORDER BY active DESC, name')


@route('POST', '/api/admin/staff', MANAGER)
def admin_staff_create(r):
    b = r.body
    username = store.s_req(b.get('username'), 'username', 40).lower()
    if not re.fullmatch(r'[a-z0-9._-]{3,40}', username):
        raise ApiError(400, 'bad_username', 'Логин: латиница, цифры, точка, дефис (от 3 символов)')
    role = b.get('role')
    if role not in web.ROLES:
        raise ApiError(400, 'bad_role', 'Неверная роль')
    pw = web.hash_pw(b.get('password'))
    with store.tx(r.conn):
        if q1(r.conn, 'SELECT 1 FROM staff WHERE username=?', username):
            raise ApiError(409, 'duplicate', 'Такой логин уже есть')
        sid = ex(r.conn, 'INSERT INTO staff(username, name, role, pw_hash, created_at) VALUES(?,?,?,?,?)',
                 username, store.s_req(b.get('name'), 'name', 80), role, pw, store.now_iso()).lastrowid
        store.log(r.conn, r.user, 'staff.create', 'staff', sid, {'username': username, 'role': role})
    return {'ok': True, 'id': sid}


@route('POST', r'/api/admin/staff/(\d+)', MANAGER)
def admin_staff_update(r):
    c, sid, b = r.conn, int(r.params[0]), r.body
    with store.tx(c):
        st = q1(c, 'SELECT * FROM staff WHERE id=?', sid)
        if not st:
            raise ApiError(404, 'not_found', 'Сотрудник не найден')
        if sid == r.user['id'] and (b.get('active') in (False, 0, '0') or (b.get('role') and b.get('role') != 'manager')):
            raise ApiError(409, 'self', 'Нельзя отключить себя или снять с себя роль управляющего')
        diff = {}
        if 'name' in b:
            diff['name'] = store.s_req(b['name'], 'name', 80)
        if 'role' in b:
            if b['role'] not in web.ROLES:
                raise ApiError(400, 'bad_role', 'Неверная роль')
            diff['role'] = b['role']
        if 'active' in b:
            diff['active'] = 1 if b['active'] in (True, 1, '1') else 0
        if b.get('password'):
            diff['pw_hash'] = web.hash_pw(b['password'])
        if diff:
            ex(c, f"UPDATE staff SET {', '.join(k + '=?' for k in diff)} WHERE id=?", *diff.values(), sid)
            if 'active' in diff or 'role' in diff or 'pw_hash' in diff:
                ex(c, 'DELETE FROM sessions WHERE staff_id=?', sid)  # changes take effect at once
            store.log(c, r.user, 'staff.update', 'staff', sid, {k: ('***' if k == 'pw_hash' else [st[k], v]) for k, v in diff.items()})
    return {'ok': True}


# ---------------------------------------------------------------- reports (from saved records, no personal data)
@route('GET', '/api/admin/reports', MANAGER)
def admin_reports(r):
    c = r.conn
    a, b = store.pdate(r.arg('from')).isoformat(), store.pdate(r.arg('to')).isoformat()
    if b < a:
        raise ApiError(400, 'dates_order', 'Конец периода раньше начала')
    if len(store.nights(a, store.add_days(b, 1))) > 370:
        raise ApiError(400, 'too_long', 'Период не больше года')
    days = store.nights(a, store.add_days(b, 1))
    rooms = q(c, 'SELECT id FROM rooms WHERE active=1')
    blocks = q(c, 'SELECT room_id, start_date, end_date FROM room_blocks WHERE active=1 AND start_date<=? AND end_date>?', b, a)
    sold_rows = q(c, "SELECT check_in, check_out FROM stays WHERE status IN ('confirmed','in_house','checked_out') AND check_in<=? AND check_out>?", b, a)
    occ = []
    for d in days:
        avail = len(rooms) - len({x['room_id'] for x in blocks if x['start_date'] <= d < x['end_date']})
        sold = sum(1 for s in sold_rows if s['check_in'] <= d < s['check_out'])
        occ.append({'date': d, 'available': avail, 'sold': sold, 'pct': round(100 * sold / avail, 1) if avail else None,
                    'arrivals': q1(c, "SELECT COUNT(*) n FROM stays WHERE check_in=? AND status IN ('confirmed','in_house','checked_out')", d)['n'],
                    'departures': q1(c, "SELECT COUNT(*) n FROM stays WHERE check_out=? AND status IN ('in_house','checked_out','confirmed')", d)['n']})
    tot_av, tot_sold = sum(x['available'] for x in occ), sum(x['sold'] for x in occ)
    stays_by = q(c, 'SELECT status, source, COUNT(*) n FROM stays WHERE check_in BETWEEN ? AND ? GROUP BY status, source', a, b)
    appts_by = q(c, 'SELECT status, source, COUNT(*) n FROM appointments WHERE date BETWEEN ? AND ? GROUP BY status, source', a, b)
    # therapist utilisation: booked treatment minutes / shift minutes (without breaks and full-day closures)
    util = []
    for t in q(c, 'SELECT * FROM therapists ORDER BY name'):
        shift_min = 0
        for d in days:
            if any(x for x in store.closure_windows(c, 'therapist', t['id'], d) if x[0] == 0 and x[1] >= 1440):
                continue
            for sh in q(c, 'SELECT * FROM shifts WHERE therapist_id=? AND weekday=?', t['id'], store.weekday(d)):
                shift_min += sh['end_min'] - sh['start_min'] - ((sh['break_end'] - sh['break_start']) if sh['break_start'] is not None else 0)
        booked = q1(c, "SELECT COALESCE(SUM(end_min-start_min),0) m, COUNT(*) n FROM appointments WHERE (therapist_id=? OR therapist2_id=?) "
                       "AND date BETWEEN ? AND ? AND status IN ('booked','arrived','completed')", t['id'], t['id'], a, b)
        util.append({'therapist': t['name'], 'appointments': booked['n'], 'booked_min': booked['m'], 'shift_min': shift_min,
                     'pct': round(100 * booked['m'] / shift_min, 1) if shift_min else None})
    amen = []
    for f in q(c, "SELECT * FROM facilities WHERE kind='amenity' ORDER BY sort"):
        bk = q1(c, "SELECT COUNT(*) n, COALESCE(SUM(party),0) p FROM amenity_bookings WHERE facility_id=? AND date BETWEEN ? AND ? AND status<>'cancelled'", f['id'], a, b)
        cx = q1(c, "SELECT COUNT(*) n FROM amenity_bookings WHERE facility_id=? AND date BETWEEN ? AND ? AND status='cancelled'", f['id'], a, b)
        en = q1(c, 'SELECT COUNT(*) n, COALESCE(SUM(party),0) p FROM amenity_entries WHERE facility_id=? AND date BETWEEN ? AND ?', f['id'], a, b)
        amen.append({'facility': tname(content_of(f)), 'mode': f['mode'], 'bookings': bk['n'], 'booked_people': bk['p'], 'cancelled': cx['n'],
                     'entries': en['n'], 'entered_people': en['p']})
    return {'from': a, 'to': b, 'occupancy': occ,
            'occupancy_total': {'available': tot_av, 'sold': tot_sold, 'pct': round(100 * tot_sold / tot_av, 1) if tot_av else None},
            'stays_by': stays_by, 'appointments_by': appts_by, 'therapists': util, 'amenities': amen}


@route('GET', '/api/admin/audit', MANAGER)
def admin_audit(r):
    lim = store.i_req(r.arg('limit', 200), 'limit', 1, 1000)
    if r.arg('entity'):
        return q(r.conn, 'SELECT * FROM audit WHERE entity=? ORDER BY id DESC LIMIT ?', r.arg('entity'), lim)
    return q(r.conn, 'SELECT * FROM audit ORDER BY id DESC LIMIT ?', lim)
