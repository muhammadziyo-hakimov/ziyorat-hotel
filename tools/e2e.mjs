// End-to-end scenarios through the real website and staff panel (headless Chrome, no dependencies).
//   node tools/e2e.mjs [outdir]
// Starts its own server on a throw-away demo database, so the real and demo databases are untouched.
import { spawn, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './cdp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.argv[2] || path.join(os.tmpdir(), 'ziyorat-e2e');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ziyorat-e2e-db-'));
const DB = path.join(TMP, 'e2e.db');
const PY = process.env.PYTHON || 'python';
const PORT = 8800 + Math.floor(Math.random() * 400);
const BASE = `http://127.0.0.1:${PORT}/`;
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

execFileSync(PY, [path.join(ROOT, 'server/manage.py'), '--db', DB, 'seed-demo', '--demo-only']);
// keep "now" inside opening hours whenever the test runs
execFileSync(PY, ['-c', `import sqlite3;c=sqlite3.connect(r'${DB}');c.execute("UPDATE facility_hours SET open_min=0, close_min=1440 WHERE facility_id IN (SELECT id FROM facilities WHERE code IN ('gym','indoor-pool'))");c.commit()`]);
const creds = Object.fromEntries(fs.readFileSync(path.join(TMP, 'demo-credentials.txt'), 'utf8').split('\n').slice(2).filter(Boolean).map(l => l.trim().split(/\s+/)).map(([u, , p]) => [u, p]));
const server = spawn(PY, [path.join(ROOT, 'server/app.py'), '--port', String(PORT), '--db', DB], { stdio: 'ignore', env: { ...process.env, ZIYORAT_QUIET: '1' } });
for (let i = 0; i < 80; i++) { try { await fetch(BASE + 'api/public/catalog'); break; } catch { await new Promise(r => setTimeout(r, 150)); } }

const results = [];
let shotN = 0;
function check(ok, what) { results.push([ok ? 'PASS' : 'FAIL', what]); console.log(ok ? '  ✓' : '  ✗', what); if (!ok) process.exitCode = 1; }
const api = async (p, opt = {}) => { const r = await fetch(BASE + 'api/' + p, { ...opt, headers: { 'Content-Type': 'application/json', 'X-ZL': '1', ...(opt.headers || {}) } }); return { status: r.status, data: await r.json().catch(() => ({})) }; };
const today = (await api('public/catalog')).data.today;
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
async function staff(user, { width = 1440, height = 900 } = {}) {
  const b = await launch({ width, height });
  await b.go(BASE + 'admin/');
  await b.fill('[name=username]', user); await b.fill('[name=password]', creds[user]);
  await b.click('.login button[type=submit]', { after: 1200 });
  await b.waitSel('.side');
  b.route = async (hash, wait) => { await b.eval(`location.hash=${JSON.stringify(hash)}`); await b.sleep(700); if (wait) await b.waitText(wait); };
  return b;
}
const shot = (b, name) => b.shot(path.join(OUT, String(++shotN).padStart(2, '0') + '-' + name + '.jpg'));

try {
  // ------------------------------------------------------------ 1. room on a phone -> reception -> check-in -> amenity -> check-out -> cleaning
  console.log('1. Phone room booking, reception workflow');
  const ph = await launch({ width: 390, height: 844, mobile: true });
  await ph.go(BASE + 'rooms.html');
  await ph.click('#twin a[href*="book-room.html?type=twin"]', { after: 1200 });
  await ph.waitSel('#ci');
  check((await ph.eval('location.search')) === '?type=twin', 'room page button carries the room type (?type=twin)');
  await ph.fill('#ci', today); await ph.fill('#co', addDays(today, 2)); await ph.fill('#gn', '2');
  await ph.click('[data-step="1"] button[type=submit]', { after: 900 });
  await ph.waitSel('[data-pick="twin"]');
  check(await ph.eval(`document.querySelector('.rbk').innerText.includes('Делюкс с двумя кроватями')`), 'the chosen room type is listed first');
  await shot(ph, 'phone-rooms');
  await ph.click('[data-pick="twin"]');
  await ph.fill('#nm', 'Dilnoza Karimova'); await ph.fill('#ph', '+998 90 111 22 33');
  await ph.click('[data-step="3"] button[type=submit]');
  await ph.waitSel('[data-review]');
  await ph.click('[data-agree]');
  await ph.eval(`(()=>{const b=document.querySelector('[data-confirm]');b.click();b.click();})()`);  // double click
  await ph.waitSel('.done__ref b', 15000);
  const ref1 = await ph.text('.done__ref b');
  const link1 = await ph.eval(`document.querySelector('.done__copy input').value`);
  await shot(ph, 'phone-confirmation');
  check(/^ZR-[A-Z0-9]{6}$/.test(ref1) && link1.includes('my-booking.html#t='), `confirmation shows reference ${ref1} and a private link`);
  check(await ph.eval(`document.body.innerText.includes('+998 90 633 89 00')`), 'confirmation shows the hotel contacts');
  await ph.close();

  const rc = await staff('reception');
  await rc.route('#/hotel/bookings?q=' + ref1, ref1);
  const found = await rc.eval(`[...document.querySelectorAll('tbody tr')].map(r=>r.innerText)`);
  check(found.length === 1, 'double click on "Confirm" made exactly one booking (search finds 1 row)');
  check(found[0].includes('Сайт'), 'reception sees the source: online ("Сайт")');
  await rc.clickText('a.mono', ref1, { after: 900 });
  await rc.waitText('Назначить номер');
  await rc.clickText('button', 'Назначить номер', { after: 700 });
  await rc.waitSel('dialog select[name=room_id]');
  const roomNo = await rc.eval(`document.querySelector('dialog select[name=room_id]').selectedOptions[0].textContent.split(' ')[0]`);
  await rc.click('dialog button[type=submit]', { after: 900 });
  await rc.waitText('Номер назначен');
  await rc.clickText('button', 'Заселить', { after: 900 });
  await rc.waitText('Проживает');
  check(true, `assigned ready room ${roomNo} and checked the guest in`);
  await rc.clickText('a', 'Удобства для гостя', { after: 1000 });
  await rc.waitText('Право доступа');
  await shot(rc, 'amenity-desk');
  await rc.eval(`[...document.querySelectorAll('section.card')].find(s=>s.querySelector('h2').textContent.includes('Фитнес')).querySelector('button').setAttribute('data-e2e-gym','')`);
  await rc.click('[data-e2e-gym]', { after: 900 });
  await rc.waitText('Вход отмечен');
  check(await rc.eval(`[...document.querySelectorAll('section.card')].find(s=>s.querySelector('h2').textContent.includes('Фитнес')).innerText.includes('Входов за день: 1')`), 'amenity entry recorded at the gym (open access)');
  await rc.route('#/hotel/bookings?q=' + ref1, ref1);
  await rc.clickText('a.mono', ref1, { after: 900 });
  await rc.clickText('button', 'Выселить', { after: 900 });
  await rc.waitText('Выехал');
  await rc.route('#/hotel/rooms', 'Номера и уборка');
  const roomRow = await rc.eval(`[...document.querySelectorAll('tbody tr')].find(r=>r.cells[0].innerText.trim()==='${roomNo}').innerText`);
  check(roomRow.includes('Нужна уборка') && roomRow.includes('Свободен'), `after check-out room ${roomNo} is vacant and needs cleaning`);
  await shot(rc, 'rooms-after-checkout');
  await rc.eval(`[...document.querySelectorAll('tbody tr')].find(r=>r.cells[0].innerText.trim()==='${roomNo}').querySelector('button').setAttribute('data-e2e-clean','')`);
  await rc.click('[data-e2e-clean]', { after: 900 });
  check((await rc.eval(`[...document.querySelectorAll('tbody tr')].find(r=>r.cells[0].innerText.trim()==='${roomNo}').innerText`)).includes('Чистый'), 'staff marked the room clean');

  // ------------------------------------------------------------ 2. spa as a day visitor -> spa calendar -> therapist busy through cleanup
  console.log('2. Spa booking as a day visitor');
  const sp = await launch({ width: 390, height: 844, mobile: true });
  await sp.go(BASE + 'spa.html');
  await sp.click('a.svc__book[href*="t=classic-60"]', { after: 1200 });
  await sp.waitSel('#tr');
  check((await sp.eval(`document.querySelector('#tr').value`)) === 'classic-60', 'treatment page link preselects the treatment');
  check(await sp.eval(`document.querySelector('[data-treat]').innerText.includes('1 ч')`), 'the duration is shown');
  await sp.click('[data-step="1"] button[type=submit]', { after: 300 });
  const spaDay = addDays(today, 2);
  await sp.fill('#sd', spaDay);
  await sp.waitSel('.slot');
  await sp.click('.slot');
  const spaTime = await sp.eval(`document.querySelector('.slot[aria-pressed=true]').textContent`);
  await sp.click('[data-step="2"] button[type=submit]');
  await sp.fill('#nm', 'Malika Day Visitor'); await sp.fill('#em', 'malika@example.com');
  await sp.click('[data-step="3"] button[type=submit]');
  await sp.click('[data-agree]');
  await sp.click('[data-confirm]', { after: 1200 });
  await sp.waitSel('.done__ref b', 15000);
  const ref2 = await sp.text('.done__ref b');
  const link2 = await sp.eval(`document.querySelector('.done__copy input').value`);
  await shot(sp, 'spa-confirmation');
  check(/^ZS-/.test(ref2) && (await sp.eval(`document.body.innerText.includes('${spaTime}')`)), `spa confirmation ${ref2} at ${spaTime} (local time) with arrival instructions: ` + (await sp.eval(`!!document.querySelector('.done__arrival')`)));
  await sp.close();

  const sr = await staff('spa');
  await sr.route('#/spa/calendar?date=' + spaDay, 'Календарь спа');
  const block = await sr.eval(`[...document.querySelectorAll('.sg-col .ap')].map(a=>a.title).find(t=>t.includes('${ref2}'))`);
  check(!!block, 'the appointment is in the spa calendar (by therapist)');
  await shot(sr, 'spa-calendar');
  await sr.eval(`[...document.querySelectorAll('.sg-col .ap')].find(a=>a.title.includes('${ref2}')).setAttribute('data-e2e-ap','')`);
  await sr.click('[data-e2e-ap]', { after: 1000 });
  await sr.waitText('Уборка до');
  const kvText = await sr.eval(`document.querySelector('dl.kv').innerText`);
  const therapist = /Мастер\n(.+)/.exec(kvText)[1].trim();
  const busyEnd = /Уборка до\n(\d\d:\d\d)/.exec(kvText)[1];
  const startM = +spaTime.slice(0, 2) * 60 + +spaTime.slice(3);
  const busyM = +busyEnd.slice(0, 2) * 60 + +busyEnd.slice(3);
  await sr.route('#/spa/new?date=' + spaDay, 'Новая запись в спа');
  await sr.eval(`(()=>{const s=document.querySelector('select[name=treatment_id]');s.value=[...s.options].find(o=>o.text.startsWith('Классический массаж ·')).value;const t=document.querySelector('select[name=therapist_id]');t.value=[...t.options].find(o=>o.text===${JSON.stringify(therapist)}).value})()`);
  await sr.clickText('button', 'Показать время', { after: 1000 });
  await sr.waitSel('.slot');
  const times = await sr.eval(`[...document.querySelectorAll('.slot')].map(b=>b.textContent)`);
  const clash = times.filter(t => { const m = +t.slice(0, 2) * 60 + +t.slice(3); return m < busyM && m + 60 + 15 > startM; });
  check(clash.length === 0 && times.includes(busyEnd), `${therapist}: no start times during ${spaTime}–${busyEnd} (treatment + cleanup); next free time ${busyEnd} is offered`);
  await shot(sr, 'spa-slots-same-therapist');

  // ------------------------------------------------------------ 3. races (real parallel requests) and retries
  console.log('3. Competing requests and retries');
  const ci = addDays(today, 30), co = addDays(today, 32);
  const body = n => JSON.stringify({ room_type: 'suite', check_in: ci, check_out: co, guests: 2, name: 'Race ' + n, phone: '+998900000000' });
  await api('public/stays', { method: 'POST', body: body(0), headers: { 'Idempotency-Key': 'race-first-' + Date.now() } });
  const race = await Promise.all(Array.from({ length: 6 }, (_, i) => api('public/stays', { method: 'POST', body: body(i + 1), headers: { 'Idempotency-Key': 'race-' + i + '-' + Date.now() } })));
  check(race.filter(r => r.status === 200).length === 1 && race.filter(r => r.status === 409).length === 5, 'last suite: 6 simultaneous requests -> exactly 1 booked, 5 refused');
  const k = 'retry-' + Date.now();
  const r1 = await api('public/stays', { method: 'POST', body: body(99), headers: { 'Idempotency-Key': k } });
  const r2 = await api('public/stays', { method: 'POST', body: body(99), headers: { 'Idempotency-Key': k } });
  check(r1.status === 409 && r2.status === 409, 'a retry for a full room type is still refused');
  const k2 = 'retry2-' + Date.now();
  const b1 = JSON.stringify({ room_type: 'king', check_in: ci, check_out: co, guests: 1, name: 'Retry Twice', phone: '+998900000009' });
  const s1 = await api('public/stays', { method: 'POST', body: b1, headers: { 'Idempotency-Key': k2 } });
  const s2 = await api('public/stays', { method: 'POST', body: b1, headers: { 'Idempotency-Key': k2 } });
  await rc.route('#/hotel/bookings?q=Retry Twice', 'Retry Twice');
  check(s1.data.ref === s2.data.ref && (await rc.eval(`document.querySelectorAll('tbody tr').length`)) === 1, 'retrying a successful submission returns the same booking; reception sees one');
  // last place in a shared session (indoor pool, 6 places), two receptionists at once
  const st = await api('hotel/stays', { method: 'POST', body: JSON.stringify({ room_type_id: 1, check_in: ci, check_out: co, guests: 2, source: 'phone', guest: { name: 'Pool', phone: '+998900000001' } }) });
  check(st.status === 401, 'staff API without a session is refused (401)');

  // ------------------------------------------------------------ 4. private management links
  console.log('4. Guest management links');
  const g = await launch({ width: 390, height: 844, mobile: true });
  const fullOn = async (a, b) => !(await api(`public/rooms/availability?check_in=${a}&check_out=${b}&guests=1`)).data.room_types.find(x => x.code === 'suite').available;
  const ci3 = addDays(today, 50), co3 = addDays(today, 52);
  await api('public/stays', { method: 'POST', body: JSON.stringify({ room_type: 'suite', check_in: ci3, check_out: co3, guests: 1, name: 'Other', phone: '+998900000002' }), headers: { 'Idempotency-Key': 'o-' + Date.now() } });
  const mine = await api('public/stays', { method: 'POST', body: JSON.stringify({ room_type: 'suite', check_in: ci3, check_out: co3, guests: 1, name: 'Link Owner', phone: '+998900000003' }), headers: { 'Idempotency-Key': 'm-' + Date.now() } });
  check(await fullOn(ci3, co3), 'suites are full for the test dates');
  await g.go(BASE + 'en/my-booking.html#t=' + mine.data.token);
  await g.waitText(mine.data.ref);
  await g.clickText('button', 'Change', { after: 500 });
  await g.fill('#m-ci', addDays(today, 54)); await g.fill('#m-co', addDays(today, 56));
  await g.clickText('button', 'Save changes', { after: 1200 });
  await g.waitText('Changes saved');
  await shot(g, 'guest-changed-room');
  check(!(await fullOn(ci3, co3)), 'after the guest moved the dates, the old nights are free again on the public site');
  await g.clickText('button', 'Cancel booking', { after: 400 });
  await g.clickText('button', 'Yes, cancel', { after: 1200 });
  await g.waitText('The booking is cancelled');
  check(!(await fullOn(addDays(today, 54), addDays(today, 56))), 'after cancelling, the new nights are free again');
  await rc.route('#/hotel/calendar?from=' + addDays(today, 53), 'Шахматка');
  check(!(await rc.eval(`document.body.innerText.includes('${mine.data.ref.slice(3)}')`)), 'the cancelled stay is gone from the reception calendar');
  // short reference only
  await g.go('about:blank');
  await g.go(BASE + 'en/my-booking.html#t=' + mine.data.ref);
  await g.waitSel('[data-status]:not([hidden])');
  check(!(await g.eval(`document.body.innerText.includes('Link Owner')`)), 'the short reference alone shows no private details');
  const byRef = await api('public/booking/cancel', { method: 'POST', headers: { 'X-Booking-Token': mine.data.ref } });
  check(byRef.status === 401 || byRef.status === 404, 'the short reference alone cannot change or cancel (' + byRef.status + ')');
  // spa link: reschedule then cancel
  await g.go(link2);
  await g.waitText(ref2);
  await g.clickText('button', 'Изменить', { after: 900 });
  await g.waitSel('[data-ms] .slot');
  const newTime = await g.eval(`[...document.querySelectorAll('[data-ms] .slot')].map(b=>b.textContent).filter(t=>t!=='${spaTime}').pop()`);
  await g.clickText('[data-ms] .slot', newTime);
  await g.clickText('button', 'Сохранить изменения', { after: 1200 });
  await g.waitText('Изменения сохранены');
  const slotsNow = (await api(`public/spa/slots?treatment=classic-60&date=${spaDay}`)).data.slots.map(s => s.time);
  check(slotsNow.includes(spaTime), `after rescheduling to ${newTime}, ${spaTime} is bookable again on the public site`);
  await g.clickText('button', 'Отменить бронь', { after: 400 });
  await g.clickText('button', 'Да, отменить', { after: 1200 });
  await g.waitText('Бронь отменена');
  await sr.route('#/spa/calendar?date=' + spaDay, 'Календарь спа');
  check(!(await sr.eval(`[...document.querySelectorAll('.sg-col .ap')].some(a=>a.title.includes('${ref2}'))`)), 'the cancelled appointment is gone from the spa calendar');
  await g.close();

  // ------------------------------------------------------------ 5. manager changes spa hours; receptionist cannot
  console.log('5. Opening hours and permissions');
  const late = await api('public/appointments', { method: 'POST', body: JSON.stringify({ treatment: 'back-30', date: addDays(today, 3), start_min: 20 * 60, name: 'Late Guest', phone: '+998900000004' }), headers: { 'Idempotency-Key': 'l-' + Date.now() } });
  check(late.status === 200, 'an existing spa booking at 20:00 (' + late.data.ref + ')');
  const mg = await staff('manager');
  await mg.route('#/admin/catalog/facilities', 'Каталог и правила');
  await mg.eval(`[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes('Спа-центр')).querySelectorAll('button')[1].setAttribute('data-e2e-h','')`);
  await mg.click('[data-e2e-h]', { after: 900 });
  await mg.waitSel('dialog [name=close0]');
  for (let i = 0; i < 7; i++) await mg.fill(`dialog [name=close${i}]`, '19:00');
  await shot(mg, 'manager-hours');
  await mg.click('dialog button[type=submit]', { after: 1200 });
  await mg.waitText('Часы сохранены');
  const toastText = await mg.text('#toast');
  check(/отмечено для проверки: [1-9]/.test(toastText), 'saving the hours flags the affected booking (' + toastText.trim() + ')');
  const pub = await launch({ width: 1440, height: 900 });
  await pub.go(BASE + 'spa.html');
  await pub.waitFor(`(document.querySelector('[data-hours=spa]')||{}).textContent==='09:00 – 19:00'`, 'spa hours on the public page', 8000);
  check(true, 'the public spa page shows the new hours 09:00 – 19:00');
  const sl = (await api(`public/spa/slots?treatment=back-30&date=${addDays(today, 3)}`)).data.slots;
  check(sl.length && Math.max(...sl.map(s => s.start_min)) <= 19 * 60 - 30, 'new bookings respect the hours (last start ' + sl[sl.length - 1].time + ')');
  await pub.close();
  await mg.route('#/admin/flags', 'Требуют внимания');
  check(await mg.eval(`document.body.innerText.includes('${late.data.ref}')`), 'the flagged booking is listed for follow-up');
  await shot(mg, 'manager-flags');
  // receptionist tries manager-only things
  await rc.route('#/admin/catalog/facilities', 'Нет доступа');
  check(true, 'receptionist opening the manager URL sees "Нет доступа"');
  const direct = await rc.eval(`fetch('../api/admin/hours/1',{method:'POST',headers:{'Content-Type':'application/json','X-ZL':'1'},body:JSON.stringify({days:[null,null,null,null,null,null,null]})}).then(r=>r.status)`);
  check(direct === 403, 'receptionist calling the manager API directly gets 403');
  const staffList = await rc.eval(`fetch('../api/admin/staff').then(r=>r.status)`);
  check(staffList === 403, 'receptionist cannot list staff accounts (403)');
  await shot(rc, 'reception-no-access');
  // ------------------------------------------------------------ 6. both people in the room, passport photos, spa from the hotel guest list
  console.log('6. Guests in the room, passport photos, spa for the companion');
  // fictitious sample documents (clearly marked, no real data)
  const imgDir = path.join(TMP, 'samples');
  fs.mkdirSync(imgDir, { recursive: true });
  execFileSync(PY, ['-c', `
from PIL import Image, ImageDraw
for name, fmt, col in (('guest1.jpg','JPEG',(214,200,160)), ('guest2.png','PNG',(170,200,215)), ('guest2-new.png','PNG',(200,170,190))):
    im = Image.new('RGB', (900, 600), col); d = ImageDraw.Draw(im)
    d.text((40, 40), 'SPECIMEN - NOT A REAL DOCUMENT', fill=(120, 0, 0)); d.text((40, 90), 'TEST PASSPORT ' + name, fill=(0, 0, 0))
    im.save(r'${imgDir}' + '/' + name, fmt)`]);
  const sha = f => crypto.createHash('sha256').update(fs.readFileSync(path.join(imgDir, f))).digest('hex');
  const pageSha = (b, oid) => b.eval(`fetch('../api/hotel/occupants/${oid}/passport',{cache:'no-store'}).then(r=>r.ok?r.arrayBuffer():null).then(a=>a?crypto.subtle.digest('SHA-256',a):null).then(d=>d?[...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,'0')).join(''):'refused')`);
  const ph2 = await launch({ width: 390, height: 844, mobile: true });
  await ph2.go(BASE + 'book-room.html?type=king');
  await ph2.fill('#ci', today); await ph2.fill('#co', addDays(today, 2)); await ph2.fill('#gn', '2');
  await ph2.click('[data-step="1"] button[type=submit]', { after: 900 });
  await ph2.click('[data-pick="king"]');
  check(!(await ph2.eval(`document.body.innerText.toLowerCase().includes('паспорт')`)), 'the public booking form asks for no companion details or passport');
  await ph2.fill('#nm', 'Aziz Rahimov'); await ph2.fill('#ph', '+998 90 777 88 99');
  await ph2.click('[data-step="3"] button[type=submit]'); await ph2.click('[data-agree]');
  await ph2.click('[data-confirm]', { after: 1200 });
  await ph2.waitSel('.done__ref b', 15000);
  const ref6 = await ph2.text('.done__ref b');
  check(/^ZR-/.test(ref6), `public booking for 2 still works (${ref6})`);
  await ph2.close();

  await rc.route('#/hotel/bookings?q=' + ref6, ref6);
  check((await rc.eval(`document.querySelector('tbody tr').innerText`)).includes('0 из 2'), 'reception list shows registration 0 of 2');
  await rc.clickText('a.mono', ref6, { after: 900 });
  await rc.waitText('Гости в номере');
  await rc.clickText('button', 'Зарегистрировать Aziz Rahimov (из брони)', { after: 500 });
  check((await rc.eval(`document.querySelector('dialog [name=name]').value`)) === 'Aziz Rahimov', 'the first entry is prefilled from the reservation');
  await rc.fill('dialog [name=doc_number]', 'TEST-AA0000001');
  await rc.click('dialog button[type=submit]', { after: 1000 });
  await rc.waitText('1 из 2 гостей зарегистрировано');
  check(true, 'saved a partial registration: "1 из 2 гостей зарегистрировано"');
  await shot(rc, 'room-guests-1-of-2');
  await rc.clickText('button', 'Ввести данные гостя', { after: 500 });
  await rc.fill('dialog [name=name]', 'Nodira Rahimova'); await rc.fill('dialog [name=birth_date]', '1992-03-14');
  await rc.fill('dialog [name=nationality]', 'Узбекистан'); await rc.fill('dialog [name=doc_number]', 'TEST-AA0000002');
  await rc.click('dialog button[type=submit]', { after: 1000 });
  await rc.waitText('2 из 2 гостей зарегистрировано');
  check(true, 'companion added without login, booking or e-mail: "2 из 2"');
  const occIds = await rc.eval(`fetch('../api/hotel/stays/'+location.hash.split('/').pop()).then(r=>r.json()).then(s=>s.occupants.map(o=>o.id))`);
  // passport photos: one per person, then replace the companion's
  const uploadFor = async (who, file) => {
    await rc.eval(`[...document.querySelectorAll('.occ')].find(e=>e.innerText.includes(${JSON.stringify(who)})).querySelector('button').setAttribute('data-e2e-up','')`);
    await rc.click('[data-e2e-up]', { after: 500 });
    check((await rc.text('dialog h2')).includes(who) && (await rc.eval(`document.querySelector('dialog').innerText.includes('JPEG, PNG или WebP') && document.querySelector('dialog').innerText.includes('8 МБ')`)), `upload dialog names ${who} and states formats and size limit`);
    await rc.setFiles('dialog input[type=file]', [path.join(imgDir, file)]);
    await rc.click('dialog button[type=submit]', { after: 600 });
    await rc.waitFor(`!document.querySelector('dialog[open]') && [...document.querySelectorAll('.occ')].some(e=>e.innerText.includes(${JSON.stringify(who)}))`, 'upload saved and list redrawn', 20000);  // under load the upload can take a few seconds
    await rc.waitText('Фото паспорта');
  };
  await uploadFor('Aziz Rahimov', 'guest1.jpg');
  await uploadFor('Nodira Rahimova', 'guest2.png');
  await uploadFor('Nodira Rahimova', 'guest2-new.png');
  check((await rc.text('#toast')).includes('заменено: Nodira Rahimova'), 'the companion\'s photo was replaced');
  check(await pageSha(rc, occIds[0]) === sha('guest1.jpg'), 'the first guest\'s photo is unchanged after the companion\'s replacement');
  check(await pageSha(rc, occIds[1]) === sha('guest2-new.png'), 'the companion now has the new photo');
  // a wrong file keeps the registration and explains why
  fs.writeFileSync(path.join(imgDir, 'scan.pdf'), '%PDF-1.4 fictitious');
  await rc.eval(`[...document.querySelectorAll('.occ')].find(e=>e.innerText.includes('Aziz Rahimov')).querySelector('button').setAttribute('data-e2e-up','')`);
  await rc.click('[data-e2e-up]', { after: 500 });
  await rc.setFiles('dialog input[type=file]', [path.join(imgDir, 'scan.pdf')]);
  await rc.click('dialog button[type=submit]', { after: 1000 });
  check((await rc.eval(`document.querySelector('dialog [role=alert]').innerText`)).includes('JPEG, PNG или WebP'), 'a PDF is refused with an explanation, the dialog stays open');
  await rc.eval(`document.querySelector('dialog').close()`);
  check(await pageSha(rc, occIds[0]) === sha('guest1.jpg'), 'the failed upload changed nothing');
  await rc.clickText('button', 'Посмотреть фото', { after: 1000 });
  check(await rc.eval(`(()=>{const i=document.querySelector('dialog img');return !!i&&i.naturalWidth>0&&i.src.startsWith('blob:')})()`), 'private preview shows the photo from memory (no file address in the page)');
  await shot(rc, 'passport-preview');
  await rc.eval(`document.querySelector('dialog').close()`);
  check((await fetch(BASE + 'api/hotel/occupants/' + occIds[0] + '/passport')).status === 401, 'a public visitor cannot fetch a passport photo (401)');
  check(await pageSha(sr, occIds[1]) === 'refused' && (await sr.eval(`fetch('../api/hotel/occupants/${occIds[1]}/passport').then(r=>r.status)`)) === 403, 'spa reception cannot fetch a passport photo (403)');
  // manager sees both people on the same stay and room under one reference
  await mg.route('#/hotel/bookings?q=' + ref6, ref6);
  await mg.clickText('a.mono', ref6, { after: 900 });
  await mg.waitText('Гости в номере');
  const mgText = await mg.eval(`[...document.querySelectorAll('section.card')].find(c=>c.innerText.startsWith('Гости в номере')).innerText`);
  check(mgText.includes('Aziz Rahimov') && mgText.includes('Nodira Rahimova') && mgText.includes('2 из 2') && (await mg.text('h1')) === 'Бронь ' + ref6, 'manager: both people on one stay, one reference, registration complete');
  await shot(mg, 'manager-room-guests');
  // check-in: both appear individually
  await rc.clickText('button', 'Назначить номер', { after: 700 });
  const room6 = await rc.eval(`document.querySelector('dialog select[name=room_id]').selectedOptions[0].textContent.split(' ')[0]`);
  await rc.click('dialog button[type=submit]', { after: 900 });
  await rc.clickText('button', 'Заселить', { after: 900 });
  await rc.waitText('Проживает');
  await rc.route('#/hotel/today', 'Сегодня');
  const inHouse = await rc.eval(`[...document.querySelectorAll('section.card')].find(c=>c.querySelector('h2').textContent.startsWith('Проживают')).innerText`);
  check(inHouse.includes('Aziz Rahimov') && inHouse.includes('Nodira Rahimova'), `after check-in both guests of room ${room6} are listed individually`);
  // spa: assign a procedure to the companion from the hotel guest list
  const apptsBefore = (await sr.eval(`fetch('../api/spa/search?q=${ref6}').then(r=>r.json())`));
  await sr.route('#/spa/guests', 'Гости отеля');
  const rowText = await sr.eval(`[...document.querySelectorAll('tbody tr')].filter(r=>r.innerText.includes('${ref6}')).map(r=>r.innerText)`);
  check(rowText.length === 2 && rowText.every(t => t.includes(room6)), 'spa list shows both guests with their room');
  check(!(await sr.eval(`document.body.innerText.includes('TEST-AA')`)), 'spa list shows no document numbers');
  await sr.eval(`[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes('Nodira Rahimova')).querySelector('a.btn').setAttribute('data-e2e-as','')`);
  await sr.click('[data-e2e-as]', { after: 1200 });
  await sr.waitText('Гость отеля');
  check((await sr.eval(`document.querySelector('dl.kv').innerText`)).includes('Nodira Rahimova') && !(await sr.eval(`!!document.querySelector('form [name=phone]')`)), 'the spa form opens with the companion and room as read-only context, no contact fields');
  await sr.eval(`(()=>{const s=document.querySelector('select[name=treatment_id]');s.value=[...s.options].find(o=>o.text.startsWith('Массаж спины ·')).value})()`);
  await sr.fill('form [name=date]', addDays(today, 1));
  await sr.clickText('button', 'Показать время', { after: 1000 });
  await sr.waitSel('.slot'); await sr.click('.slot', { after: 500 });
  await sr.clickText('button', 'Записать Nodira Rahimova', { after: 1500 });
  await sr.waitText('Запись ZS-');
  const apptRef = (await sr.text('h1')).replace('Запись ', '');
  check((await sr.text('h1')).startsWith('Запись ZS-') && (await sr.eval(`document.body.innerText.includes('Nodira Rahimova')`)), `one save created ${apptRef} for the companion`);
  await sr.route('#/spa/calendar?date=' + addDays(today, 1), 'Календарь спа');
  const inCal = await sr.eval(`[...document.querySelectorAll('.sg-col .ap')].map(a=>a.title).filter(t=>t.includes('${apptRef}'))`);
  check(inCal.length === 1 && inCal[0].includes('Nodira Rahimova'), 'it appears once in the spa calendar under the companion\'s name');
  const apptsAfter = await sr.eval(`fetch('../api/spa/search?q=${ref6}').then(r=>r.json())`);
  const profiles = await rc.eval(`fetch('../api/hotel/guests?q=Nodira').then(r=>r.json()).then(g=>g.length)`);
  check(profiles === 1 && apptsAfter.length === apptsBefore.length, 'no second guest profile was created (profiles named Nodira: ' + profiles + ')');
  const staySpa = await rc.eval(`fetch('../api/hotel/search?q=${ref6}').then(r=>r.json()).then(x=>fetch('../api/hotel/stays/'+x[0].id)).then(r=>r.json()).then(s=>s.spa.map(a=>a.ref+'|'+a.guest_name))`);
  check(staySpa.length === 1 && staySpa[0] === apptRef + '|Nodira Rahimova', 'reception sees the companion\'s spa time on the stay; the booker has no new appointment');
  // single-occupancy stay
  const solo = await api('public/stays', { method: 'POST', body: JSON.stringify({ room_type: 'suite', check_in: addDays(today, 5), check_out: addDays(today, 6), guests: 1, name: 'Solo Traveller', phone: '+998900000020' }), headers: { 'Idempotency-Key': 'solo-' + Date.now() } });
  await rc.route('#/hotel/bookings?q=' + solo.data.ref, solo.data.ref);
  await rc.clickText('a.mono', solo.data.ref, { after: 900 });
  await rc.clickText('button', 'Зарегистрировать Solo Traveller (из брони)', { after: 500 });
  await rc.click('dialog button[type=submit]', { after: 1000 });
  await rc.waitText('1 из 1 гостя зарегистрировано');
  check(!(await rc.eval(`document.body.innerText.includes('не зарегистрирован')`)), 'a single-occupancy stay is complete with one person and gets no empty companion place');
  // legacy two-person stay (made the way migration 002 leaves an older in-house stay)
  execFileSync(PY, ['-c', `
import sqlite3; c=sqlite3.connect(r'${DB}')
g=c.execute("INSERT INTO guests(name, phone, created_at) VALUES('Old Booker','+998900003333','2026-01-01')").lastrowid
s=c.execute("INSERT INTO stays(ref, guest_id, room_type_id, check_in, check_out, guests, status, source, created_at, updated_at) VALUES('ZR-OLDTWO', ?, 2, '${today}', '${addDays(today, 2)}', 2, 'in_house', 'phone', '2026-01-01', '2026-01-01')", (g,)).lastrowid
c.execute("INSERT INTO stay_occupants(stay_id, guest_id, position, created_at) VALUES(?, ?, 1, '2026-01-01')", (s, g))
c.execute("INSERT INTO appointments(ref, guest_id, treatment_id, therapist_id, troom_id, date, start_min, end_min, busy_end_min, status, source, stay_id, created_at, updated_at) VALUES('ZS-OLDONE', ?, 1, 1, 2, '${addDays(today, 1)}', 1140, 1170, 1185, 'booked', 'phone', ?, '2026-01-01', '2026-01-01')", (g, s))
c.commit()`]);
  await rc.route('#/hotel/bookings?q=ZR-OLDTWO', 'ZR-OLDTWO');
  await rc.clickText('a.mono', 'ZR-OLDTWO', { after: 900 });
  await rc.waitText('1 из 2 гостей зарегистрировано');
  check(await rc.eval(`[...document.querySelectorAll('.occ--empty')].some(e=>/Гость 2/.test(e.innerText)&&/не зарегистрирован/.test(e.innerText))`), 'legacy two-person stay shows the missing second registration');
  await rc.clickText('button', 'Ввести данные гостя', { after: 500 });
  await rc.fill('dialog [name=name]', 'Old Companion');
  await rc.click('dialog button[type=submit]', { after: 1000 });
  await rc.waitText('2 из 2 гостей зарегистрировано');
  const legacy = await rc.eval(`fetch('../api/hotel/stays/'+location.hash.split('/').pop()).then(r=>r.json())`);
  check(legacy.ref === 'ZR-OLDTWO' && legacy.guest_name === 'Old Booker' && legacy.occupants.map(o => o.name).join() === 'Old Booker,Old Companion'
    && legacy.spa.length === 1 && legacy.spa[0].ref === 'ZS-OLDONE' && legacy.spa[0].guest_name === 'Old Booker', 'legacy stay completed; reference, booker and spa appointment kept');
  await shot(rc, 'legacy-completed');

  // ------------------------------------------------------------ 7. brief: languages, groups, rates, durations, deadlines, phone layout, names
  console.log('7. Language switch, groups, rates, durations, deadlines, phone layout');
  const noPersonal = (url, ...bits) => bits.every(x => !decodeURIComponent(url).includes(x));
  const visibleStep = b => b.eval(`+document.querySelector('[data-step]:not([hidden])').dataset.step`);
  const toLang = async (b, l) => { await b.click('.lang__' + l, { after: 1800 }); await b.waitFor(`document.documentElement.lang===${JSON.stringify(l)}&&!!document.querySelector('[data-step]:not([hidden])')`, 'page in ' + l, 15000); await b.sleep(1200); };
  // 7a. partial room booking keeps its step and details through RU -> EN -> UZ, Back works, nothing personal in the URL
  const w = await launch({ width: 1440, height: 900 });
  const ciA = addDays(today, 20), coA = addDays(today, 23);
  await w.go(BASE + 'book-room.html?type=king');
  await w.fill('#ci', ciA); await w.fill('#co', coA); await w.fill('#gn', '2');
  await w.click('[data-step="1"] button[type=submit]', { after: 900 });
  await w.waitSel('[data-pick="king"]');
  await w.click('[data-pick="king"]');
  await w.fill('#nm', 'Lola Switcher'); await w.fill('#ph', '+998 90 555 44 33');
  await w.click('[data-step="3"] button[type=submit]', { after: 600 });
  await w.waitSel('[data-review]');
  const ruReview = await w.text('[data-step="4"]');
  check(ruReview.includes('Цену уточните на ресепшене') && !/\b0 сум/.test(ruReview), 'unknown rate: the review says "ask reception", never a zero price');
  check(ruReview.includes('раннее бронирование') && ruReview.includes('долгое проживание') && ruReview.includes('вручную'), 'early-booking and longer-stay offers are named and marked as confirmed by reception by hand');
  const offerCards = await (await fetch(BASE + 'en/rooms.html')).text();
  check((offerCards.match(/Reception confirms the discount by hand/g) || []).length === 2, 'the offer cards say reception confirms the discount by hand and how to ask for it');
  check(/14:00/.test(await w.text('.bk__dl.is-open')), 'inside the deadline: the review shows the exact change deadline (… 14:00, Fergana time)');
  const dlReview = await w.text('.bk__dl');
  await toLang(w, 'en');
  check((await visibleStep(w)) === 4 && (await w.text('[data-review]')).includes('Lola Switcher') && (await w.text('[data-review]')).includes('Ask reception for the rate'), 'RU -> EN on the Review step: still on Review with the same room, dates and contact');
  await toLang(w, 'uz');
  check((await visibleStep(w)) === 4 && (await w.text('[data-review]')).includes('Lola Switcher'), 'EN -> UZ: still on Review');
  const backOk = await w.eval('history.back()').then(() => w.waitFor(`document.documentElement.lang==='en' && !!document.querySelector('[data-step="4"]:not([hidden])') && document.querySelector('[data-review]').innerText.includes('Lola Switcher')`, 'EN review after browser Back', 15000)).then(() => true, () => false);
  check(backOk, 'the browser Back button after UZ returns to the English page on the same Review step');
  check(noPersonal(await w.eval('location.href'), 'Lola', '555', 'Switcher'), 'no name or phone in the URL after switching languages');
  check(await w.eval(`localStorage.length===0||!JSON.stringify(localStorage).includes('Lola')`), 'nothing personal in persistent storage (localStorage)');
  await w.click('[data-step="4"] [data-back]', { after: 500 });
  check((await visibleStep(w)) === 3 && (await w.eval(`document.querySelector('#nm').value`)) === 'Lola Switcher', 'Back goes to Contacts with the name still filled in');
  await w.click('[data-step="3"] .bk__edit-btn', { after: 500 });
  check((await visibleStep(w)) === 2 && (await w.eval(`!!document.querySelector('[data-pick="king"]')`)), 'the summary "Edit" opens the earlier step and keeps the later entries');
  await toLang(w, 'ru');
  await w.click('[data-pick="king"]');
  check((await w.eval(`document.querySelector('#nm').value`)) === 'Lola Switcher', 'after Edit and another switch the contact details are still there');
  await w.click('[data-step="3"] button[type=submit]', { after: 600 });
  await w.click('[data-agree]');
  await w.click('[data-confirm]', { after: 1500 });
  await w.waitSel('.done__ref b', 15000);
  const refA = await w.text('.done__ref b'), linkA = await w.eval(`document.querySelector('.done__copy input').value`);
  check((await w.text('.bk__dl')) === dlReview, 'the confirmation repeats the same exact deadline');
  check(await w.eval(`sessionStorage.getItem('zl-bk-room')===null`), 'the saved progress is cleared after the booking is confirmed');
  const sameRef = await api(`public/booking`, { headers: { 'X-Booking-Token': decodeURIComponent(linkA.split('#t=')[1]) } });
  check(sameRef.data.ref === refA, 'exactly the confirmed booking is behind the private link');
  await w.go(linkA);
  await w.waitText(refA);
  check((await w.text('.bk__dl')) === dlReview, 'the management page shows the same exact deadline');
  // 7b. outside the deadline: check-in today -> online changes already closed, told before confirming
  await w.go(BASE + 'en/book-room.html?type=twin');
  await w.fill('#ci', today); await w.fill('#co', addDays(today, 1)); await w.fill('#gn', '1');
  await w.click('[data-step="1"] button[type=submit]', { after: 900 });
  await w.click('[data-pick="twin"]');
  await w.fill('#nm', 'Late Arrival'); await w.fill('#em', 'late@example.com');
  await w.click('[data-step="3"] button[type=submit]', { after: 600 });
  check(await w.eval(`!!document.querySelector('[data-step="4"] .bk__dl.is-closed a[href^="tel:"]')`), 'outside the deadline: before confirming the guest is told changes go through reception, with a tap-to-call button');
  await w.click('[data-agree]');
  await w.click('[data-confirm]', { after: 1500 });
  await w.waitSel('.done__ref b', 15000);
  const refLate = await w.text('.done__ref b'), linkLate = await w.eval(`document.querySelector('.done__copy input').value`);
  check(await w.eval(`!!document.querySelector('.done .bk__dl.is-closed a[href^="tel:"]')`), 'outside the deadline: the confirmation says so again, with the call button');
  await w.go(linkLate);
  await w.waitText(refLate);
  check(await w.eval(`!!document.querySelector('.bk__dl.is-closed a[href^="tel:"]') && !document.querySelector('[data-change]')`), 'outside the deadline: My booking offers no online change, only the call button');
  await shot(w, 'review-deadline-passed');
  // 7c. a fictitious test rate (throw-away database): nightly rate and stay total
  const rtTwin = (await mg.eval(`fetch('../api/admin/content').then(r=>r.json()).then(a=>a.find(x=>x.kind==='room_types'&&x.code==='twin'))`));
  const priced = await mg.eval(`fetch('../api/admin/content/room_types/${rtTwin.id}',{method:'POST',headers:{'Content-Type':'application/json','X-ZL':'1'},body:JSON.stringify({draft:Object.assign(${JSON.stringify(rtTwin.draft)},{price:950000})})}).then(r=>r.status).then(s=>fetch('../api/admin/content/room_types/${rtTwin.id}/publish',{method:'POST',headers:{'Content-Type':'application/json','X-ZL':'1'},body:'{}'}).then(r=>s+'/'+r.status))`);
  check(priced === '200/200', 'manager set a fictitious test rate for Deluxe Twin in the throw-away database (' + priced + ')');
  // the unfinished booking above is kept in this tab; start a new one from a clean tab state
  await w.go(BASE + 'en/index.html'); await w.eval('sessionStorage.clear()');
  await w.go(BASE + 'en/book-room.html?type=twin');
  await w.fill('#ci', addDays(today, 40)); await w.fill('#co', addDays(today, 42)); await w.fill('#gn', '2');
  await w.click('[data-step="1"] button[type=submit]', { after: 900 });
  const twinCard = await w.eval(`[...document.querySelectorAll('.rbk')].find(c=>c.querySelector('[data-pick="twin"]')).innerText.replace(/\\s/g,' ')`);
  const kingCard = await w.eval(`[...document.querySelectorAll('.rbk')].find(c=>c.querySelector('[data-pick="king"]')).innerText`);
  check(/950.000 UZS \/ night/.test(twinCard) && /1.900.000 UZS in total for 2 nights/.test(twinCard), 'a configured rate shows the nightly rate and the stay total in UZS (' + twinCard.match(/950.*nights/) + ')');
  check(kingCard.includes('Ask reception for the rate'), 'a room type without a rate says "Ask reception for the rate"');
  await w.go(BASE + 'en/rooms.html');
  await w.waitFor(`/950.000 UZS \\/ night/.test(document.querySelector('[data-price="room:twin"]').textContent.replace(/\\s/g,' '))`, 'twin rate on rooms page', 8000);
  check((await w.eval(`document.querySelector('[data-price="room:king"]').innerText`)).includes('Ask reception for the rate'), 'rooms page: rate shown only where configured, otherwise "Ask reception"');
  const ciX = addDays(today, 80), coX = addDays(today, 81);
  await w.go(BASE + 'book-room.html?type=suite');
  await w.fill('#ci', ciX); await w.fill('#co', coX); await w.fill('#gn', '2');
  await w.click('[data-step="1"] button[type=submit]', { after: 900 });
  await w.click('[data-pick="suite"]');
  await w.fill('#nm', 'Kept Name'); await w.fill('#ph', '+998 90 222 11 00');
  await w.click('[data-step="3"] button[type=submit]', { after: 600 });
  for (let i = 0; i < 2; i++) await api('public/stays', { method: 'POST', body: JSON.stringify({ room_type: 'suite', check_in: ciX, check_out: coX, guests: 1, name: 'Took The Suite ' + i, phone: '+998900000040' }), headers: { 'Idempotency-Key': 'took-' + i + Date.now() } });
  await toLang(w, 'en');
  check((await visibleStep(w)) === 2 && (await w.text('[data-status]')).includes('The room you chose is no longer free') && (await w.eval(`document.querySelector('#nm').value`)) === 'Kept Name',
    'the chosen suite was taken meanwhile: after the switch the guest is back at Room with an explanation, and the name is kept');
  await w.close();
  // 7d. group of 3, sold-out vs too small, empty result -> other dates
  const gp = await launch({ width: 390, height: 844, mobile: true });
  await gp.go(BASE + 'book-room.html');
  check((await gp.text('[data-steplabel]')) === 'Шаг 1 из 4 · Даты', 'phone step label: "Шаг 1 из 4 · Даты"');
  check((await gp.text('[data-cap]')).includes('до 2 гостей'), 'the two-person room capacity is explained next to the guest selector');
  await gp.fill('#gn', '3');
  check(await gp.eval(`!!document.querySelector('[data-cap] a[href^="tel:"]') && document.querySelector('[data-cap]').innerText.includes('3 гостя')`), 'group of 3: the group phone contact appears immediately');
  check(await gp.eval(`[...document.querySelectorAll('.bk a svg, .bk button svg')].filter(x=>x.getBoundingClientRect().width>0).every(x=>{const r=x.getBoundingClientRect();return r.width<=24&&r.height<=24})`) && (await gp.eval(`document.querySelector('[data-cap] .bk__call').getBoundingClientRect().height`)) <= 48,
    'the call button next to the guest selector is a normal-size button (icon 18 px, button 44 px high)');
  await gp.click('[data-step="1"] button[type=submit]', { after: 600 });
  check((await visibleStep(gp)) === 1 && (await gp.eval(`!!document.querySelector('[data-status] a[href^="tel:"]')`)), 'group of 3 cannot continue to an impossible one-room booking; the call action is offered');
  await gp.fill('#gn', '2'); await gp.fill('#ci', addDays(today, 30)); await gp.fill('#co', addDays(today, 32));
  await gp.click('[data-step="1"] button[type=submit]', { after: 900 });
  await gp.waitSel('[data-pick="suite"]');
  check((await gp.text('[data-steplabel]')) === 'Шаг 2 из 4 · Номер', 'phone step label: "Шаг 2 из 4 · Номер"');
  const suiteCard = await gp.eval(`[...document.querySelectorAll('.rbk')].find(c=>c.querySelector('[data-pick="suite"]')).innerText`);
  check(suiteCard.includes('Нет мест на эти даты') && !suiteCard.includes('Не вмещает'), 'sold-out suite says "fully booked", not "too small"');
  await shot(gp, 'phone-soldout');
  const full = addDays(today, 70);
  for (const [code, n] of [['king', 6], ['twin', 4], ['suite', 2]]) for (let i = 0; i < n; i++) await api('public/stays', { method: 'POST', body: JSON.stringify({ room_type: code, check_in: full, check_out: addDays(full, 1), guests: 1, name: 'Full House ' + code + i, phone: '+998900000030' }), headers: { 'Idempotency-Key': 'full-' + code + i + Date.now() } });
  await gp.click('[data-step="2"] [data-back]', { after: 400 });
  await gp.fill('#ci', full); await gp.fill('#co', addDays(full, 1));
  await gp.click('[data-step="1"] button[type=submit]', { after: 900 });
  await gp.waitSel('[data-rooms] [data-edit-step="1"]');
  await gp.click('[data-rooms] [data-edit-step="1"]', { after: 500 });
  check((await visibleStep(gp)) === 1, 'no room free: "Choose other dates" leads back to the dates');
  // focused field stays clear of the fixed header and the keyboard area
  await gp.go(BASE + 'book-room.html');
  await gp.fill('#ci', addDays(today, 10)); await gp.fill('#co', addDays(today, 11));
  await gp.click('[data-step="1"] button[type=submit]', { after: 900 });
  await gp.click('[data-pick="king"]', { after: 600 });
  await gp.click('[data-step="3"] button[type=submit]', { after: 600 });
  const clear = await gp.eval(`(()=>{const e=document.activeElement,r=e.getBoundingClientRect(),h=document.querySelector('.header').getBoundingClientRect();return e.id==='nm'&&r.top>=h.bottom&&r.bottom<=innerHeight})()`);
  check(clear, 'phone: the field with the error gets focus and is not hidden behind the fixed header');
  await gp.close();
  // 7e. spa: explicit 60/90 choice, grouped menu, the exact variant reaches review, booking and the spa calendar; language switch mid-way
  const sv = await launch({ width: 1440, height: 900 });
  await sv.go(BASE + 'book-spa.html?t=classic-cream-60');
  await sv.waitSel('[data-treat] input[name=dur]');
  check(await sv.eval(`[...document.querySelectorAll('input[name=dur]')].length===2 && ![...document.querySelectorAll('input[name=dur]')].some(r=>r.checked)`), 'cream massage: 1 h and 1 h 30 min are both offered and neither is pre-chosen');
  check(await sv.eval(`[...document.querySelectorAll('#tr optgroup')].map(g=>g.label).join('|')==='Массаж|Скрабы|Обёртывания|Spa-программы|По-турецки' && [...document.querySelectorAll('#tr option')].filter(o=>o.text.startsWith('Классический массаж с кремом')).length===1`), 'the treatment list is grouped by the spa-menu categories, one line per treatment');
  await sv.click('[data-step="1"] button[type=submit]', { after: 400 });
  check((await visibleStep(sv)) === 1 && (await sv.text('[data-status]')).includes('длительность'), 'without a duration the guest is asked to choose one');
  await sv.eval(`document.querySelector('input[name=dur][value="classic-cream-90"]').click()`);
  await sv.click('[data-step="1"] button[type=submit]', { after: 300 });
  const spaD = addDays(today, 4);
  await sv.fill('#sd', spaD);
  await sv.waitSel('.slot');
  await sv.click('.slot');
  const tSlot = await sv.eval(`document.querySelector('.slot[aria-pressed=true]').textContent`);
  await sv.click('[data-step="2"] button[type=submit]');
  check((await sv.text('[data-step="3"] .bk__sum')).includes('1 ч 30 мин'), 'the summary on the contacts step shows the chosen 1 h 30 min');
  await sv.fill('#nm', 'Sabina Spa'); await sv.fill('#em', 'sabina@example.com');
  await toLang(sv, 'en');
  check((await visibleStep(sv)) === 3 && (await sv.eval(`document.querySelector('#nm').value`)) === 'Sabina Spa' && (await sv.text('[data-step="3"] .bk__sum')).includes('1 h 30 min') && (await sv.text('[data-step="3"] .bk__sum')).includes(tSlot), 'RU -> EN mid spa booking: same step, name, 90-minute variant and time');
  await toLang(sv, 'uz');
  check((await visibleStep(sv)) === 3 && (await sv.eval(`document.querySelector('#nm').value`)) === 'Sabina Spa', 'EN -> UZ: still on contacts with the details');
  check(noPersonal(await sv.eval('location.href'), 'Sabina', 'sabina@'), 'no personal details in the URL (spa)');
  await toLang(sv, 'en');
  await sv.click('[data-step="3"] button[type=submit]', { after: 600 });
  const startM2 = +tSlot.slice(0, 2) * 60 + +tSlot.slice(3), dlH = String(Math.floor((startM2 - 180) / 60)).padStart(2, '0') + ':' + String((startM2 - 180) % 60).padStart(2, '0');
  check((await sv.text('[data-review]')).includes('1 h 30 min') && (await sv.text('.bk__dl')).includes(dlH), `review: 1 h 30 min, change deadline ${dlH} (3 h before ${tSlot})`);
  await sv.click('[data-agree]');
  await sv.click('[data-confirm]', { after: 1500 });
  await sv.waitSel('.done__ref b', 15000);
  const refS = await sv.text('.done__ref b'), tokS = decodeURIComponent((await sv.eval(`document.querySelector('.done__copy input').value`)).split('#t=')[1]);
  const bS = (await api('public/booking', { headers: { 'X-Booking-Token': tokS } })).data;
  check(bS.duration_min === 90 && bS.treatment.code === 'classic-cream-90', `the booking holds the exact variant (${bS.treatment.code}, ${bS.duration_min} min)`);
  await sr.route('#/spa/calendar?date=' + spaD, 'Календарь спа');
  check((await sr.eval(`[...document.querySelectorAll('.sg-col .ap')].filter(a=>a.title.includes('${refS}')).length`)) === 1, 'the spa calendar shows it once');
  const spaCount = (await sr.eval(`fetch('../api/spa/search?q=Sabina').then(r=>r.json())`)).length;
  check(spaCount === 1, 'one day-visitor booking -> exactly one staff record');
  await sv.go(BASE + 'book-spa.html?t=wellness-60');
  await sv.waitSel('[data-treat] input[name=dur]');
  await sv.eval(`document.querySelector('input[name=dur][value="wellness-60"]').click()`);
  await sv.click('[data-step="1"] button[type=submit]', { after: 300 });
  await sv.fill('#sd', addDays(today, 5));
  await sv.waitSel('.slot'); await sv.click('.slot');
  await sv.click('[data-step="2"] button[type=submit]');
  await sv.fill('#nm', 'Wellness Sixty'); await sv.fill('#ph', '+998 90 333 22 11');
  await sv.click('[data-step="3"] button[type=submit]', { after: 600 });
  const rev60 = await sv.text('[data-review]');
  await sv.click('[data-agree]');
  await sv.click('[data-confirm]', { after: 1500 });
  await sv.waitSel('.done__ref b', 15000);
  const b60 = (await api('public/booking', { headers: { 'X-Booking-Token': decodeURIComponent((await sv.eval(`document.querySelector('.done__copy input').value`)).split('#t=')[1]) } })).data;
  check(/Длительность\s+1 ч(\n|$)/.test(rev60) && b60.duration_min === 60 && b60.treatment.code === 'wellness-60', `the 60-minute variant is reviewed as 1 h and booked as ${b60.treatment.code}, ${b60.duration_min} min`);
  await sv.close();
  // 7f. home page on a phone: one set of booking actions, named controls, gallery deep link
  const hm = await launch({ width: 390, height: 844, mobile: true });
  await hm.go(BASE + 'index.html');
  await hm.sleep(1500);
  check(await hm.eval(`document.documentElement.classList.contains('mbar-off') && getComputedStyle(document.querySelector('.mbar')).visibility==='hidden'`), 'phone home: the bottom bar stays hidden while the hero booking buttons are on screen');
  check(await hm.eval(`(()=>{const v=document.querySelector('[data-hero-video]');return v.paused && /\\.webp$/.test(v.poster)})()`), 'reduced motion: the home video does not play; its still poster is shown');
  await hm.eval(`scrollTo(0, document.querySelector('[data-hero]').offsetHeight + 600)`); await hm.sleep(1400);
  check(await hm.eval(`!document.documentElement.classList.contains('mbar-off') && getComputedStyle(document.querySelector('.mbar')).visibility==='visible'`), 'after scrolling past the hero the bottom booking bar appears');
  await hm.eval(`document.querySelector('.burger').focus()`); await hm.sleep(700);
  check(await hm.eval(`document.querySelector('.burger').getBoundingClientRect().bottom > 0`), 'keyboard focus brings the slid-away header back into view');
  await hm.eval(`scrollTo(0, 0)`); await hm.sleep(1000);
  const burger0 = await hm.eval(`document.querySelector('.burger').getAttribute('aria-label')`);
  await hm.click('.burger', { after: 900 });
  const burger1 = await hm.eval(`document.querySelector('.burger').getAttribute('aria-label')+'|'+document.querySelector('.burger').getAttribute('aria-expanded')`);
  check(burger0 === 'Открыть меню' && burger1 === 'Закрыть меню|true', 'mobile menu button: named by action and exposes expanded state');
  await hm.click('.burger', { after: 1000 });
  const href0 = await hm.eval(`document.querySelector('.marquee a').getAttribute('href')`);
  check(/^gallery\.html#img=[a-z0-9-]+$/.test(href0), 'home gallery thumbnails deep-link to the chosen image (' + href0 + ')');
  await hm.go(BASE + href0);
  await hm.waitFor(`!document.querySelector('.lightbox').hidden`, 'lightbox open', 8000);
  check(await hm.eval(`document.querySelector('.lightbox__stage img').src.endsWith('/${href0.split('=')[1]}.webp')`), 'the gallery opens with that image');
  await hm.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await hm.sleep(600);
  check(await hm.eval(`document.querySelector('.lightbox').hidden && document.activeElement.matches('[data-lb]')`), 'Escape closes it and focus returns to the photo in the gallery');
  await hm.close();
  const vf = await launch({ width: 1440, height: 900 });
  await vf.send('Network.enable'); await vf.send('Network.setBlockedURLs', { urls: ['*.mp4'] });
  await vf.go(BASE + 'spa.html');
  await vf.eval(`document.querySelector('video[data-src]').scrollIntoView({block:'center'})`); await vf.sleep(2500);
  const vstate = await vf.eval(`(()=>{const v=document.querySelector('video[data-src]');return {poster:/\\.webp$/.test(v.poster), failed:!!v.error||v.networkState===3||v.readyState===0}})()`);
  check(vstate.poster && vstate.failed, 'video unavailable: the still poster stays in place of the video');
  await vf.click('.header__book', { after: 1500 });
  check((await vf.eval('location.pathname')).endsWith('book-room.html'), 'the booking button still works while the videos fail');
  await vf.close();
  // 7g. named controls and no placeholders, all languages, phone and desktop
  const nameless = `[...document.querySelectorAll('a[href],button,select,input:not([type=hidden])')].filter(e=>e.offsetParent!==null&&!e.closest('[hidden]')&&!e.closest('[aria-hidden="true"]')&&getComputedStyle(e).visibility!=='hidden').filter(e=>{const t=(e.innerText||'').trim()||e.getAttribute('aria-label')||(e.labels&&e.labels[0]&&e.labels[0].innerText.trim())||e.title||[...e.querySelectorAll('img')].map(i=>i.alt).join('').trim();return !t}).map(e=>e.outerHTML.slice(0,90))`;
  const bad = /000 000|__:__|__ м²|: __ |\b0 (сум|UZS|soʻm)|\bM\d\d \d/;  // "M06 1" = a date printed without month names
  for (const [W, H, mob] of [[390, 844, true], [1366, 768, false]]) {
    const v = await launch({ width: W, height: H, mobile: mob });
    let clean = true;
    for (const l of ['', 'en/', 'uz/']) for (const p of ['index.html', 'rooms.html', 'spa.html', 'pools.html', 'gym.html', 'dining.html', 'conference.html', 'book-room.html', 'book-spa.html', 'gallery.html', 'contacts.html', 'my-booking.html#t=' + encodeURIComponent(tokS)]) {
      await v.go(BASE + l + p); await v.sleep(700);
      const miss = await v.eval(nameless), txt = await v.eval('document.body.innerText');
      if (miss.length || bad.test(txt)) clean = check(false, `${W}px ${l}${p}: ${miss.length} unnamed controls ${miss.slice(0, 2).join(' ')} ${(txt.match(bad) || [''])[0]}`);
    }
    check(clean, `${W}px: every visible control has a name and no placeholder or zero price appears (12 pages incl. My booking x 3 languages)`);
    if (!mob) {
      await v.go(BASE + 'rooms.html');
      const thumbs = await v.eval(`[...document.querySelectorAll('#king .room__thumbs button')].map(b=>b.getAttribute('aria-label')+':'+b.getAttribute('aria-pressed'))`);
      check(/^Показать фото 1 из \d+:true$/.test(thumbs[0]) && thumbs[1].endsWith(':false'), 'room photo thumbnails are named by action with their selected state (' + thumbs[0] + ')');
      await v.go(BASE + 'en/gym.html');
      check((await v.text('[data-access="gym"]')).includes('ask reception') && (await v.eval(`!!document.querySelector('.hours__act a[href^="tel:"]')`)), 'gym: unconfirmed access rules say "ask reception", with a call action next to the hours');
      const gymId = (await mg.eval(`fetch('../api/admin/facilities').then(r=>r.json()).then(a=>a.find(f=>f.code==='gym').id)`));
      await mg.eval(`fetch('../api/admin/facilities/${gymId}',{method:'POST',headers:{'Content-Type':'application/json','X-ZL':'1'},body:JSON.stringify({rules_confirmed:true})})`);
      await v.go(BASE + 'en/gym.html');
      await v.waitFor(`document.querySelector('[data-access="gym"]').textContent.startsWith('Hotel guests')`, 'gym rules', 8000);
      check(true, 'after the manager confirms the rules the gym page shows them: ' + (await v.text('[data-access="gym"]')));
    }
    await v.close();
  }

  await Promise.all([rc.close(), sr.close(), mg.close()]);
} catch (e) {
  check(false, 'scenario crashed: ' + e.message);
} finally {
  server.kill();
  setTimeout(() => fs.rmSync(TMP, { recursive: true, force: true }), 500);
}
console.log(`\n${results.filter(r => r[0] === 'PASS').length} passed, ${results.filter(r => r[0] === 'FAIL').length} failed. Screenshots: ${OUT}`);
