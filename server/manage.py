"""Database setup and staff accounts.

    python server/manage.py init                      # create/upgrade the database and load the catalog from the website
    python server/manage.py create-user NAME --role manager --name "Full Name"   # asks for the password
    python server/manage.py --db data/demo.db seed-demo --demo-only   # LOCAL TESTING ONLY: placeholder rooms, therapists, hours, test accounts

`init` never invents hotel facts: prices stay empty, and rooms, therapists and opening hours must be
entered by a manager in the staff panel before the public site can take bookings.
"""
import argparse
import getpass
import json
import os
import secrets
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import store  # noqa: E402
import web  # noqa: E402
import catalog  # noqa: E402
from store import q1, ex  # noqa: E402

J = lambda o: json.dumps(o, ensure_ascii=False)  # noqa: E731


def init(conn):
    applied = store.migrate(conn)
    if q1(conn, 'SELECT 1 FROM room_types LIMIT 1'):
        return applied, False
    with store.tx(conn):
        for i, (code, maxg, content) in enumerate(catalog.ROOM_TYPES):
            ex(conn, 'INSERT INTO room_types(code, max_guests, sort, draft, published) VALUES(?,?,?,?,?)', code, maxg, i, J(content), J(content))
        for i, (code, cat, minutes, need, name, desc) in enumerate(catalog.TREATMENTS):
            c = {'name': name, 'price': None}
            if desc and any(desc.values()):
                c['desc'] = desc
            ex(conn, 'INSERT INTO treatments(code, category, duration_min, cleanup_min, therapists_needed, room_kind, sort, draft, published) '
                     'VALUES(?,?,?,?,?,?,?,?,?)', code, cat, minutes, 15, need, catalog.ROOM_KIND[cat], i, J(c), J(c))
        for i, (code, kind, mode, name) in enumerate(catalog.FACILITIES):
            c = {'name': name}
            ex(conn, 'INSERT INTO facilities(code, kind, mode, guests_only, included, sort, draft, published) VALUES(?,?,?,?,?,?,?,?)',
               code, kind, mode, 0 if kind != 'amenity' else 1, 1, i, J(c), J(c))
        ex(conn, 'INSERT INTO content(key, draft, published, updated_at, published_at) VALUES(?,?,?,?,?)',
           'policies', J(catalog.POLICIES), J(catalog.POLICIES), store.now_iso(), store.now_iso())
        store.log(conn, None, 'catalog.init')
    return applied, True


def create_user(conn, username, role, name, password):
    with store.tx(conn):
        if q1(conn, 'SELECT 1 FROM staff WHERE username=?', username.lower()):
            raise SystemExit(f'user {username} already exists')
        ex(conn, 'INSERT INTO staff(username, name, role, pw_hash, created_at) VALUES(?,?,?,?,?)',
           username.lower(), name, role, web.hash_pw(password), store.now_iso())


def hhmm(s):
    return store.parse_hm(s)


def seed_demo(conn, accounts=True):
    """Placeholder data so the system can be tried locally. Not for the live site."""
    init(conn)
    if q1(conn, 'SELECT 1 FROM rooms LIMIT 1'):
        raise SystemExit('demo data is already there (rooms exist)')
    with store.tx(conn):
        types = {r['code']: r['id'] for r in store.q(conn, 'SELECT id, code FROM room_types')}
        for t, nums in (('king', range(101, 107)), ('twin', range(201, 205)), ('suite', range(301, 303))):
            for n in nums:
                ex(conn, 'INSERT INTO rooms(number, room_type_id) VALUES(?,?)', str(n), types[t])
        hammam = ex(conn, "INSERT INTO treatment_rooms(name, kind) VALUES('Хаммам', 'hammam')").lastrowid
        ex(conn, "INSERT INTO treatment_rooms(name, kind) VALUES('Массажный кабинет 1', 'massage')")
        ex(conn, "INSERT INTO treatment_rooms(name, kind) VALUES('Массажный кабинет 2', 'massage')")
        stones = ex(conn, "INSERT INTO equipment(name, quantity) VALUES('Набор камней для стоунтерапии', 1)").lastrowid
        ex(conn, "UPDATE treatments SET equipment_id=? WHERE code='stone-90'", stones)
        ex(conn, "UPDATE treatments SET cleanup_min=20 WHERE room_kind='hammam'")
        tr = {r['code']: r for r in store.q(conn, 'SELECT id, code, category FROM treatments')}
        massages = [r['id'] for r in tr.values() if r['category'] == 'massage']
        hammam_tr = [r['id'] for r in tr.values() if r['category'] != 'massage']
        a = ex(conn, "INSERT INTO therapists(name) VALUES('Мастер А (демо)')").lastrowid
        b = ex(conn, "INSERT INTO therapists(name) VALUES('Мастер Б (демо)')").lastrowid
        c = ex(conn, "INSERT INTO therapists(name) VALUES('Мастер В (демо)')").lastrowid
        skills = {a: massages, b: [x for x in massages if x != tr['stone-90']['id']] + hammam_tr,
                  c: hammam_tr + [tr['classic-60']['id'], tr['aroma-60']['id']]}
        for t, ids in skills.items():
            for i in ids:
                ex(conn, 'INSERT INTO therapist_skills VALUES(?,?)', t, i)
        for d in range(7):
            if d < 6:
                ex(conn, 'INSERT INTO shifts(therapist_id, weekday, start_min, end_min, break_start, break_end) VALUES(?,?,?,?,?,?)', a, d, hhmm('09:00'), hhmm('18:00'), hhmm('13:00'), hhmm('14:00'))
            ex(conn, 'INSERT INTO shifts(therapist_id, weekday, start_min, end_min, break_start, break_end) VALUES(?,?,?,?,?,?)', b, d, hhmm('12:00'), hhmm('21:00'), hhmm('16:00'), hhmm('16:30'))
            if d > 0:
                ex(conn, 'INSERT INTO shifts(therapist_id, weekday, start_min, end_min, break_start, break_end) VALUES(?,?,?,?,?,?)', c, d, hhmm('10:00'), hhmm('22:00'), hhmm('15:00'), hhmm('16:00'))
        hours = {'spa': ('09:00', '22:00'), 'indoor-pool': ('07:00', '22:00'), 'outdoor-pool': ('08:00', '20:00'), 'gym': ('07:00', '23:00'),
                 'sauna': ('10:00', '22:00'), 'breakfast': ('07:00', '10:30'), 'lunch': ('12:00', '15:00'), 'dinner': ('18:00', '23:00')}
        for code, (o, cl) in hours.items():
            fid = q1(conn, 'SELECT id FROM facilities WHERE code=?', code)['id']
            for d in range(7):
                ex(conn, 'INSERT INTO facility_hours VALUES(?,?,?,?)', fid, d, hhmm(o), hhmm(cl))
        ex(conn, "UPDATE facilities SET mode='shared', capacity=6, session_min=60 WHERE code='indoor-pool'")
        ex(conn, "UPDATE facilities SET mode='exclusive', session_min=60 WHERE code='sauna'")
        ex(conn, "UPDATE facilities SET season_from='06-01', season_to='09-15' WHERE code='outdoor-pool'")
        spa = q1(conn, "SELECT * FROM facilities WHERE code='spa'")
        sc = json.loads(spa['draft'])
        sc['instructions'] = catalog.L('Демо-текст: приходите за 15 минут до начала. Скажите на ресепшене спа номер записи.',
                                       'Demo text: please arrive 15 minutes early and give your booking reference at the spa reception.',
                                       'Demo matn: boshlanishidan 15 daqiqa oldin keling va spa resepshnida yozuv raqamini ayting.')
        ex(conn, "UPDATE facilities SET draft=?, published=? WHERE code='spa'", J(sc), J(sc))
        _ = hammam
        store.log(conn, None, 'demo.seed')
    creds = []
    if accounts:
        for username, role, name in (('manager', 'manager', 'Управляющий (демо)'), ('reception', 'hotel', 'Ресепшн отеля (демо)'), ('spa', 'spa', 'Ресепшн спа (демо)')):
            pw = secrets.token_urlsafe(9)
            create_user(conn, username, role, name, pw)
            creds.append((username, role, pw))
    return creds


def main():
    ap = argparse.ArgumentParser(description='Ziyorat database tools')
    ap.add_argument('--db', help='database file (default data/ziyorat.db or $ZIYORAT_DB)')
    sub = ap.add_subparsers(dest='cmd', required=True)
    sub.add_parser('init', help='create/upgrade the database and load the catalog from the website')
    cu = sub.add_parser('create-user', help='create a staff account')
    cu.add_argument('username')
    cu.add_argument('--role', required=True, choices=web.ROLES)
    cu.add_argument('--name', required=True)
    sd = sub.add_parser('seed-demo', help='LOCAL TESTING ONLY: placeholder data and test accounts')
    sd.add_argument('--demo-only', action='store_true', help='confirm that this database is for testing, never the live site')
    a = ap.parse_args()
    if a.db:
        os.environ['ZIYORAT_DB'] = os.path.abspath(a.db)
    conn = store.connect()
    if a.cmd == 'init':
        applied, loaded = init(conn)
        print('migrations applied:', ', '.join(applied) or 'none (already up to date)')
        print('catalog loaded from the website' if loaded else 'catalog already present: nothing changed')
    elif a.cmd == 'create-user':
        init(conn)
        pw = getpass.getpass('Password (10+ characters): ')
        if pw != getpass.getpass('Repeat: '):
            raise SystemExit('passwords differ')
        create_user(conn, a.username, a.role, a.name, pw)
        print(f'created {a.username} ({a.role})')
    elif a.cmd == 'seed-demo':
        if not a.demo_only:
            raise SystemExit('Refusing: add --demo-only to confirm this database is for local testing, never the live site.')
        creds = seed_demo(conn)
        path = os.path.join(os.path.dirname(os.path.abspath(os.environ.get('ZIYORAT_DB') or store.DEFAULT_DB)), 'demo-credentials.txt')  # next to the database
        with open(path, 'w', encoding='utf-8') as f:
            f.write('Ziyorat DEMO accounts (local testing only; delete before going live)\nusername  role     password\n')
            for u, r, p in creds:
                f.write(f'{u:<9} {r:<8} {p}\n')
        print('demo data added; test accounts written to', path)


if __name__ == '__main__':
    main()
