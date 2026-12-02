/* Ziyorat staff panel: hotel reception, spa reception, manager.
   Interface language: Russian (the property's working language); all texts are in this file.
   The server checks every permission and every booking rule; the menu only hides what a role cannot use. */
(function () {
  'use strict';
  const API = '../api/';
  const SITE = new URL('../', location.href).href;
  const app = document.getElementById('app');
  let ME = null, CAT = null;

  // ================================================================ helpers
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
    return el;
  }
  const put = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter(x => x != null && x !== false));  // replaceChildren(null) would print "null"
  const key = () => (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : Date.now().toString(36) + Math.random().toString(36).slice(2, 14));
  const toUTC = iso => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const addDays = (iso, n) => { const d = toUTC(iso); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const nightsBetween = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 864e5);
  const fmtD = iso => (iso ? new Intl.DateTimeFormat('ru-RU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(toUTC(iso)) : '');
  const fmtLong = iso => new Intl.DateTimeFormat('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(toUTC(iso));
  const fmtTS = s => (s ? s.replace('T', ' ').slice(0, 16) : '');
  const hm = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const toMin = s => { const [a, b] = s.split(':').map(Number); return a * 60 + b; };
  const plural = (n, one, few, many) => { const r = new Intl.PluralRules('ru').select(n); return n + ' ' + (r === 'one' ? one : r === 'few' ? few : many); };

  async function api(method, path, body, idem) {
    const headers = { 'Content-Type': 'application/json', 'X-ZL': '1' };
    if (idem) headers['Idempotency-Key'] = idem;
    let r;
    try {
      r = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : method === 'POST' ? '{}' : undefined, credentials: 'same-origin' });
    } catch (e) {
      throw { status: 0, error: 'net', message: 'Нет связи с сервером. Проверьте сеть и повторите: введённые данные сохранены.' };
    }
    let d = {};
    try { d = await r.json(); } catch (_) { /* no body */ }
    if (r.status === 401 && path !== 'staff/login' && path !== 'staff/me') { ME = null; renderLogin('Сеанс завершён: войдите снова.'); }
    if (!r.ok) throw Object.assign({ status: r.status }, d);
    return d;
  }
  const GET = p => api('GET', p);
  const POST = (p, b, idem) => api('POST', p, b, idem);

  function altText(e) {
    const out = [];
    if (e.rooms && e.rooms.length) out.push('Свободные номера: ' + e.rooms.map(r => r.number + (r.clean ? '' : ' (нужна уборка)')).join(', '));
    if (e.alternatives && e.alternatives.length) {
      out.push('Варианты: ' + e.alternatives.map(a => a.date ? fmtD(a.date) + ' ' + a.time : a.time ? a.time + (a.remaining != null ? ' (мест: ' + a.remaining + ')' : '') : (a.name && (a.name.ru || a.code)) || a.code).join(', '));
    }
    return out;
  }
  function errBox(e) {
    return h('div', { class: 'msg msg-no', role: 'alert' }, h('div', {}, h('p', {}, e.message || 'Не удалось выполнить действие'), altText(e).map(t => h('p', {}, t))));
  }
  function toast(text, kind) {
    let t = document.getElementById('toast');
    if (!t) { t = h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(t); }
    t.replaceChildren(h('div', { class: 'msg msg-' + (kind || 'ok') }, h('p', {}, text)));
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.replaceChildren(), 6000);
  }
  function fail(e) { if (e && e.status === 401) return; toast([e.message || 'Ошибка'].concat(altText(e || {})).join(' · '), 'no'); }
  const flaggedNote = r => (r && r.flagged ? ' · отмечено для проверки: ' + r.flagged : '');

  function act(label, fn, cls, title) {
    const b = h('button', { type: 'button', class: cls || 'btn btn-s', title: title || null }, label);
    b.addEventListener('click', async () => {
      b.disabled = true;
      try { await fn(b); } catch (e) { fail(e); } finally { if (b.isConnected) b.disabled = false; }
    });
    return b;
  }
  let fid = 0;
  function field(label, input, cls) {
    input.id = input.id || 'f' + (++fid);
    return h('div', { class: 'f ' + (cls || '') + (input.type === 'checkbox' ? ' chk' : '') }, input.type === 'checkbox' ? [input, h('label', { for: input.id }, label)] : [h('label', { for: input.id }, label), input]);
  }
  const inp = (name, attrs) => h('input', Object.assign({ name }, attrs || {}));
  function sel(name, options, value, attrs) {
    return h('select', Object.assign({ name }, attrs || {}), options.map(([v, t]) => h('option', { value: v, selected: String(v) === String(value ?? '') || null }, t)));
  }
  function vals(form) {
    const o = {};
    for (const el of form.elements) if (el.name) o[el.name] = el.type === 'checkbox' ? el.checked : el.value;
    return o;
  }
  function table(cols, rows, empty) {
    if (!rows.length) return h('p', { class: 'empty' }, empty || 'Нет записей');
    return h('div', { class: 'tw' }, h('table', {},
      h('thead', {}, h('tr', {}, cols.map(c => h('th', { scope: 'col', class: c.num ? 'num' : null }, c.t)))),
      h('tbody', {}, rows.map(r => h('tr', {}, cols.map(c => h('td', { class: c.num ? 'num' : null }, c.v(r))))))));
  }
  const card = (title, count, ...kids) => h('section', { class: 'card' }, h('h2', {}, title, count != null ? h('span', { class: 'count' }, count) : null), kids);
  const top = (title, sub, tools) => h('div', { class: 'top' }, h('div', {}, h('h1', { tabindex: '-1' }, title), sub ? h('p', { class: 'sub' }, sub) : null), h('div', { class: 'tools' }, tools || []));
  const stat = (n, t) => h('div', { class: 'stat' }, h('b', {}, n), h('span', {}, t));
  const kv = pairs => h('dl', { class: 'kv' }, pairs.filter(Boolean).map(([k, v]) => [h('dt', {}, k), h('dd', {}, v == null || v === '' ? '—' : v)]));

  function dialog(title, body, onSubmit, submitLabel, extraButtons) {
    const d = h('dialog', { 'aria-labelledby': 'dlg-t' });
    const msg = h('div', { role: 'alert' });
    const form = h('form', { class: 'dlg', novalidate: true }, h('h2', { id: 'dlg-t' }, title), body, msg,
      h('div', { class: 'formbar' }, onSubmit ? h('button', { class: 'btn btn-p', type: 'submit' }, submitLabel || 'Сохранить') : null, extraButtons || [], h('button', { class: 'btn', type: 'button', onclick: () => d.close() }, onSubmit ? 'Отмена' : 'Закрыть')));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (!onSubmit) return;
      const b = form.querySelector('[type=submit]');
      b.disabled = true;
      msg.replaceChildren();
      try { if (await onSubmit(form, msg) !== false) d.close(); } catch (err) { if (err.status !== 401) msg.replaceChildren(errBox(err)); }  // entries stay in the form
      finally { b.disabled = false; }
    });
    d.append(form);
    document.body.append(d);
    d.addEventListener('close', () => d.remove());
    d.showModal();
    return d;
  }

  // In-page "are you sure?" (the browser's own confirm() box is blocked in embedded browsers and looks foreign here)
  function ask(text, yes) {
    return new Promise(res => {
      const d = h('dialog', { class: 'ask', 'aria-labelledby': 'ask-t' });
      const close = v => { d.close(); res(v); };
      const ok = h('button', { class: 'btn btn-p', type: 'button', onclick: () => close(true) }, yes || 'Да');
      d.append(h('div', { class: 'dlg' }, h('p', { id: 'ask-t' }, text), h('div', { class: 'formbar' }, ok, h('button', { class: 'btn', type: 'button', onclick: () => close(false) }, 'Отмена'))));
      d.addEventListener('cancel', () => res(false));  // Escape
      d.addEventListener('close', () => d.remove());
      document.body.append(d);
      d.showModal();
      ok.focus();
    });
  }

  // ================================================================ labels
  const ROLE = { hotel: 'Ресепшн отеля', spa: 'Ресепшн спа', manager: 'Управляющий' };
  const STAY = { confirmed: ['Подтверждена', 'info'], in_house: ['Проживает', 'ok'], checked_out: ['Выехал', 'dim'], cancelled: ['Отменена', 'no'], no_show: ['Неявка', 'no'] };
  const APPT = { booked: ['Записан', 'info'], arrived: ['Пришёл', 'ok'], completed: ['Завершено', 'dim'], no_show: ['Не пришёл', 'no'], cancelled: ['Отменена', 'no'] };
  const AMEN = { booked: ['Забронировано', 'info'], entered: ['Вход отмечен', 'ok'], cancelled: ['Отменена', 'no'] };
  const SRC = { online: 'Сайт', phone: 'Телефон', walk_in: 'Без брони (walk-in)' };
  const MODE = { none: 'Без брони', open: 'Свободный вход', exclusive: 'Эксклюзивная бронь сеанса', shared: 'Общие сеансы с лимитом мест' };
  const KIND = { spa: 'Спа', amenity: 'Удобство для гостей', dining: 'Ресторан (только часы)' };
  const CATS = { massage: 'Массаж', scrub: 'Скрабы', wrap: 'Обёртывания', programme: 'Spa-программы', turkish: 'По-турецки' };
  const DAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
  const badge = (map, k) => h('span', { class: 'b b-' + ((map[k] || [])[1] || 'dim') }, (map[k] || [k])[0]);
  const yes = (v, a, b) => h('span', { class: 'b ' + (v ? 'b-ok' : 'b-dim') }, v ? a || 'Да' : b || 'Нет');
  const typeName = id => (CAT.room_types.find(t => t.id === id) || {}).name || '#' + id;
  const trName = id => (CAT.treatments.find(t => t.id === id) || {}).name || '#' + id;

  // ================================================================ login, shell, router
  function renderLogin(note) {
    document.title = 'Вход — Ziyorat';
    const form = h('form', { novalidate: true },
      h('h1', {}, 'Ziyorat'), h('p', {}, 'Служебная панель отеля и спа'),
      note ? h('div', { class: 'msg msg-info' }, h('p', {}, note)) : null,
      field('Логин', inp('username', { autocomplete: 'username', required: true })),
      field('Пароль', inp('password', { type: 'password', autocomplete: 'current-password', required: true })),
      h('div', { role: 'alert', class: 'lmsg' }),
      h('button', { class: 'btn btn-p', type: 'submit' }, 'Войти'));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const b = form.querySelector('button');
      b.disabled = true;
      try {
        ME = await POST('staff/login', vals(form));
        CAT = await GET('staff/catalog');
        if (!location.hash || location.hash === '#/') location.hash = '#/' + home();
        route();
      } catch (err) { form.querySelector('.lmsg').replaceChildren(errBox(err)); } finally { b.disabled = false; }
    });
    app.replaceChildren(h('main', { class: 'login', id: 'main' }, form));
    form.querySelector('input').focus();
  }
  const home = () => (ME.role === 'spa' ? 'spa/today' : 'hotel/today');
  const H = ['hotel', 'manager'], S = ['spa', 'manager'], M = ['manager'];
  const NAV = [
    ['Отель', H, [['hotel/today', 'Сегодня'], ['hotel/bookings', 'Брони и поиск'], ['hotel/new', 'Новая бронь'], ['hotel/calendar', 'Шахматка'], ['hotel/rooms', 'Номера и уборка'], ['hotel/amenities', 'Удобства']]],
    ['Спа', S, [['spa/today', 'Сегодня'], ['spa/calendar', 'Календарь'], ['spa/guests', 'Гости отеля'], ['spa/search', 'Поиск'], ['spa/new', 'Новая запись']]],
    ['Управление', M, [['admin/flags', 'Требуют внимания'], ['admin/catalog/room_types', 'Каталог и правила'], ['admin/content', 'Тексты и цены на сайте'], ['admin/settings', 'Настройки бронирования'], ['admin/staff', 'Сотрудники'], ['admin/reports', 'Отчёты'], ['admin/audit', 'Журнал изменений']]],
  ];
  function shell(path) {
    const nav = h('nav', { class: 'nav', 'aria-label': 'Разделы' }, NAV.filter(([, roles]) => roles.includes(ME.role)).map(([title, , items]) => [
      h('h2', {}, title),
      items.map(([p, t]) => h('a', { href: '#/' + p, 'aria-current': (path === p || (p.startsWith('admin/catalog') && path.startsWith('admin/catalog')) || (p === 'hotel/bookings' && path.startsWith('hotel/stay')) || (p === 'spa/search' && path.startsWith('spa/appt'))) ? 'page' : null }, t)),
    ]));
    const side = h('aside', { class: 'side' },
      h('a', { class: 'brand', href: '#/' + home() }, h('span', {}, 'Ziyorat', h('small', {}, 'служебная панель'))),
      nav,
      h('div', { class: 'who' }, h('div', {}, h('b', {}, ME.name), ROLE[ME.role]),
        act('Выйти', async () => { await POST('staff/logout'); ME = null; renderLogin('Вы вышли из системы.'); }, 'btn btn-s')));
    const main = h('main', { class: 'main', id: 'main' });
    app.replaceChildren(h('div', { class: 'shell' }, side, main));
    return main;
  }
  const ROUTES = [
    ['hotel/today', H, hotelToday], ['hotel/bookings', H, hotelBookings], ['hotel/new', H, hotelNew], ['hotel/stay/:id', H, hotelStay],
    ['hotel/calendar', H, hotelCalendar], ['hotel/rooms', H, hotelRooms], ['hotel/amenities', H, hotelAmenities],
    ['spa/today', S, spaToday], ['spa/calendar', S, spaCalendar], ['spa/guests', S, spaGuests], ['spa/search', S, spaSearch], ['spa/new', S, spaNew], ['spa/appt/:id', S, spaAppt],
    ['admin/catalog/:ent', M, adminCatalog], ['admin/content', M, adminContent], ['admin/settings', M, adminSettings], ['admin/staff', M, adminStaff],
    ['admin/reports', M, adminReports], ['admin/audit', M, adminAudit], ['admin/flags', M, adminFlags],
  ];
  function match(pat, path) {
    const a = pat.split('/'), b = path.split('/');
    if (a.length !== b.length) return null;
    const p = {};
    for (let i = 0; i < a.length; i++) { if (a[i][0] === ':') p[a[i].slice(1)] = decodeURIComponent(b[i]); else if (a[i] !== b[i]) return null; }
    return p;
  }
  async function route() {
    if (!ME) return;
    const [path, qs] = location.hash.replace(/^#\/?/, '').split('?');
    const q = new URLSearchParams(qs || '');
    let hit = null;
    for (const [pat, roles, fn] of ROUTES) { const p = match(pat, path); if (p) { hit = { roles, fn, p }; break; } }
    if (!hit) { location.hash = '#/' + home(); return; }
    const main = shell(path);
    if (!hit.roles.includes(ME.role)) {
      put(main, top('Нет доступа'), h('div', { class: 'msg msg-no' }, h('p', {}, 'Этот раздел доступен другой роли (' + hit.roles.map(r => ROLE[r]).join(', ') + '). Сервер тоже не выполнит такие действия для вашей учётной записи.')));
      return;
    }
    put(main, h('p', { class: 'empty' }, 'Загрузка…'));
    try {
      await hit.fn(main, hit.p, q);
      document.title = (main.querySelector('h1') || {}).textContent + ' — Ziyorat';
      const h1 = main.querySelector('h1');
      if (h1 && route.focus) h1.focus();
    } catch (e) {
      if (e.status !== 401) put(main, top('Ошибка'), errBox(e));
    }
    route.focus = true;
  }
  const again = () => route();
  window.addEventListener('hashchange', route);

  (async function boot() {
    try {
      ME = await GET('staff/me');
      CAT = await GET('staff/catalog');
      if (!location.hash || location.hash === '#/') location.hash = '#/' + home();
      route();
    } catch (e) { renderLogin(); }
  })();

  function flagsCard(flags, title) {
    if (!flags.length) return null;
    const link = f => f.entity === 'stay' ? '#/hotel/stay/' + f.entity_id : f.entity === 'appointment' ? '#/spa/appt/' + f.entity_id : '#/hotel/amenities';
    return card(title || 'Требуют внимания', flags.length, flags.map(f => h('div', { class: 'flag' },
      h('span', {}, h('a', { href: link(f), class: 'mono' }, f.ref), ' — ', f.message, ' ', h('small', {}, fmtTS(f.created_at))),
      act('Проверено', async () => { await POST('flags/' + f.id + '/resolve'); toast('Отметка снята'); again(); }))));
  }

  // ================================================================ HOTEL
  const stayLink = s => h('a', { href: '#/hotel/stay/' + s.id, class: 'mono' }, s.ref);
  const roomCell = s => (s.room_number ? [s.room_number, ' ', s.room_clean ? null : h('span', { class: 'b b-warn' }, 'нужна уборка')] : h('span', { class: 'b b-warn' }, 'не назначен'));
  const datesCell = s => [fmtD(s.check_in), ' – ', fmtD(s.check_out), h('br'), h('small', {}, plural(nightsBetween(s.check_in, s.check_out), 'ночь', 'ночи', 'ночей'))];

  async function assignDialog(stayId) {
    const s = await GET('hotel/stays/' + stayId);
    if (!s.free_rooms.length) { toast('Свободных номеров этого типа на эти даты нет. Измените тип или даты брони.', 'no'); return; }
    dialog((s.room_id ? 'Переселить: ' : 'Назначить номер: ') + s.ref, [
      h('p', {}, s.guest_name, ' · ', s.type_name, ' · ', fmtD(s.check_in), ' – ', fmtD(s.check_out)),
      field('Свободные номера на все ночи брони', sel('room_id', s.free_rooms.map(r => [r.id, r.number + (r.clean ? ' — готов' : ' — нужна уборка')]))),
      s.status === 'in_house' ? h('p', { class: 'empty' }, 'Гость уже живёт: новый номер должен быть убран, прежний станет «нужна уборка».') : null,
    ], async f => { await POST('hotel/stays/' + stayId + '/room', { room_id: +vals(f).room_id }); toast('Номер назначен'); again(); });
  }
  const statusAction = (id, action, label, cls, confirmText) => act(label, async () => {
    if (confirmText && !await ask(confirmText)) return;
    const r = await POST('hotel/stays/' + id + '/' + action);
    toast(label + ': готово' + (r.status ? ' (' + STAY[r.status][0] + ')' : ''));
    again();
  }, cls || 'btn btn-s');

  async function hotelToday(main) {
    const d = await GET('hotel/today');
    put(main, 
      top('Сегодня', fmtLong(d.date), [h('a', { class: 'btn btn-p', href: '#/hotel/new' }, '+ Бронь по телефону или walk-in'), h('a', { class: 'btn', href: '#/hotel/amenities' }, 'Удобства')]),
      h('div', { class: 'stats' }, stat(d.arrivals.length, 'заезды'), stat(d.departures.length, 'выезды'), stat(d.in_house.length, 'проживают'),
        stat(d.dirty_rooms.length, 'ждут уборки'), stat(d.counts.blocked, 'на обслуживании'), stat(d.counts.occupied + ' / ' + d.counts.rooms, 'занято номеров')),
      flagsCard(d.flags),
      card('Заезды', d.arrivals.length, table([
        { t: 'Бронь', v: stayLink }, { t: 'Гость', v: s => [s.guest_name, h('br'), h('small', {}, s.phone || s.email || '')] }, { t: 'Тип', v: s => s.type_name },
        { t: 'Даты', v: datesCell }, { t: 'Гостей', v: s => s.guests, num: true }, { t: 'Номер', v: roomCell }, { t: 'Источник', v: s => SRC[s.source] },
        { t: 'Действия', v: s => h('div', { class: 'acts' }, act(s.room_id ? 'Сменить номер' : 'Назначить номер', () => assignDialog(s.id)),
          statusAction(s.id, 'checkin', 'Заселить', 'btn btn-s btn-p'), s.check_in <= d.date ? statusAction(s.id, 'no_show', 'Неявка', 'btn btn-s btn-d', 'Отметить неявку для ' + s.ref + '? Номер освободится.') : null) },
      ], d.arrivals, 'Сегодня заездов нет')),
      card('Выезды', d.departures.length, table([
        { t: 'Бронь', v: stayLink }, { t: 'Гость', v: s => s.guest_name }, { t: 'Номер', v: s => s.room_number }, { t: 'Выезд', v: s => fmtD(s.check_out) },
        { t: 'Действия', v: s => h('div', { class: 'acts' }, statusAction(s.id, 'checkout', 'Выселить', 'btn btn-s btn-p')) },
      ], d.departures, 'Сегодня выездов нет')),
      h('div', { class: 'grid2' },
        card('Ждут уборки', d.dirty_rooms.length, table([
          { t: 'Номер', v: r => r.number }, { t: 'Тип', v: r => r.type_name },
          { t: '', v: r => act('Убрано', async () => { await POST('hotel/rooms/' + r.id + '/clean', { clean: true }); toast('Номер ' + r.number + ' готов'); again(); }, 'btn btn-s btn-p') },
        ], d.dirty_rooms, 'Все свободные номера убраны')),
        card('Проживают', d.in_house.filter(x => x.registered).length, table([
          { t: 'Номер', v: x => x.room_number || '—' },
          { t: 'Гость', v: x => x.registered ? [x.name, ' ', x.is_booker ? h('span', { class: 'b b-info' }, 'бронирующий') : h('span', { class: 'b b-dim' }, 'гость ' + x.position)] : h('span', { class: 'b b-warn' }, 'гость ' + x.position + ' не зарегистрирован') },
          { t: 'Бронь', v: x => h('a', { href: '#/hotel/stay/' + x.stay_id, class: 'mono' }, x.ref) }, { t: 'До', v: x => fmtD(x.check_out) },
        ], d.in_house, 'Никто не проживает'))),
      h('div', { class: 'grid2' },
        card('Удобства сегодня', d.amenities.length, h('p', { class: 'empty' }, 'Входов сегодня: ' + d.entries_today.n + ' (человек: ' + d.entries_today.people + ')'), table([
          { t: 'Время', v: b => b.time + '–' + b.end_time }, { t: 'Где', v: b => b.facility }, { t: 'Гость', v: b => [b.guest_name, b.stay_ref ? h('small', {}, ' ' + b.stay_ref) : null] },
          { t: 'Чел.', v: b => b.party, num: true }, { t: 'Статус', v: b => badge(AMEN, b.status) },
        ], d.amenities, 'Броней удобств на сегодня нет')),
        card('Спа сегодня у гостей отеля', d.spa.length, table([
          { t: 'Время', v: a => a.time + '–' + a.end_time }, { t: 'Процедура', v: a => a.treatment }, { t: 'Гость', v: a => [a.guest_name, ' ', h('small', {}, a.room_number ? 'номер ' + a.room_number : a.stay_ref)] },
          { t: 'Статус', v: a => badge(APPT, a.status) },
        ], d.spa, 'Связанных спа-записей на сегодня нет'))));
  }

  async function hotelBookings(main, p, q) {
    const input = inp('q', { type: 'search', placeholder: 'ZR-…, имя или телефон', value: q.get('q') || '', 'aria-label': 'Поиск брони' });
    const out = h('div');
    const form = h('form', { class: 'search', role: 'search' }, input, h('button', { class: 'btn btn-p', type: 'submit' }, 'Найти'));
    async function run() {
      const v = input.value.trim();
      if (v.length < 2) { out.replaceChildren(h('p', { class: 'empty' }, 'Введите номер брони, имя или телефон (от 2 символов).')); return; }
      const rows = await GET('hotel/search?q=' + encodeURIComponent(v));
      out.replaceChildren(table([
        { t: 'Бронь', v: stayLink }, { t: 'Гость', v: s => s.guest_name }, { t: 'Телефон', v: s => s.phone || s.email || '' }, { t: 'Тип', v: s => s.type_name },
        { t: 'Даты', v: datesCell }, { t: 'Номер', v: s => s.room_number || '—' }, { t: 'Статус', v: s => [badge(STAY, s.status), s.flags ? h('span', { class: 'b b-warn' }, 'проверить') : null] },
        { t: 'Регистрация', v: s => ['cancelled', 'no_show'].includes(s.status) ? '—' : regBadge(s.registered, s.guests) }, { t: 'Источник', v: s => SRC[s.source] },
      ], rows, 'Ничего не найдено'));
    }
    form.addEventListener('submit', e => { e.preventDefault(); history.replaceState(null, '', '#/hotel/bookings?q=' + encodeURIComponent(input.value.trim())); run().catch(fail); });
    put(main, top('Брони и поиск', 'Поиск по номеру брони, имени гостя или телефону', [h('a', { class: 'btn btn-p', href: '#/hotel/new' }, '+ Новая бронь')]), card('Поиск', null, form, h('div', { style: 'margin-top:14px' }, out)));
    if (input.value) await run();
    input.focus();
  }

  async function hotelNew(main) {
    const t = CAT.today;
    const f1 = h('form', { class: 'form', novalidate: true },
      field('Заезд', inp('check_in', { type: 'date', value: t, min: t, required: true })),
      field('Выезд', inp('check_out', { type: 'date', value: addDays(t, 1), min: addDays(t, 1), required: true })),
      field('Гостей', inp('guests', { type: 'number', min: 1, max: 20, value: 2 })),
      h('div', { class: 'f' }, h('button', { class: 'btn btn-p', type: 'submit' }, 'Проверить наличие')));
    const avail = h('div'), guestBox = h('div'), msg = h('div', { role: 'alert' });
    let pick = null, idem = null;
    f1.elements.check_in.addEventListener('change', () => { const a = f1.elements.check_in.value; if (a && f1.elements.check_out.value <= a) f1.elements.check_out.value = addDays(a, 1); });
    async function check() {
      const v = vals(f1);
      msg.replaceChildren();
      const rows = await GET(`hotel/availability?check_in=${v.check_in}&check_out=${v.check_out}&guests=${v.guests}`);
      pick = null;
      avail.replaceChildren(card('Наличие на ' + fmtD(v.check_in) + ' – ' + fmtD(v.check_out), null, table([
        { t: 'Тип', v: r => r.name }, { t: 'Вместимость', v: r => r.fits ? 'до ' + r.max_guests : h('span', { class: 'b b-no' }, 'не вмещает ' + v.guests) },
        { t: 'Свободно', v: r => h('span', { class: 'b ' + (r.free > 0 ? 'b-ok' : 'b-no') }, r.free > 0 ? r.free + ' свободно' : 'нет мест'), num: true },
        { t: 'Номер (можно позже)', v: r => r.fits && r.free > 0 ? sel('room_' + r.id, [['', 'назначить позже']].concat(r.rooms.map(x => [x.id, x.number + (x.clean ? '' : ' (уборка)')])), '', { 'aria-label': 'Номер ' + r.name }) : '' },
        { t: '', v: r => r.fits && r.free > 0 ? h('button', { type: 'button', class: 'btn btn-s btn-p', onclick: () => choose(r) }, 'Выбрать') : '' },
      ], rows)));
    }
    function choose(r) {
      const roomSel = avail.querySelector('[name=room_' + r.id + ']');
      pick = { type: r, room_id: roomSel && roomSel.value ? +roomSel.value : null };
      idem = key();
      const g = h('form', { class: 'form', novalidate: true },
        h('p', { class: 'wide' }, h('b', {}, r.name), pick.room_id ? ', номер ' + roomSel.selectedOptions[0].textContent : ', номер назначим позже'),
        field('Имя гостя *', inp('name', { required: true, autocomplete: 'off' })), field('Телефон', inp('phone', { type: 'tel' })), field('E-mail', inp('email', { type: 'email' })),
        field('Источник', sel('source', [['phone', 'Телефон'], ['walk_in', 'Без брони (walk-in)']], 'phone')),
        field('Пожелания', h('textarea', { name: 'notes', rows: 2 }), 'wide'),
        h('div', { class: 'wide formbar' }, h('button', { class: 'btn btn-g', type: 'submit' }, 'Создать бронь')));
      g.addEventListener('submit', async e => {
        e.preventDefault();
        const v = vals(f1), x = vals(g), b = g.querySelector('[type=submit]');
        b.disabled = true; msg.replaceChildren();
        try {
          const res = await POST('hotel/stays', { room_type_id: r.id, room_id: pick.room_id, check_in: v.check_in, check_out: v.check_out, guests: +v.guests, source: x.source, notes: x.notes, guest: { name: x.name, phone: x.phone, email: x.email } }, idem);
          toast('Бронь ' + res.ref + ' создана');
          location.hash = '#/hotel/stay/' + res.id;
        } catch (err) {
          if (err.status === 0) { msg.replaceChildren(errBox(err)); return; }  // same key on retry: no double booking
          idem = key();
          msg.replaceChildren(errBox(err));
          if (err.status === 409) check().catch(fail);
        } finally { b.disabled = false; }
      });
      guestBox.replaceChildren(card('Гость', null, g));
      g.elements.name.focus();
    }
    f1.addEventListener('submit', e => { e.preventDefault(); check().catch(err => msg.replaceChildren(errBox(err))); });
    put(main, top('Новая бронь', 'Звонок или гость без брони. Номера проверяются на каждую ночь.'), card('Даты', null, f1), msg, avail, guestBox);
  }

  function amendDialog(s) {
    const inHouse = s.status === 'in_house';
    dialog('Изменить бронь ' + s.ref, h('div', { class: 'form' },
      field('Заезд', inp('check_in', { type: 'date', value: s.check_in, disabled: inHouse || null })),
      field('Выезд', inp('check_out', { type: 'date', value: s.check_out, min: addDays(CAT.today, 1) })),
      field('Тип номера', sel('room_type_id', CAT.room_types.filter(t => t.active).map(t => [t.id, t.name]), s.room_type_id, { disabled: inHouse || null })),
      field('Гостей', inp('guests', { type: 'number', min: 1, max: 20, value: s.guests })),
      field('Имя гостя', inp('name', { value: s.guest_name })), field('Телефон', inp('phone', { value: s.phone || '' })), field('E-mail', inp('email', { value: s.email || '' })),
      field('Пожелания', h('textarea', { name: 'notes', rows: 2 }, s.notes || ''), 'wide'),
      h('p', { class: 'wide empty' }, inHouse ? 'Гость заселён: можно продлить или сократить проживание. Свободные ночи проверяются заново.' : 'Все ночи проверяются заново. Если изменение не проходит, бронь остаётся прежней.')),
    async f => {
      const v = vals(f);
      const r = await POST('hotel/stays/' + s.id + '/amend', { check_in: inHouse ? s.check_in : v.check_in, check_out: v.check_out, room_type_id: inHouse ? s.room_type_id : +v.room_type_id, guests: +v.guests, notes: v.notes, guest: { name: v.name, phone: v.phone, email: v.email } });
      toast(r.changed ? 'Бронь изменена' + (r.flagged ? ' · спа-записи отмечены для проверки: ' + r.flagged : '') : 'Изменений нет');
      again();
    });
  }

  async function hotelStay(main, p) {
    const s = await GET('hotel/stays/' + p.id);
    const t = CAT.today;
    const acts = [];
    if (s.status === 'confirmed') {
      acts.push(act(s.room_id ? 'Сменить номер' : 'Назначить номер', () => assignDialog(s.id), 'btn'));
      acts.push(statusAction(s.id, 'checkin', 'Заселить', 'btn btn-p'));
      acts.push(act('Изменить', () => amendDialog(s), 'btn'));
      if (s.check_in <= t) acts.push(statusAction(s.id, 'no_show', 'Неявка', 'btn btn-d', 'Отметить неявку? Номер освободится.'));
      acts.push(statusAction(s.id, 'cancel', 'Отменить бронь', 'btn btn-d', 'Отменить бронь ' + s.ref + '? Ночи освободятся.'));
    } else if (s.status === 'in_house') {
      acts.push(act('Переселить', () => assignDialog(s.id), 'btn'));
      acts.push(act('Продлить или изменить выезд', () => amendDialog(s), 'btn'));
      acts.push(statusAction(s.id, 'checkout', 'Выселить', 'btn btn-p'));
    }
    if (['confirmed', 'in_house'].includes(s.status)) {
      acts.push(act('Новая ссылка для гостя', async () => {
        if (!await ask('Создать новую личную ссылку? Старая перестанет работать.')) return;
        const r = await POST('hotel/stays/' + s.id + '/link');
        const link = SITE + 'my-booking.html#t=' + encodeURIComponent(r.token);
        dialog('Личная ссылка для ' + s.ref, [h('p', {}, 'Передайте гостю (SMS, мессенджер, e-mail). Ссылка показывается один раз.'), field('Ссылка', inp('l', { value: link, readonly: true }), 'wide')], null);
      }, 'btn'));
      acts.push(h('a', { class: 'btn', href: '#/hotel/amenities?stay=' + s.id }, 'Удобства для гостя'));
    }
    put(main, 
      top('Бронь ' + s.ref, s.guest_name, [badge(STAY, s.status)]),
      h('div', { class: 'card' }, h('div', { class: 'tools' }, acts.length ? acts : h('p', { class: 'empty' }, 'Бронь закрыта: действий нет.'))),
      s.flags_list.length ? flagsCard(s.flags_list.map(f => Object.assign({ ref: s.ref }, f))) : null,
      roomGuestsCard(s),
      h('div', { class: 'grid2' },
        card('Проживание', null, kv([['Статус', badge(STAY, s.status)], ['Тип', s.type_name], ['Номер', roomCell(s)], ['Заезд', fmtLong(s.check_in)], ['Выезд', fmtLong(s.check_out)],
          ['Ночей', nightsBetween(s.check_in, s.check_out)], ['Гостей', s.guests], ['Источник', SRC[s.source]], ['Создана', fmtTS(s.created_at)], ['Пожелания', s.notes]])),
        card('Контакт брони', null, kv([['Имя', s.guest_name], ['Телефон', s.phone], ['E-mail', s.email]]), h('p', { class: 'empty', style: 'margin-top:8px' }, 'Тот, кто бронировал. Кто живёт в номере — в разделе «Гости в номере».'))),
      card('Спа-записи гостей номера', s.spa.length, table([
        { t: 'Дата', v: a => fmtD(a.date) }, { t: 'Время', v: a => a.time + '–' + a.end_time }, { t: 'Гость', v: a => a.guest_name }, { t: 'Процедура', v: a => a.treatment }, { t: 'Статус', v: a => badge(APPT, a.status) },
      ], s.spa, 'Связанных записей в спа нет. Спа-ресепшн может связать запись с этой бронью.')),
      card('Удобства', s.amenities.length, table([
        { t: 'Дата', v: b => fmtD(b.date) }, { t: 'Время', v: b => b.time }, { t: 'Где', v: b => b.facility }, { t: 'Чел.', v: b => b.party, num: true }, { t: 'Статус', v: b => badge(AMEN, b.status) },
      ], s.amenities, 'Броней удобств нет')),
      card('История изменений', s.history.length, table([
        { t: 'Когда', v: x => fmtTS(x.at) }, { t: 'Кто', v: x => x.actor }, { t: 'Действие', v: x => x.action }, { t: 'Подробности', v: x => h('small', { class: 'mono' }, (x.details || '').slice(0, 220)) },
      ], s.history)));
  }

  // ---------------------------------------------------------------- guests in the room, passport photos
  const regBadge = (n, of) => h('span', { class: 'b ' + (n >= of ? 'b-ok' : 'b-warn') }, n + ' из ' + of + ' ' + (of === 1 ? 'гостя' : 'гостей') + ' зарегистрировано');
  const PASS_MAX = 8 * 1024 * 1024;
  const regInputs = (g, withContact, nameLocked) => [
    field('Имя и фамилия (как в паспорте)' + (nameLocked ? '' : ' *'), inp('name', { value: g.name || '', readonly: nameLocked || null, autocomplete: 'off' }), 'wide'),
    field('Дата рождения', inp('birth_date', { type: 'date', value: g.birth_date || '', max: CAT.today })),
    field('Гражданство', inp('nationality', { value: g.nationality || '' })),
    field('Номер документа', inp('doc_number', { value: g.doc_number || '', autocomplete: 'off' })),
    withContact ? field('Телефон (необязательно)', inp('phone', { type: 'tel', value: g.phone || '' })) : null,
    withContact ? field('E-mail (необязательно)', inp('email', { type: 'email', value: g.email || '' })) : null,
  ];
  const regValues = f => { const v = vals(f); return { name: v.name, birth_date: v.birth_date, nationality: v.nationality, doc_number: v.doc_number, phone: v.phone, email: v.email }; };

  function roomGuestsCard(s) {
    const live = !['cancelled', 'no_show'].includes(s.status);
    const reg = s.registration, byPos = {};
    s.occupants.forEach(o => { byPos[o.position] = o; });
    const places = Math.max(s.guests, ...s.occupants.map(o => o.position), 0);
    const bookerIn = s.occupants.some(o => o.is_booker);
    const entries = [];
    for (let pos = 1; pos <= places; pos++) {
      const o = byPos[pos];
      if (o) {
        entries.push(h('div', { class: 'occ' },
          h('div', { class: 'occ__head' }, h('b', {}, 'Гость ' + pos + ': ', o.name), ' ', o.is_booker ? h('span', { class: 'b b-info' }, 'бронирующий') : null, ' ', h('span', { class: 'b b-ok' }, 'зарегистрирован'),
            ' ', o.has_passport ? h('span', { class: 'b b-ok' }, 'фото паспорта есть') : h('span', { class: 'b b-dim' }, 'без фото паспорта')),
          kv([['Дата рождения', o.birth_date ? fmtLong(o.birth_date) : ''], ['Гражданство', o.nationality], ['Документ', o.doc_number],
            o.is_booker ? null : ['Контакты', [o.phone, o.email].filter(Boolean).join(' · ')], o.has_passport ? ['Фото обновлено', fmtTS(o.passport_updated_at)] : null]),
          live ? h('div', { class: 'tools', style: 'margin-top:10px' },
            act(o.has_passport ? 'Заменить фото паспорта' : 'Загрузить фото паспорта', () => passportDialog(o), 'btn btn-s btn-p'),
            o.has_passport ? act('Посмотреть фото', () => passportPreview(o)) : null,
            act('Изменить данные', () => editOccupant(s, o)),
            act('Убрать из номера', async () => {
              if (!await ask('Убрать ' + o.name + ' из регистрации этого номера? Профиль гостя и его спа-записи сохранятся.')) return;
              await POST('hotel/occupants/' + o.id + '/remove'); toast('Регистрация снята'); again();
            }, 'btn btn-s btn-d')) : null));
      } else {
        const asBooker = pos === 1 && !bookerIn;
        entries.push(h('div', { class: 'occ occ--empty' },
          h('div', { class: 'occ__head' }, h('b', {}, 'Гость ' + pos + ': '), h('span', { class: 'b b-warn' }, 'не зарегистрирован')),
          live ? h('div', { class: 'tools', style: 'margin-top:8px' },
            asBooker ? act('Зарегистрировать ' + s.booker.name + ' (из брони)', () => addOccupant(s, pos, s.booker), 'btn btn-s btn-p') : null,
            act(asBooker ? 'Живёт другой человек' : 'Ввести данные гостя', () => addOccupant(s, pos, null), asBooker ? 'btn btn-s' : 'btn btn-s btn-p'),
            act('Выбрать существующего гостя', () => pickExisting(s, pos))) : null));
      }
    }
    return card('Гости в номере' + (s.room_number ? ' ' + s.room_number : ''), null,
      h('p', {}, regBadge(reg.registered, reg.required), ' ', reg.complete ? null : h('span', { class: 'empty' }, 'Можно сохранить часть и дописать позже.')),
      entries,
      h('p', { class: 'empty', style: 'margin-top:10px' }, 'Гостей в брони: ' + s.guests + '. Если в номере живёт другое число людей, измените «Гостей» в брони: лишний гость не добавляется.'));
  }
  function addOccupant(s, pos, booker) {
    const body = h('div', { class: 'form' }, regInputs(booker || {}, !booker, !!booker),
      booker ? h('p', { class: 'wide empty' }, 'Имя и контакты берутся из брони и остаются контактом брони.') : h('p', { class: 'wide empty' }, 'Второму гостю не нужны свой вход, своя бронь или e-mail.'));
    dialog('Гость ' + pos + ' в номере ' + (s.room_number || '') + ' · ' + s.ref, body, async f => {
      const g = regValues(f);
      const r = await POST('hotel/stays/' + s.id + '/occupants', booker ? { guest_id: booker.id, position: pos, guest: g } : { position: pos, guest: g });
      toast('Сохранено: ' + r.registration.registered + ' из ' + r.registration.required + ' гостей зарегистрировано');
      again();
    }, 'Сохранить регистрацию');
  }
  function editOccupant(s, o) {
    dialog('Данные гостя: ' + o.name, h('div', { class: 'form' }, regInputs(o, !o.is_booker, o.is_booker)), async f => {
      const r = await POST('hotel/occupants/' + o.id, { guest: regValues(f) });
      toast(r.changed.length ? 'Данные гостя сохранены' : 'Изменений нет');
      again();
    });
  }
  function pickExisting(s, pos) {
    const input = inp('gq', { type: 'search', placeholder: 'Имя, телефон или номер документа', 'aria-label': 'Найти гостя' });
    const out = h('div', { class: 'tools', style: 'margin-top:8px' });
    const go = h('button', { type: 'button', class: 'btn btn-s' }, 'Найти');
    let d;
    go.addEventListener('click', async () => {
      const rows = await GET('hotel/guests?q=' + encodeURIComponent(input.value.trim())).catch(e => { fail(e); return []; });
      out.replaceChildren(...(rows.length ? rows.map(g => h('button', { type: 'button', class: 'btn btn-s', onclick: async () => {
        try {
          const r = await POST('hotel/stays/' + s.id + '/occupants', { guest_id: g.id, position: pos });
          toast('Сохранено: ' + r.registration.registered + ' из ' + r.registration.required + ' гостей зарегистрировано'); d.close(); again();
        } catch (e) { out.replaceChildren(errBox(e)); }
      } }, g.name + (g.birth_date ? ' · ' + g.birth_date : '') + (g.doc_number ? ' · ' + g.doc_number : '') + (g.phone ? ' · ' + g.phone : ''))) : [h('span', { class: 'empty' }, 'Не найдено')]));
    });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go.click(); } });
    d = dialog('Гость ' + pos + ': выбрать из профилей', [h('div', { class: 'search' }, input, go), out], null);
  }
  // Room photo for online booking: choose a file, compare old and new, confirm, then it is uploaded.
  // Guests see it only after the text is published (the usual draft -> publish step).
  function photoPicker(current) {
    const hidden = h('input', { type: 'hidden', name: 'photo', value: current || '' });
    const img = h('img', { class: 'preview-img', alt: 'Фото номера сейчас', src: current ? SITE + current : '' });
    const file = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', hidden: true });
    const pick = h('button', { type: 'button', class: 'btn', onclick: () => file.click() }, current ? 'Заменить фото…' : 'Загрузить фото…');
    const box = h('div', { 'aria-live': 'polite' });
    const fig = (label, src) => h('figure', { class: 'photo-pair__item' }, src ? h('img', { src, alt: label }) : h('div', { class: 'photo-pair__none' }, 'нет фото'), h('figcaption', {}, label));
    file.addEventListener('change', () => {
      const fl = file.files[0];
      if (!fl) return;
      if (fl.size > PASS_MAX) { box.replaceChildren(errBox({ message: 'Файл больше 8 МБ. Уменьшите фото и выберите снова.' })); file.value = ''; return; }
      const url = URL.createObjectURL(fl);
      const done = () => { URL.revokeObjectURL(url); file.value = ''; };
      const no = h('button', { type: 'button', class: 'btn', onclick: () => { box.replaceChildren(); done(); pick.focus(); } }, 'Отмена');
      const yes = h('button', { type: 'button', class: 'btn btn-p', onclick: async () => {
        yes.disabled = no.disabled = true; yes.textContent = 'Загружаем…';
        let r, d = {};
        try {
          r = await fetch(API + 'admin/photos', { method: 'POST', credentials: 'same-origin', headers: { 'X-ZL': '1', 'Content-Type': fl.type && fl.type.startsWith('image/') ? fl.type : 'application/octet-stream' }, body: fl });
          d = await r.json().catch(() => ({}));
        } catch (e) { r = null; }
        done();
        if (!r || !r.ok) { box.replaceChildren(errBox(Object.assign({ message: r ? 'Фото не загружено.' : 'Нет связи с сервером: фото не загружено.' }, d))); return; }
        hidden.value = d.path; current = d.path; img.src = SITE + d.path; pick.textContent = 'Заменить фото…';
        box.replaceChildren(h('p', { class: 'photo-note' }, 'Фото заменено в черновике. Нажмите «Сохранить черновик» или «Опубликовать», чтобы применить его.'));
      } }, 'Да, заменить фото');
      box.replaceChildren(h('div', { class: 'photo-confirm', role: 'group', 'aria-label': 'Подтвердите замену фото' },
        h('p', {}, h('b', {}, current ? 'Заменить фото этого номера?' : 'Поставить это фото для номера?')),
        h('div', { class: 'photo-pair' }, fig('Сейчас', current ? SITE + current : null), fig('Новое: ' + fl.name, url)),
        h('p', { class: 'empty' }, 'Гости увидят новое фото только после «Опубликовать».'),
        h('div', { class: 'photo-actions' }, yes, no)));
      yes.focus();
    });
    return h('div', { class: 'wide photo-field' }, h('p', { class: 'photo-field__label' }, 'Фото номера в онлайн-бронировании'), hidden, img,
      h('p', { class: 'empty' }, 'JPEG, PNG или WebP, до 8 МБ. Лучше горизонтальное фото.'), h('div', { class: 'photo-actions' }, pick, file), box);
  }
  function passportDialog(o) {
    const file = inp('file', { type: 'file', accept: 'image/jpeg,image/png,image/webp', capture: 'environment', required: true });
    dialog((o.has_passport ? 'Заменить фото паспорта: ' : 'Фото паспорта: ') + o.name, [
      h('p', {}, 'Гость: ', h('b', {}, o.name), o.doc_number ? ' · документ ' + o.doc_number : ''),
      field('Фото страницы паспорта', file, 'wide'),
      h('p', { class: 'empty' }, 'Форматы: JPEG, PNG или WebP (обычные фото с телефона). До 8 МБ. Фото видно только ресепшену отеля и управляющему.'),
      o.has_passport ? h('p', { class: 'empty' }, 'Новое фото заменит прежнее фото только этого гостя.') : null,
    ], async (f, msg) => {
      const fl = file.files[0];
      if (!fl) { msg.replaceChildren(errBox({ message: 'Выберите файл с фото паспорта.' })); return false; }
      if (fl.size > PASS_MAX) { msg.replaceChildren(errBox({ message: 'Файл больше 8 МБ. Уменьшите фото или сфотографируйте страницу заново.' })); return false; }
      let r;
      try {
        r = await fetch(API + 'hotel/occupants/' + o.id + '/passport', { method: 'POST', credentials: 'same-origin', headers: { 'X-ZL': '1', 'Content-Type': fl.type && fl.type.startsWith('image/') ? fl.type : 'application/octet-stream' }, body: fl });
      } catch (e) { msg.replaceChildren(errBox({ message: 'Нет связи с сервером: фото не загружено. Данные гостя не изменились, попробуйте ещё раз.' })); return false; }
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { if (r.status === 401) { ME = null; renderLogin('Сеанс завершён: войдите снова.'); return; } msg.replaceChildren(errBox(Object.assign({ message: 'Фото не загружено.' }, d))); return false; }
      toast((d.replaced ? 'Фото паспорта заменено: ' : 'Фото паспорта загружено: ') + o.name);
      again();
    }, o.has_passport ? 'Заменить фото' : 'Загрузить фото');
  }
  async function passportPreview(o) {
    const r = await fetch(API + 'hotel/occupants/' + o.id + '/passport', { credentials: 'same-origin', cache: 'no-store' });
    if (!r.ok) { fail(await r.json().catch(() => ({ message: 'Фото недоступно' }))); return; }
    const url = URL.createObjectURL(await r.blob());  // shown from memory; no file address ends up in the page
    const d = dialog('Фото паспорта: ' + o.name, [h('img', { src: url, alt: 'Фото паспорта: ' + o.name, style: 'max-width:100%;border-radius:10px' })], null);
    d.addEventListener('close', () => URL.revokeObjectURL(url));
  }

  async function hotelCalendar(main, p, q) {
    const from = q.get('from') || CAT.today;
    const d = await GET('hotel/calendar?from=' + from + '&days=14');
    const nav = n => '#/hotel/calendar?from=' + addDays(from, n);
    const days = d.days;
    const head = h('tr', {}, h('th', { scope: 'col' }, 'Номер'), days.map(x => { const wd = (toUTC(x).getUTCDay() + 6) % 7; return h('th', { scope: 'col', class: wd >= 5 ? 'we' : null }, DAYS[wd], h('br'), x.slice(8) + '.' + x.slice(5, 7)); }));
    const rows = [];
    for (const ty of d.types) {
      rows.push(h('tr', {}, h('td', { class: 'type' }, ty.name), days.map(x => { const n = d.free[ty.id][x]; return h('td', { class: 'type' }, h('span', { class: 'free' + (n <= 0 ? ' zero' : '') }, n <= 0 ? 'нет' : n + ' св.')); })));
      const unassigned = d.stays.filter(s => s.room_type_id === ty.id && !s.room_id && s.status !== 'checked_out');
      if (unassigned.length) rows.push(h('tr', {}, h('td', { class: 'rm' }, h('small', {}, 'без номера')), h('td', { colspan: days.length, style: 'text-align:left;padding:4px 8px' }, unassigned.map(s => [h('a', { href: '#/hotel/stay/' + s.id, class: 'b b-warn' }, s.ref + ' · ' + s.guest_name + ' · ' + fmtD(s.check_in) + '–' + fmtD(s.check_out)), ' ']))));
      for (const rm of d.rooms.filter(r => r.room_type_id === ty.id)) {
        rows.push(h('tr', {}, h('td', { class: 'rm' }, rm.number, rm.clean ? '' : ' ✱'), days.map(x => {
          const s = d.stays.find(st => st.room_id === rm.id && st.check_in <= x && x < st.check_out);
          if (s) {
            const start = s.check_in === x || x === days[0], end = addDays(x, 1) === s.check_out;
            return h('td', {}, h('a', { class: 'st s-' + s.status + (start ? ' start' : '') + (end ? ' end' : ''), href: '#/hotel/stay/' + s.id, title: s.ref + ' ' + s.guest_name + ' (' + STAY[s.status][0] + ')' }, start ? s.ref.slice(3) + ' ' + s.guest_name.split(' ')[0] : ''));
          }
          const b = d.blocks.find(bl => bl.room_id === rm.id && bl.start_date <= x && x < bl.end_date);
          return h('td', {}, b ? h('span', { class: 'blk', title: b.reason || '' }, 'ремонт') : '');
        })));
      }
    }
    put(main, 
      top('Шахматка', fmtD(days[0]) + ' – ' + fmtD(days[days.length - 1]), [h('a', { class: 'btn', href: nav(-7) }, '← неделя'), h('a', { class: 'btn', href: '#/hotel/calendar' }, 'Сегодня'), h('a', { class: 'btn', href: nav(7) }, 'неделя →')]),
      card(null, null, h('div', { class: 'tw' }, h('table', { class: 'cal' }, h('thead', {}, head), h('tbody', {}, rows))),
        h('div', { class: 'legend' }, h('span', {}, h('i', { style: 'background:var(--g600)' }), 'подтверждена'), h('span', {}, h('i', { style: 'background:var(--gold-d)' }), 'проживает'),
          h('span', {}, h('i', { style: 'background:#8A948C' }), 'выехал'), h('span', {}, h('i', { style: 'background:#E9C9C4' }), 'на обслуживании'), h('span', {}, '✱ нужна уборка'), h('span', {}, 'Ночь = клетка; день выезда свободен для нового гостя.'))));
  }

  function blockDialog(room) {
    dialog('Блокировка номера ' + room.number, h('div', { class: 'form' },
      field('С (первая ночь)', inp('start_date', { type: 'date', value: CAT.today, required: true })),
      field('По (день, когда номер снова доступен)', inp('end_date', { type: 'date', value: addDays(CAT.today, 1), required: true })),
      field('Причина', inp('reason', { placeholder: 'ремонт, сантехника…' }), 'wide')),
    async f => { const r = await POST('hotel/blocks', Object.assign({ room_id: room.id }, vals(f))); toast('Номер заблокирован' + flaggedNote(r)); again(); });
  }
  async function hotelRooms(main) {
    const rooms = await GET('hotel/rooms');
    put(main, top('Номера и уборка', 'Занятость, уборка и обслуживание ведутся отдельно'),
      card(null, rooms.length, table([
        { t: 'Номер', v: r => h('b', {}, r.number) }, { t: 'Тип', v: r => r.type_name },
        { t: 'Занятость', v: r => r.occupied ? [h('span', { class: 'b b-info' }, 'Занят'), ' ', h('a', { href: '#/hotel/stay/' + r.stay.id }, r.stay.name), h('small', {}, ' до ' + fmtD(r.stay.check_out))] : h('span', { class: 'b b-dim' }, 'Свободен') },
        { t: 'Уборка', v: r => r.clean ? h('span', { class: 'b b-ok' }, 'Чистый') : h('span', { class: 'b b-warn' }, 'Нужна уборка') },
        { t: 'Обслуживание', v: r => r.blocks.length ? r.blocks.map(b => h('div', {}, h('span', { class: 'b b-no' }, fmtD(b.start_date) + ' – ' + fmtD(b.end_date)), ' ', b.reason || '', ' ',
          act('Снять', async () => { await POST('hotel/blocks/' + b.id + '/remove'); toast('Блокировка снята'); again(); }, 'btn btn-s'))) : '—' },
        { t: 'Следующий заезд', v: r => r.next ? r.next.ref + ' · ' + fmtD(r.next.check_in) : '—' },
        { t: 'Действия', v: r => h('div', { class: 'acts' },
          r.clean ? act('Нужна уборка', async () => { await POST('hotel/rooms/' + r.id + '/clean', { clean: false }); again(); }) : act('Убрано', async () => { await POST('hotel/rooms/' + r.id + '/clean', { clean: true }); toast('Номер ' + r.number + ' готов'); again(); }, 'btn btn-s btn-p'),
          act('Блок на даты', () => blockDialog(r))) },
      ], rooms, 'Номеров нет: управляющий добавляет их в разделе «Каталог и правила».')));
  }

  async function hotelAmenities(main, p, q) {
    const date = q.get('date') || CAT.today, stayId = q.get('stay');
    const d = await GET('hotel/amenities?date=' + date + (stayId ? '&stay_id=' + stayId : ''));
    const go = (patch) => { const n = new URLSearchParams(q); Object.entries(patch).forEach(([k, v]) => (v ? n.set(k, v) : n.delete(k))); location.hash = '#/hotel/amenities?' + n; };
    const dateIn = inp('date', { type: 'date', value: date, 'aria-label': 'Дата' });
    dateIn.addEventListener('change', () => go({ date: dateIn.value }));
    const finder = inp('q', { type: 'search', placeholder: 'Найти гостя: ZR-…, имя', 'aria-label': 'Найти бронь гостя' });
    const found = h('div', { class: 'tools', style: 'margin-top:8px' });
    const ff = h('form', { class: 'search', role: 'search' }, finder, h('button', { class: 'btn btn-p', type: 'submit' }, 'Найти'));
    ff.addEventListener('submit', async e => {
      e.preventDefault();
      const rows = await GET('hotel/search?q=' + encodeURIComponent(finder.value.trim())).catch(err => { fail(err); return []; });
      found.replaceChildren(...(rows.length ? rows.filter(s => ['confirmed', 'in_house'].includes(s.status)).map(s => h('button', { type: 'button', class: 'btn btn-s', onclick: () => go({ stay: s.id }) }, s.ref + ' · ' + s.guest_name + ' · ' + STAY[s.status][0])) : [h('p', { class: 'empty' }, 'Активных броней не найдено')]));
    });
    const s = d.stay;
    const stayCard = s ? card('Гость: ' + s.guest_name, null, kv([['Бронь', stayLink(s)], ['Статус', badge(STAY, s.status)], ['Номер', s.room_number || '—'], ['Проживание', fmtD(s.check_in) + ' – ' + fmtD(s.check_out)], ['Гостей', s.guests]]),
      h('div', { class: 'formbar' }, h('a', { class: 'btn btn-s', href: '#/hotel/stay/' + s.id }, 'Открыть бронь (спа-записи гостя)'), h('button', { type: 'button', class: 'btn btn-s', onclick: () => go({ stay: '' }) }, 'Другой гость')))
      : card('Гость', null, h('p', { class: 'empty' }, 'Выберите гостя, чтобы проверить право доступа, забронировать сеанс или отметить вход.'), ff, found);
    const cards = d.facilities.filter(f => f.active).map(f => {
      const elig = f.eligibility;
      const okFor = elig === 'ok';
      const partyIn = () => inp('party', { type: 'number', min: 1, max: 20, value: s ? s.guests : 1, style: 'width:64px', 'aria-label': 'Человек' });
      const parts = [
        h('p', {}, h('span', { class: 'b b-info' }, MODE[f.mode]), ' ', f.mode === 'shared' ? h('span', { class: 'b b-dim' }, 'до ' + f.capacity + ' чел., сеанс ' + f.session_min + ' мин') : f.mode === 'exclusive' ? h('span', { class: 'b b-dim' }, 'сеанс ' + f.session_min + ' мин') : null,
          ' ', f.included ? h('span', { class: 'b b-ok' }, 'включено в проживание') : h('span', { class: 'b b-warn' }, 'не включено'), ' ', f.guests_only ? h('span', { class: 'b b-dim' }, 'только гости отеля') : null),
        h('p', {}, 'Часы ', fmtD(date), ': ', h('b', {}, f.hours ? f.hours[0] + '–' + f.hours[1] : 'закрыто'), f.closures.map(c => [' ', h('span', { class: 'b b-no' }, 'закрыто ' + c.from + '–' + c.to + (c.reason ? ' (' + c.reason + ')' : ''))])),
        s ? h('p', {}, 'Право доступа: ', okFor ? h('span', { class: 'b b-ok' }, 'есть') : h('span', { class: 'b b-no' }, elig)) : null,
      ];
      if (f.mode === 'open') {
        parts.push(h('p', {}, 'Входов за день: ' + f.entries.n + ' (человек: ' + f.entries.people + ')'));
        if (s && date === CAT.today) {
          const pi = partyIn();
          parts.push(h('div', { class: 'tools' }, pi, act('Отметить вход', async () => { await POST('hotel/amenity-entries', { facility_id: f.id, stay_id: s.id, party: +pi.value }); toast('Вход отмечен: ' + f.name); again(); }, 'btn btn-s btn-p')));
        }
      } else if (f.sessions.length) {
        parts.push(table([
          { t: 'Сеанс', v: x => x.time + '–' + x.end_time }, { t: 'Занято', v: x => f.mode === 'shared' ? x.used + ' / ' + x.capacity : (x.remaining ? 'свободно' : 'занято'), num: true },
          { t: 'Осталось', v: x => h('span', { class: 'b ' + (x.remaining ? 'b-ok' : 'b-no') }, x.remaining ? (f.mode === 'shared' ? x.remaining + ' мест' : 'свободно') : 'мест нет') },
          { t: '', v: x => (s && okFor && x.remaining) ? (() => { const pi = partyIn(); return h('div', { class: 'acts' }, f.mode === 'shared' ? pi : null, act('Бронь сеанса', async () => { await POST('hotel/amenity-bookings', { facility_id: f.id, stay_id: s.id, date, start_min: x.start_min, party: f.mode === 'shared' ? +pi.value : s.guests }, key()); toast('Сеанс ' + x.time + ' забронирован'); again(); }, 'btn btn-s btn-p')); })() : '' },
        ], f.sessions));
      } else if (f.mode !== 'none') parts.push(h('p', { class: 'empty' }, 'В этот день сеансов нет'));
      if (f.bookings.length) {
        parts.push(h('h3', {}, 'Брони на ' + fmtD(date)), table([
          { t: 'Время', v: b => b.time }, { t: 'Гость', v: b => [b.guest_name, b.stay_ref ? h('small', {}, ' ' + b.stay_ref) : null] }, { t: 'Чел.', v: b => b.party, num: true }, { t: 'Статус', v: b => badge(AMEN, b.status) },
          { t: '', v: b => b.status === 'booked' ? h('div', { class: 'acts' }, date === CAT.today ? act('Вход', async () => { await POST('hotel/amenity-entries', { facility_id: f.id, booking_id: b.id }); toast('Вход отмечен'); again(); }, 'btn btn-s btn-p') : null,
            act('Отменить', async () => { await POST('hotel/amenity-bookings/' + b.id + '/cancel'); toast('Бронь сеанса отменена'); again(); }, 'btn btn-s btn-d')) : '' },
        ], f.bookings));
      }
      return h('section', { class: 'card' }, h('h2', {}, f.name), parts);
    });
    put(main, top('Удобства', 'Бассейны, сауна, фитнес: право доступа, сеансы и входы', [dateIn]), stayCard, h('div', { class: 'amen' }, cards));
  }

  // ================================================================ SPA
  const apptLink = a => h('a', { href: '#/spa/appt/' + a.id, class: 'mono' }, a.ref);
  const apptStatusActs = a => h('div', { class: 'acts' },
    a.status === 'booked' && a.date <= CAT.today ? act('Пришёл', () => setAppt(a, 'arrived'), 'btn btn-s btn-p') : null,
    ['booked', 'arrived'].includes(a.status) && a.date <= CAT.today ? act('Завершено', () => setAppt(a, 'completed')) : null,
    a.status === 'booked' && a.date <= CAT.today ? act('Не пришёл', () => setAppt(a, 'no_show'), 'btn btn-s btn-d') : null,
    a.status === 'booked' ? h('a', { class: 'btn btn-s', href: '#/spa/appt/' + a.id + '?move=1' }, 'Перенести') : null);
  async function setAppt(a, status) {
    if (status === 'cancelled' && !await ask('Отменить запись ' + a.ref + '? Время освободится.')) return;
    await POST('spa/appointments/' + a.id + '/status', { status });
    toast(a.ref + ': ' + APPT[status][0]);
    again();
  }
  async function spaToday(main) {
    const d = await GET('spa/day?date=' + CAT.today);
    const list = d.appointments.filter(a => a.status !== 'cancelled');
    put(main, 
      top('Спа сегодня', fmtLong(d.date) + (d.hours ? ' · спа ' + d.hours[0] + '–' + d.hours[1] : ' · спа закрыт'), [h('a', { class: 'btn btn-p', href: '#/spa/new' }, '+ Записать гостя'), h('a', { class: 'btn', href: '#/spa/calendar' }, 'Календарь')]),
      h('div', { class: 'stats' }, stat(list.length, 'записи'), stat(list.filter(a => a.status === 'arrived').length, 'сейчас в спа'), stat(list.filter(a => a.status === 'completed').length, 'завершено'), stat(d.appointments.filter(a => a.status === 'cancelled').length, 'отменено')),
      flagsCard(d.flags),
      card('Записи', list.length, table([
        { t: 'Время', v: a => h('b', {}, a.time + '–' + a.end_time) }, { t: 'Запись', v: apptLink }, { t: 'Процедура', v: a => a.treatment },
        { t: 'Гость', v: a => [a.guest_name, h('br'), h('small', {}, a.phone || a.email || '')] }, { t: 'Мастер', v: a => [a.therapist, a.therapist2 ? ' + ' + a.therapist2 : ''] },
        { t: 'Кабинет', v: a => a.room }, { t: 'Отель', v: a => a.stay_ref ? h('span', { class: 'b b-info' }, a.stay_ref) : h('span', { class: 'b b-dim' }, 'гость города') },
        { t: 'Статус', v: a => [badge(APPT, a.status), a.flags ? h('span', { class: 'b b-warn' }, 'проверить') : null] }, { t: 'Действия', v: apptStatusActs },
      ], list, 'Сегодня записей нет')));
  }

  async function spaCalendar(main, p, q) {
    const date = q.get('date') || CAT.today, by = q.get('by') === 'room' ? 'room' : 'therapist';
    const d = await GET('spa/day?date=' + date);
    const link = (patch) => { const n = new URLSearchParams({ date, by }); Object.entries(patch).forEach(([k, v]) => n.set(k, v)); return '#/spa/calendar?' + n; };
    const appts = d.appointments.filter(a => a.status !== 'cancelled');
    let start = d.hours ? toMin(d.hours[0]) : 9 * 60, end = d.hours ? toMin(d.hours[1]) : 21 * 60;
    d.therapists.forEach(t => t.shifts.forEach(s => { start = Math.min(start, toMin(s.start)); end = Math.max(end, toMin(s.end)); }));
    appts.forEach(a => { start = Math.min(start, a.start_min); end = Math.max(end, a.busy_end_min); });
    start = Math.floor(start / 60) * 60; end = Math.ceil(end / 60) * 60;
    const PX = 1.4, top0 = m => (m - start) * PX;
    const cols = by === 'therapist' ? d.therapists.map(t => ({ id: t.id, name: t.name, t })) : d.rooms.map(r => ({ id: r.id, name: r.name + ' (' + r.kind + ')', r }));
    const height = (end - start) * PX;
    const timeCol = h('div', { style: 'position:relative;height:' + height + 'px' }, Array.from({ length: (end - start) / 30 + 1 }, (_, i) => h('div', { class: 'sg-time', style: 'position:absolute;top:' + (i * 30 * PX) + 'px;left:0;right:0' }, hm(start + i * 30))));
    const colEls = cols.map(c => {
      const el = h('div', { class: 'sg-col', style: 'height:' + height + 'px' });
      for (let m = start; m <= end; m += 60) el.append(h('div', { class: 'line', style: 'top:' + top0(m) + 'px' }));
      const off = (a, b, label) => el.append(h('div', { class: 'off', style: `top:${top0(a)}px;height:${(b - a) * PX}px` }, h('span', {}, label)));
      if (c.t) {
        const sh = c.t.shifts;
        if (!sh.length) off(start, end, 'нет смены');
        else {
          const s0 = toMin(sh[0].start), s1 = toMin(sh[0].end);
          if (s0 > start) off(start, s0, 'вне смены');
          if (s1 < end) off(s1, end, 'вне смены');
          sh.forEach(s => { if (s.break_start) off(toMin(s.break_start), toMin(s.break_end), 'перерыв'); });
        }
        c.t.closures.forEach(x => off(Math.max(start, toMin(x.from)), Math.min(end, toMin(x.to)), 'недоступен' + (x.reason ? ': ' + x.reason : '')));
      } else c.r.closures.forEach(x => off(Math.max(start, toMin(x.from)), Math.min(end, toMin(x.to)), 'закрыт' + (x.reason ? ': ' + x.reason : '')));
      if (d.hours) { if (toMin(d.hours[0]) > start) off(start, toMin(d.hours[0]), 'спа закрыт'); if (toMin(d.hours[1]) < end) off(toMin(d.hours[1]), end, 'спа закрыт'); }
      appts.filter(a => by === 'therapist' ? (a.therapist_id === c.id || a.therapist2_id === c.id) : a.troom_id === c.id).forEach(a => {
        el.append(h('a', { class: 'ap s-' + a.status, href: '#/spa/appt/' + a.id, style: `top:${top0(a.start_min)}px;height:${(a.end_min - a.start_min) * PX - 2}px`, title: a.ref + ' ' + a.guest_name + ' — ' + APPT[a.status][0] },
          h('b', {}, a.time + '–' + a.end_time + ' ' + a.guest_name), a.treatment, ' · ', by === 'therapist' ? a.room : a.therapist, ' · ', APPT[a.status][0]));
        if (a.busy_end_min > a.end_min) el.append(h('div', { class: 'clean', style: `top:${top0(a.end_min)}px;height:${(a.busy_end_min - a.end_min) * PX}px`, title: 'Уборка и подготовка до ' + a.busy_end }));
      });
      return el;
    });
    const grid = h('div', { class: 'sg', style: `grid-template-columns:56px repeat(${cols.length}, minmax(170px,1fr))` },
      h('div', { class: 'sg-head' }, ''), cols.map(c => h('div', { class: 'sg-head' }, c.name)), timeCol, colEls);
    const dateIn = inp('date', { type: 'date', value: date, 'aria-label': 'Дата' });
    dateIn.addEventListener('change', () => { location.hash = link({ date: dateIn.value }); });
    put(main, 
      top('Календарь спа', fmtLong(date) + (d.hours ? ' · спа ' + d.hours[0] + '–' + d.hours[1] : ' · спа закрыт'), [
        h('a', { class: 'btn', href: link({ date: addDays(date, -1) }) }, '←'), dateIn, h('a', { class: 'btn', href: link({ date: addDays(date, 1) }) }, '→'),
        h('a', { class: 'btn' + (by === 'therapist' ? ' btn-p' : ''), href: link({ by: 'therapist' }), 'aria-current': by === 'therapist' ? 'true' : null }, 'По мастерам'),
        h('a', { class: 'btn' + (by === 'room' ? ' btn-p' : ''), href: link({ by: 'room' }), 'aria-current': by === 'room' ? 'true' : null }, 'По кабинетам'),
        h('a', { class: 'btn btn-g', href: '#/spa/new?date=' + date }, '+ Запись')]),
      d.spa_closures.length ? h('div', { class: 'msg msg-info' }, h('p', {}, 'Спа закрыт: ' + d.spa_closures.map(c => c.from + '–' + c.to + (c.reason ? ' (' + c.reason + ')' : '')).join(', '))) : null,
      card(null, null, h('div', { class: 'tw' }, grid), h('div', { class: 'legend' }, h('span', {}, h('i', { style: 'background:var(--g700)' }), 'записан'), h('span', {}, h('i', { style: 'background:var(--gold-d)' }), 'пришёл'),
        h('span', {}, h('i', { style: 'background:#6E7A71' }), 'завершено'), h('span', {}, h('i', { style: 'background:rgba(36,64,47,.25)' }), 'уборка после процедуры (мастер и кабинет заняты)'), h('span', {}, h('i', { style: 'background:#EFECE4' }), 'вне смены / перерыв / закрыто'))));
  }

  async function spaGuests(main) {
    const rows = await GET('spa/in-house');
    put(main, top('Гости отеля', 'Кто сейчас живёт в отеле: каждый гость отдельно. Данные регистрации ведёт ресепшн отеля.'),
      card(null, rows.filter(x => x.registered).length, table([
        { t: 'Номер', v: x => h('b', {}, x.room_number || '—') },
        { t: 'Гость', v: x => x.registered ? [x.name, ' ', x.is_booker ? h('span', { class: 'b b-info' }, 'бронирующий') : h('span', { class: 'b b-dim' }, 'гость ' + x.position)] : h('span', { class: 'b b-warn' }, 'гость ' + x.position + ': ещё не зарегистрирован на ресепшене') },
        { t: 'Бронь', v: x => h('span', { class: 'mono' }, x.ref) }, { t: 'Проживание', v: x => fmtD(x.check_in) + ' – ' + fmtD(x.check_out) },
        { t: '', v: x => x.registered ? h('a', { class: 'btn btn-s btn-p', href: '#/spa/new?stay=' + x.stay_id + '&guest=' + x.guest_id, 'aria-label': 'Назначить процедуру: ' + x.name + ', номер ' + (x.room_number || '') }, 'Назначить процедуру') : '' },
      ], rows, 'Сейчас в отеле никто не живёт')));
  }

  async function spaSearch(main, p, q) {
    const input = inp('q', { type: 'search', placeholder: 'ZS-…, имя или телефон', value: q.get('q') || '', 'aria-label': 'Поиск записи' });
    const out = h('div');
    const form = h('form', { class: 'search', role: 'search' }, input, h('button', { class: 'btn btn-p', type: 'submit' }, 'Найти'));
    async function run() {
      const v = input.value.trim();
      if (v.length < 2) { out.replaceChildren(h('p', { class: 'empty' }, 'Введите номер записи, имя или телефон.')); return; }
      out.replaceChildren(table([
        { t: 'Запись', v: apptLink }, { t: 'Дата', v: a => fmtD(a.date) + ' ' + a.time }, { t: 'Процедура', v: a => a.treatment }, { t: 'Гость', v: a => a.guest_name },
        { t: 'Мастер', v: a => a.therapist }, { t: 'Статус', v: a => badge(APPT, a.status) }, { t: 'Источник', v: a => SRC[a.source] },
      ], await GET('spa/search?q=' + encodeURIComponent(v)), 'Ничего не найдено'));
    }
    form.addEventListener('submit', e => { e.preventDefault(); history.replaceState(null, '', '#/spa/search?q=' + encodeURIComponent(input.value.trim())); run().catch(fail); });
    put(main, top('Поиск записей', null, [h('a', { class: 'btn btn-p', href: '#/spa/new' }, '+ Новая запись')]), card('Поиск', null, form, h('div', { style: 'margin-top:14px' }, out)));
    if (input.value) await run();
    input.focus();
  }

  function treatmentSelect(value) {
    const groups = Object.keys(CATS).map(c => [c, CAT.treatments.filter(t => t.category === c && t.active)]);
    return h('select', { name: 'treatment_id' }, groups.map(([c, list]) => list.length ? h('optgroup', { label: CATS[c] }, list.map(t => h('option', { value: t.id, selected: String(t.id) === String(value) || null }, t.name + ' · ' + t.duration_min + ' мин' + (t.therapists_needed > 1 ? ' · 2 мастера' : '')))) : null));
  }
  // free times; staff may pick the therapist
  function slotPicker(box, onPick) {
    return function render(data) {
      if (!data.slots.length) { box.replaceChildren(h('p', { class: 'empty' }, data.hours ? 'Свободного времени нет. Попробуйте другую дату или мастера.' : 'Спа в этот день закрыт.')); return; }
      box.replaceChildren(h('div', { class: 'slots', role: 'group', 'aria-label': 'Свободное время' }, data.slots.map(s => {
        const b = h('button', { type: 'button', class: 'slot', 'aria-pressed': 'false' }, s.time);
        b.addEventListener('click', () => { box.querySelectorAll('.slot').forEach(o => o.setAttribute('aria-pressed', String(o === b))); onPick(s); });
        return b;
      })));
    };
  }
  async function stayFinder(onPick) {
    const input = inp('sq', { type: 'search', placeholder: 'Бронь отеля: ZR-… или имя', 'aria-label': 'Найти бронь отеля' });
    const res = h('div', { class: 'tools', style: 'margin-top:6px' });
    const b = h('button', { type: 'button', class: 'btn btn-s' }, 'Найти');
    b.addEventListener('click', async () => {
      const rows = await GET('spa/stays?q=' + encodeURIComponent(input.value.trim())).catch(e => { fail(e); return []; });
      res.replaceChildren(...(rows.length ? rows.map(s => h('button', { type: 'button', class: 'btn btn-s', onclick: () => onPick(s) }, s.ref + ' · ' + s.guest_name + ' · ' + fmtD(s.check_in) + '–' + fmtD(s.check_out) + (s.room_number ? ' · №' + s.room_number : ''))) : [h('span', { class: 'empty' }, 'Не найдено')]));
    });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); b.click(); } });
    return h('div', { class: 'wide' }, h('div', { class: 'search' }, input, b), res);
  }

  async function spaNew(main, p, q) {
    let fixed = null;  // the hotel guest chosen from "Гости отеля"
    if (q.get('stay') && q.get('guest')) {
      fixed = (await GET('spa/in-house')).find(x => String(x.stay_id) === q.get('stay') && String(x.guest_id) === q.get('guest'));
      if (!fixed) { put(main, top('Новая запись в спа'), h('div', { class: 'msg msg-no' }, h('p', {}, 'Этот гость больше не числится проживающим. Откройте список «Гости отеля» заново.'))); return; }
    }
    const f = h('form', { class: 'form', novalidate: true },
      field('Процедура', treatmentSelect(q.get('treatment')), 'wide'),
      field('Дата', inp('date', { type: 'date', value: q.get('date') || CAT.today, min: CAT.today })),
      field('Мастер', sel('therapist_id', [['', 'любой свободный']].concat(CAT.therapists.filter(t => t.active).map(t => [t.id, t.name])), '')),
      h('div', { class: 'f' }, h('button', { class: 'btn btn-p', type: 'submit' }, 'Показать время')));
    const slotsBox = h('div'), guestBox = h('div'), msg = h('div', { role: 'alert' });
    let pick = null, idem = null, stay = null;
    async function load() {
      const v = vals(f);
      msg.replaceChildren();
      const data = await GET(`spa/slots?treatment_id=${v.treatment_id}&date=${v.date}` + (v.therapist_id ? '&therapist_id=' + v.therapist_id : ''));
      pick = null;
      slotPicker(slotsBox, s => { pick = s; idem = key(); guest(s, data); })(data);
      guestBox.replaceChildren();
    }
    function guest(s, data) {
      const tr = CAT.treatments.find(t => String(t.id) === vals(f).treatment_id);
      const thSel = sel('therapist_pick', s.free_therapists.map(t => [t.id, t.name]), s.therapists[0]);
      const stayInfo = h('p', { class: 'wide' });
      const g = h('form', { class: 'form', novalidate: true },
        h('p', { class: 'wide' }, h('b', {}, tr.name), ' · ', fmtD(vals(f).date), ' ', s.time, '–', hm(s.start_min + tr.duration_min), ' · уборка ' + tr.cleanup_min + ' мин после'),
        tr.therapists_needed > 1 ? h('p', { class: 'wide empty' }, 'Нужно два мастера: второго система подберёт сама.') : field('Мастер', thSel),
        field('Источник', sel('source', [['phone', 'Телефон'], ['walk_in', 'Без записи (walk-in)']], fixed ? 'walk_in' : 'phone')),
        fixed ? null : h('fieldset', { class: 'wide', style: 'border:1px solid var(--line);border-radius:10px;padding:10px' }, h('legend', {}, 'Гость отеля? (необязательно)'), stayInfo),
        fixed ? null : [field('Имя гостя *', inp('name', { autocomplete: 'off' })), field('Телефон', inp('phone', { type: 'tel' })), field('E-mail', inp('email', { type: 'email' }))],
        field('Заметки', h('textarea', { name: 'notes', rows: 2 }), 'wide'),
        h('div', { class: 'wide formbar' }, h('button', { class: 'btn btn-g', type: 'submit' }, fixed ? 'Записать ' + fixed.name : 'Записать')));
      if (!fixed) stayFinder(st => { stay = st; stayInfo.replaceChildren(h('span', { class: 'b b-info' }, st.ref + ' · ' + st.guest_name), ' ', h('button', { type: 'button', class: 'btn btn-s', onclick: () => { stay = null; stayInfo.replaceChildren(); } }, 'Убрать')); g.elements.name.value = st.guest_name; })
        .then(el => stayInfo.before(el));
      g.addEventListener('submit', async e => {
        e.preventDefault();
        const x = vals(g), b = g.querySelector('[type=submit]');
        b.disabled = true; msg.replaceChildren();
        try {
          const body = { treatment_id: +vals(f).treatment_id, date: vals(f).date, start_min: s.start_min, source: x.source, notes: x.notes,
            therapist_ids: tr.therapists_needed > 1 ? null : [+x.therapist_pick], stay_id: fixed ? fixed.stay_id : stay ? stay.id : null,
            guest_id: fixed ? fixed.guest_id : null, guest: fixed || stay ? null : { name: x.name, phone: x.phone, email: x.email } };
          const r = await POST('spa/appointments', body, idem);
          toast('Записано: ' + r.ref);
          location.hash = '#/spa/appt/' + r.id;
        } catch (err) {
          if (err.status === 0) { msg.replaceChildren(errBox(err)); return; }
          idem = key();
          msg.replaceChildren(errBox(err));
          if (err.alternatives && err.alternatives.length) msg.append(h('div', { class: 'slots' }, err.alternatives.map(a => h('button', { type: 'button', class: 'slot', onclick: () => { f.elements.date.value = a.date; load().catch(fail); } }, fmtD(a.date) + ' ' + a.time))));
        } finally { b.disabled = false; }
      });
      guestBox.replaceChildren(card('Гость и подтверждение', null, g));
    }
    f.addEventListener('submit', e => { e.preventDefault(); load().catch(err => msg.replaceChildren(errBox(err))); });
    put(main, top('Новая запись в спа', 'Время показывается, только если свободны мастер с допуском, кабинет и оборудование (с учётом уборки).'),
      fixed ? card('Гость отеля', null, kv([['Гость', fixed.name], ['Номер', fixed.room_number || '—'], ['Бронь', fixed.ref], ['Проживание', fmtD(fixed.check_in) + ' – ' + fmtD(fixed.check_out)]]),
        h('p', { class: 'empty', style: 'margin-top:8px' }, 'Запись будет на этого гостя и в его профиле: контакты вводить не нужно. Чтобы выбрать другого гостя, вернитесь в «Гости отеля».')) : null,
      card('Процедура и дата', null, f), msg, card('Свободное время', null, slotsBox), guestBox);
    if (q.get('date') || q.get('treatment')) await load();
  }

  async function spaAppt(main, p, q) {
    const a = await GET('spa/appointments/' + p.id);
    const tr = CAT.treatments.find(t => t.id === a.treatment_id) || {};
    const moveBox = h('div');
    function mover() {
      const f = h('form', { class: 'form', novalidate: true },
        field('Новая дата', inp('date', { type: 'date', value: a.date, min: CAT.today })),
        field('Мастер', sel('therapist_id', [['', 'любой свободный']].concat(CAT.therapists.filter(t => t.active).map(t => [t.id, t.name])), a.therapist_id)),
        h('div', { class: 'f' }, h('button', { class: 'btn btn-p', type: 'submit' }, 'Показать время')));
      const box = h('div'), msg = h('div', { role: 'alert' });
      async function load() {
        const v = vals(f);
        const data = await GET(`spa/slots?treatment_id=${a.treatment_id}&date=${v.date}&exclude=${a.id}` + (v.therapist_id ? '&therapist_id=' + v.therapist_id : ''));
        slotPicker(box, async s => {
          msg.replaceChildren();
          try {
            await POST('spa/appointments/' + a.id + '/reschedule', { date: vals(f).date, start_min: s.start_min, therapist_ids: vals(f).therapist_id ? [+vals(f).therapist_id] : null });
            toast('Запись перенесена на ' + fmtD(vals(f).date) + ' ' + s.time);
            location.hash = '#/spa/appt/' + a.id;
          } catch (err) { msg.replaceChildren(errBox(err)); load().catch(fail); }
        })(data);
      }
      f.addEventListener('submit', e => { e.preventDefault(); load().catch(err => msg.replaceChildren(errBox(err))); });
      moveBox.replaceChildren(card('Перенести запись', null, f, msg, h('div', { style: 'margin-top:10px' }, box)));
      load().catch(fail);
      f.elements.date.focus();
    }
    const linkBox = h('div');
    stayFinder(async st => { await POST('spa/appointments/' + a.id + '/link', { stay_id: st.id }).then(() => { toast('Связано с бронью ' + st.ref); again(); }).catch(fail); }).then(el => linkBox.append(el));
    put(main, 
      top('Запись ' + a.ref, a.guest_name, [badge(APPT, a.status)]),
      h('div', { class: 'card' }, h('div', { class: 'tools' },
        apptStatusActs(a), a.status === 'booked' ? act('Перенести здесь', mover, 'btn') : null,
        a.status === 'booked' ? act('Отменить запись', () => setAppt(a, 'cancelled'), 'btn btn-d') : null,
        h('a', { class: 'btn', href: '#/spa/calendar?date=' + a.date }, 'В календаре'))),
      moveBox,
      a.flags_list.length ? flagsCard(a.flags_list.map(f => Object.assign({ ref: a.ref }, f))) : null,
      h('div', { class: 'grid2' },
        card('Процедура', null, kv([['Процедура', a.treatment], ['Дата', fmtLong(a.date)], ['Время', a.time + '–' + a.end_time + ' (местное, UTC+5)'],
          ['Уборка до', a.busy_end + ' (мастер и кабинет заняты)'], ['Мастер', a.therapist + (a.therapist2 ? ' + ' + a.therapist2 : '')], ['Кабинет', a.room], ['Источник', SRC[a.source]], ['Заметки', a.notes]])),
        card('Гость', null, kv([['Имя', a.guest_name], ['Телефон', a.phone], ['E-mail', a.email],
          ['Бронь отеля', a.stay_id ? [h('span', { class: 'b b-info' }, a.stay_ref), ' ', fmtD(a.stay_in) + ' – ' + fmtD(a.stay_out), ' ', act('Отвязать', async () => { await POST('spa/appointments/' + a.id + '/link', { stay_id: null }); toast('Связь снята'); again(); })] : 'нет (гость города)'],
          a.stay_hint && !a.stay_id ? ['Гость указал бронь', a.stay_hint + ' — проверьте и свяжите'] : null]),
          !a.stay_id ? h('div', { style: 'margin-top:12px' }, h('h3', {}, 'Связать с проживанием'), h('p', { class: 'empty' }, 'Проверьте гостя, затем найдите бронь: запись и проживание будут в одном профиле.'), linkBox) : null)),
      card('История изменений', a.history.length, table([
        { t: 'Когда', v: x => fmtTS(x.at) }, { t: 'Кто', v: x => x.actor }, { t: 'Действие', v: x => x.action }, { t: 'Подробности', v: x => h('small', { class: 'mono' }, (x.details || '').slice(0, 220)) },
      ], a.history)));
    if (q.get('move') && a.status === 'booked') mover();
    void tr;
  }

  // ================================================================ MANAGER
  const ENT = {
    room_types: { t: 'Типы номеров', note: 'Названия, описания, фото и цены — в разделе «Тексты и цены на сайте».', f: [['code', 'Код', 'text'], ['max_guests', 'Макс. гостей', 'number'], ['sort', 'Порядок', 'number'], ['active', 'Активен', 'check']] },
    rooms: { t: 'Номера', f: [['number', 'Номер', 'text'], ['room_type_id', 'Тип', 'room_types'], ['notes', 'Заметки', 'text'], ['active', 'Активен', 'check']] },
    facilities: { t: 'Объекты и часы', note: 'Часы работы здесь — те же, что показывает сайт и что учитывает бронирование.', f: [['code', 'Код', 'text'], ['kind', 'Вид', 'kind'], ['mode', 'Правило доступа', 'mode'], ['capacity', 'Вместимость сеанса', 'number'], ['session_min', 'Сеанс, мин', 'number'], ['guests_only', 'Только гости отеля', 'check'], ['included', 'Включено в проживание', 'check'], ['rules_confirmed', 'Правила доступа проверены — показывать на сайте', 'check'], ['season_from', 'Сезон с (ММ-ДД)', 'text'], ['season_to', 'Сезон по (ММ-ДД)', 'text'], ['sort', 'Порядок', 'number'], ['active', 'Активен', 'check']] },
    treatments: { t: 'Процедуры', note: 'Названия, описания и цены — в разделе «Тексты и цены на сайте».', f: [['code', 'Код', 'text'], ['category', 'Раздел', 'cat'], ['duration_min', 'Длительность, мин', 'number'], ['cleanup_min', 'Уборка после, мин', 'number'], ['therapists_needed', 'Мастеров', 'two'], ['room_kind', 'Тип кабинета', 'text'], ['equipment_id', 'Оборудование', 'equipment'], ['sort', 'Порядок', 'number'], ['active', 'Активна', 'check']] },
    therapists: { t: 'Мастера', f: [['name', 'Имя', 'text'], ['active', 'Работает', 'check']] },
    shifts: { t: 'Смены', note: 'Еженедельные смены. Выходные и отпуска — в «Закрытиях».', f: [['therapist_id', 'Мастер', 'therapists'], ['weekday', 'День', 'weekday'], ['start_min', 'Начало', 'time'], ['end_min', 'Конец', 'time'], ['break_start', 'Перерыв с', 'time'], ['break_end', 'Перерыв до', 'time']] },
    treatment_rooms: { t: 'Кабинеты', note: 'Тип кабинета должен совпадать с «Типом кабинета» процедуры (massage, hammam…).', f: [['name', 'Название', 'text'], ['kind', 'Тип', 'text'], ['active', 'Активен', 'check']] },
    equipment: { t: 'Оборудование', f: [['name', 'Название', 'text'], ['quantity', 'Количество', 'number'], ['active', 'Активно', 'check']] },
    closures: { t: 'Закрытия', note: 'Даты включительно. Пустое время = весь день. Брони, попавшие в закрытие, отмечаются для проверки.', f: [['target', 'Что закрыто', 'target'], ['start_date', 'С даты', 'date'], ['end_date', 'По дату', 'date'], ['start_min', 'С времени', 'time'], ['end_min', 'До времени', 'time'], ['reason', 'Причина', 'text'], ['active', 'Действует', 'check']] },
  };
  async function adminCatalog(main, p) {
    const ent = p.ent;
    const spec = ENT[ent];
    if (!spec) { location.hash = '#/admin/catalog/room_types'; return; }
    const [rows, eq] = await Promise.all([GET('admin/' + ent), GET('admin/equipment')]);
    CAT = await GET('staff/catalog');
    const targets = [].concat(
      CAT.facilities.map(f => ['facility:' + f.id, 'Объект: ' + f.name]), CAT.therapists.map(t => ['therapist:' + t.id, 'Мастер: ' + t.name]),
      CAT.treatment_rooms.map(r => ['troom:' + r.id, 'Кабинет: ' + r.name]), eq.map(e => ['equipment:' + e.id, 'Оборудование: ' + e.name]));
    const opts = {
      room_types: CAT.room_types.map(t => [t.id, t.name]), therapists: CAT.therapists.map(t => [t.id, t.name]), kind: Object.entries(KIND), mode: Object.entries(MODE),
      cat: Object.entries(CATS), two: [[1, '1'], [2, '2']], equipment: [['', 'не нужно']].concat(eq.map(e => [e.id, e.name])), weekday: DAYS.map((d, i) => [i, d]), target: targets,
    };
    const show = (k, type, r) => {
      const v = r[k];
      if (type === 'check') return yes(v);
      if (type === 'target') return (targets.find(x => x[0] === r.target + ':' + r.target_id) || [, r.target + ' #' + r.target_id])[1];
      if (opts[type]) return (opts[type].find(o => String(o[0]) === String(v ?? '')) || [, v ?? '—'])[1];
      return v ?? '—';
    };
    function input(k, label, type, r) {
      const v = r ? r[k] : null;
      if (type === 'check') return field(label, inp(k, { type: 'checkbox', checked: r ? !!v : true }));
      if (type === 'target') return field(label, sel('target', targets, r ? r.target + ':' + r.target_id : ''), 'wide');
      if (opts[type]) return field(label, sel(k, opts[type], v));
      return field(label, inp(k, { type: type === 'number' ? 'number' : type === 'date' ? 'date' : type === 'time' ? 'time' : 'text', value: v ?? '' }));
    }
    function editor(r) {
      dialog((r ? 'Изменить: ' : 'Добавить: ') + spec.t, h('div', { class: 'form' }, spec.f.map(([k, l, t]) => input(k, l, t, r)), !r && ['room_types', 'treatments', 'facilities'].includes(ent) ? field('Название (потом можно перевести)', inp('name', {}), 'wide') : null),
        async f => {
          const v = vals(f);
          if (v.target) { const [tg, id] = v.target.split(':'); v.target = tg; v.target_id = +id; }
          const res = await POST('admin/' + ent + (r ? '/' + r.id : ''), v);
          toast('Сохранено' + flaggedNote(res));
          CAT = await GET('staff/catalog');
          again();
        });
    }
    const extra = r => {
      const out = [act('Изменить', () => editor(r))];
      if (ent === 'facilities') out.push(act('Часы работы', () => hoursDialog(r)));
      if (ent === 'therapists') out.push(act('Процедуры (допуск)', () => skillsDialog(r)), h('a', { class: 'btn btn-s', href: '#/spa/calendar?by=therapist' }, 'Календарь'));
      if (ent === 'shifts') out.push(act('Удалить', async () => { if (!await ask('Удалить смену?')) return; const res = await POST('admin/shifts/' + r.id + '/delete'); toast('Смена удалена' + flaggedNote(res)); again(); }, 'btn btn-s btn-d'));
      return h('div', { class: 'acts' }, out);
    };
    const cols = [{ t: '#', v: r => r.id, num: true }];
    if (['room_types', 'treatments', 'facilities'].includes(ent)) cols.push({ t: 'Название', v: r => r.name });
    spec.f.forEach(([k, l, t]) => { if (!(ent === 'closures' && k === 'target_id')) cols.push({ t: l, v: r => show(k, t, r) }); });
    cols.push({ t: '', v: extra });
    put(main, 
      top('Каталог и правила', spec.note, [act('+ Добавить', () => editor(null), 'btn btn-p')]),
      h('nav', { class: 'tabs', 'aria-label': 'Разделы каталога' }, Object.entries(ENT).map(([k, s]) => h('a', { href: '#/admin/catalog/' + k, 'aria-current': k === ent ? 'page' : null }, s.t))),
      card(spec.t, rows.length, table(cols, rows)));
  }
  async function hoursDialog(f) {
    const days = await GET('admin/hours/' + f.id);
    dialog('Часы работы: ' + f.name, h('div', {}, h('p', { class: 'empty' }, 'Пустые поля = в этот день закрыто. Закрытие 00:00 = до полуночи. Изменения сразу видны на сайте; брони вне новых часов будут отмечены.'),
      days.map((d, i) => h('div', { class: 'form', style: 'margin-bottom:6px' }, h('div', { class: 'f' }, h('b', {}, DAYS[i])),
        field('Открытие', inp('open' + i, { type: 'time', value: d.open || '' })), field('Закрытие', inp('close' + i, { type: 'time', value: d.close === '24:00' ? '00:00' : d.close || '' }))))),
    async form => {
      const v = vals(form);
      const res = await POST('admin/hours/' + f.id, { days: DAYS.map((_, i) => (v['open' + i] || v['close' + i]) ? { open: v['open' + i], close: v['close' + i] === '00:00' ? '24:00' : v['close' + i] } : null) });
      toast('Часы сохранены' + flaggedNote(res));
      again();
    });
  }
  async function skillsDialog(t) {
    const have = new Set(await GET('admin/skills/' + t.id));
    dialog('Процедуры мастера: ' + t.name, h('div', {}, Object.keys(CATS).map(c => h('fieldset', { style: 'border:0;padding:0;margin:0 0 10px' }, h('legend', {}, h('b', {}, CATS[c])),
      CAT.treatments.filter(x => x.category === c).map(x => field(x.name + ' · ' + x.duration_min + ' мин', inp('t' + x.id, { type: 'checkbox', checked: have.has(x.id) })))))),
    async form => {
      const v = vals(form);
      const ids = CAT.treatments.filter(x => v['t' + x.id]).map(x => x.id);
      const res = await POST('admin/skills/' + t.id, { treatment_ids: ids });
      toast('Допуски сохранены' + flaggedNote(res));
    });
  }

  const PREVIEW = { room_types: () => 'book-room.html?preview=1', treatments: it => 'book-spa.html?preview=1&t=' + it.code, facilities: it => (it.code === 'spa' ? 'book-spa.html' : it.code.includes('pool') ? 'pools.html' : it.code === 'gym' ? 'gym.html' : 'dining.html') + '?preview=1', content: () => 'book-room.html?preview=1' };
  async function adminContent(main) {
    const items = await GET('admin/content');
    const KINDN = { room_types: 'Номер', treatments: 'Процедура', facilities: 'Объект', content: 'Правила' };
    function editor(it) {
      const d = JSON.parse(JSON.stringify(it.draft || {}));
      const tri = (label, keyName, area) => h('fieldset', { class: 'wide', style: 'border:1px solid var(--line);border-radius:10px;padding:8px 10px' }, h('legend', {}, label),
        h('div', { class: 'form' }, ['ru', 'en', 'uz'].map(l => field(l.toUpperCase(), area ? h('textarea', { name: keyName + '.' + l, rows: 3 }, (d[keyName] || {})[l] || '') : inp(keyName + '.' + l, { value: (d[keyName] || {})[l] || '' }), area ? 'wide' : ''))));
      const parts = [];
      if (it.kind === 'content') { parts.push(tri('Правила бронирования номеров', 'rooms', true), tri('Правила записи в спа', 'spa', true)); }
      else {
        parts.push(tri('Название', 'name'), tri('Описание', 'desc', true));
        if (it.kind === 'room_types') {
          parts.push(tri('Кровати', 'beds'));
          const am = d.amenities || [];
          parts.push(h('fieldset', { class: 'wide', style: 'border:1px solid var(--line);border-radius:10px;padding:8px 10px' }, h('legend', {}, 'Удобства в номере (по одному в строке, строки совпадают по языкам)'),
            h('div', { class: 'form' }, ['ru', 'en', 'uz'].map(l => field(l.toUpperCase(), h('textarea', { name: 'amen.' + l, rows: 6 }, am.map(a => a[l] || '').join('\n')))))));
          parts.push(photoPicker(d.photo));
        }
        if (it.kind === 'facilities' && it.code === 'spa') parts.push(tri('Инструкция перед визитом (в подтверждении записи)', 'instructions', true));
        if (it.kind !== 'facilities') parts.push(field('Цена, сум (пусто = не показывать)', inp('price', { type: 'number', min: 0, value: d.price ?? '' })));
      }
      function collect(form) {
        const v = vals(form), out = Object.assign({}, d);
        for (const [k, val] of Object.entries(v)) {
          if (k.includes('.') && !k.startsWith('amen.')) { const [a, l] = k.split('.'); out[a] = Object.assign({}, out[a] || {}); out[a][l] = val.trim(); }
        }
        if (it.kind === 'room_types') {
          const rows = ['ru', 'en', 'uz'].map(l => v['amen.' + l].split('\n').map(x => x.trim()));
          const n = Math.max(...rows.map(r => r.filter(Boolean).length));
          out.amenities = Array.from({ length: n }, (_, i) => ({ ru: rows[0][i] || '', en: rows[1][i] || '', uz: rows[2][i] || '' })).filter(a => a.ru || a.en || a.uz);
          out.photo = v.photo.trim() || null;
        }
        if ('price' in v) out.price = v.price === '' ? null : Number(v.price);
        return out;
      }
      const save = form => POST('admin/content/' + it.kind + '/' + it.id, { draft: collect(form) });
      const previewBtn = h('button', { type: 'button', class: 'btn' }, 'Сохранить и открыть предпросмотр');
      const publishBtn = h('button', { type: 'button', class: 'btn btn-g' }, 'Опубликовать');
      const dlg = dialog(KINDN[it.kind] + ': ' + it.name, h('div', { class: 'form' }, parts, h('p', { class: 'wide empty' }, 'Черновик не виден гостям, пока вы его не опубликуете. Предпросмотр открывает настоящую страницу сайта с черновиком (бронирование в нём отключено).')),
        async form => { await save(form); toast('Черновик сохранён'); again(); }, 'Сохранить черновик', [previewBtn, publishBtn]);
      previewBtn.addEventListener('click', async () => { try { await save(dlg.querySelector('form')); window.open(SITE + PREVIEW[it.kind](it), '_blank', 'noopener'); } catch (e) { fail(e); } });
      publishBtn.addEventListener('click', async () => {
        if (!await ask('Опубликовать? Гости увидят изменения сразу.')) return;
        try { await save(dlg.querySelector('form')); await POST('admin/content/' + it.kind + '/' + it.id + '/publish'); toast('Опубликовано'); dlg.close(); again(); } catch (e) { fail(e); }
      });
    }
    put(main, top('Тексты и цены на сайте', 'Черновик → предпросмотр → публикация. Часы работы — в «Каталог и правила → Объекты и часы».'),
      card(null, items.length, table([
        { t: 'Что', v: it => KINDN[it.kind] }, { t: 'Название', v: it => it.name }, { t: 'Код', v: it => h('span', { class: 'mono' }, it.code) },
        { t: 'Цена', v: it => (it.published && it.published.price) ? new Intl.NumberFormat('ru-RU').format(it.published.price) + ' сум' : '—' },
        { t: 'Статус', v: it => it.unpublished ? h('span', { class: 'b b-warn' }, 'есть неопубликованный черновик') : h('span', { class: 'b b-ok' }, 'опубликовано') },
        { t: '', v: it => act('Редактировать', () => editor(it)) },
      ], items)));
  }

  async function adminSettings(main) {
    const s = await GET('admin/settings');
    const L = [['checkin_time', 'Заезд с', 'time'], ['checkout_time', 'Выезд до', 'time'], ['room_change_cutoff_hours', 'Гость может менять/отменять бронь номера до (часов до заезда)', 'number'],
      ['spa_change_cutoff_hours', 'Гость может переносить/отменять спа до (часов до начала)', 'number'], ['spa_online_lead_min', 'Онлайн-запись в спа не раньше чем через (мин)', 'number'],
      ['spa_slot_step_min', 'Шаг времени в спа (мин)', 'number'], ['max_nights', 'Макс. ночей в одной брони', 'number'], ['room_days_ahead', 'Бронь номеров на сайте: дней вперёд', 'number'],
      ['spa_days_ahead', 'Запись в спа на сайте: дней вперёд', 'number'], ['contact_phone', 'Телефон в подтверждениях', 'text'], ['contact_address', 'Адрес в подтверждениях', 'text'], ['contact_instagram', 'Instagram', 'text']];
    const f = h('form', { class: 'form', novalidate: true }, L.map(([k, l, t]) => field(l, inp(k, { type: t, value: s[k] }))), h('div', { class: 'wide formbar' }, h('button', { class: 'btn btn-p', type: 'submit' }, 'Сохранить')));
    const msg = h('div', { role: 'alert' });
    f.addEventListener('submit', async e => { e.preventDefault(); msg.replaceChildren(); try { await POST('admin/settings', vals(f)); toast('Настройки сохранены'); } catch (err) { msg.replaceChildren(errBox(err)); } });
    put(main, top('Настройки бронирования', 'Правила, которые сервер применяет к каждой брони'), msg, card(null, null, f));
  }

  async function adminStaff(main) {
    const rows = await GET('admin/staff');
    const roleSel = v => sel('role', Object.entries(ROLE), v);
    put(main, 
      top('Сотрудники', 'Роли: ресепшн отеля — проживания и удобства; ресепшн спа — записи; управляющий — всё, включая настройки и доступ.', [act('+ Сотрудник', () => dialog('Новый сотрудник', h('div', { class: 'form' },
        field('Логин', inp('username', { autocomplete: 'off' })), field('Имя', inp('name')), field('Роль', roleSel('hotel')), field('Пароль (от 10 символов)', inp('password', { type: 'password', autocomplete: 'new-password' }))),
      async f => { await POST('admin/staff', vals(f)); toast('Сотрудник создан'); again(); }), 'btn btn-p')]),
      card(null, rows.length, table([
        { t: 'Имя', v: r => r.name }, { t: 'Логин', v: r => h('span', { class: 'mono' }, r.username) }, { t: 'Роль', v: r => ROLE[r.role] },
        { t: 'Статус', v: r => yes(r.active, 'активен', 'отключён') }, { t: 'Создан', v: r => fmtTS(r.created_at) },
        { t: '', v: r => act('Изменить', () => dialog('Сотрудник: ' + r.name, h('div', { class: 'form' },
          field('Имя', inp('name', { value: r.name })), field('Роль', roleSel(r.role)), field('Активен', inp('active', { type: 'checkbox', checked: !!r.active })),
          field('Новый пароль (пусто = не менять)', inp('password', { type: 'password', autocomplete: 'new-password' })),
          h('p', { class: 'wide empty' }, 'Отключение и смена роли завершают все сеансы сотрудника сразу.')),
        async f => { const v = vals(f); if (!v.password) delete v.password; await POST('admin/staff/' + r.id, v); toast('Сохранено'); again(); })) },
      ], rows)));
  }

  async function adminReports(main, p, q) {
    const from = q.get('from') || CAT.today.slice(0, 8) + '01', to = q.get('to') || addDays(CAT.today, 14);
    const f = h('form', { class: 'form', novalidate: true }, field('С', inp('from', { type: 'date', value: from })), field('По', inp('to', { type: 'date', value: to })), h('div', { class: 'f' }, h('button', { class: 'btn btn-p', type: 'submit' }, 'Показать')));
    f.addEventListener('submit', e => { e.preventDefault(); const v = vals(f); location.hash = '#/admin/reports?from=' + v.from + '&to=' + v.to; });
    const r = await GET('admin/reports?from=' + from + '&to=' + to);
    const sum = (rows, st) => rows.filter(x => !st || st.includes(x.status)).reduce((a, x) => a + x.n, 0);
    const pivot = (rows, map) => {
      const st = [...new Set(rows.map(x => x.status))];
      return table([{ t: 'Статус', v: s => badge(map, s) }].concat(['online', 'phone', 'walk_in'].map(src => ({ t: SRC[src], v: s => (rows.find(x => x.status === s && x.source === src) || { n: 0 }).n, num: true })), [{ t: 'Всего', v: s => sum(rows.filter(x => x.status === s)), num: true }]), st, 'Нет данных за период');
    };
    const maxPct = Math.max(1, ...r.occupancy.map(x => x.pct || 0));
    put(main, top('Отчёты', 'Считаются по сохранённым броням, без личных данных'), card('Период', null, f),
      h('div', { class: 'stats' }, stat((r.occupancy_total.pct ?? 0) + '%', 'загрузка номеров'), stat(r.occupancy_total.sold + ' / ' + r.occupancy_total.available, 'ночей продано / доступно'),
        stat(r.occupancy.reduce((a, x) => a + x.arrivals, 0), 'заезды'), stat(r.occupancy.reduce((a, x) => a + x.departures, 0), 'выезды'),
        stat(sum(r.appointments_by, ['booked', 'arrived', 'completed']), 'спа-записи'), stat(sum(r.stays_by, ['cancelled']) + sum(r.appointments_by, ['cancelled']), 'отмены'),
        stat(sum(r.stays_by, ['no_show']) + sum(r.appointments_by, ['no_show']), 'неявки')),
      card('Загрузка по дням', null, h('div', { class: 'bars', 'aria-hidden': 'true' }, r.occupancy.map(x => h('i', { style: 'height:' + ((x.pct || 0) / maxPct * 100) + '%', title: x.date + ': ' + (x.pct ?? 0) + '%' }))),
        table([{ t: 'Дата', v: x => fmtD(x.date) }, { t: 'Доступно', v: x => x.available, num: true }, { t: 'Продано', v: x => x.sold, num: true }, { t: 'Загрузка', v: x => (x.pct ?? '—') + '%', num: true },
          { t: 'Заезды', v: x => x.arrivals, num: true }, { t: 'Выезды', v: x => x.departures, num: true }], r.occupancy)),
      h('div', { class: 'grid2' }, card('Проживания (по дате заезда)', null, pivot(r.stays_by, STAY)), card('Спа-записи', null, pivot(r.appointments_by, APPT))),
      card('Загрузка мастеров', null, table([{ t: 'Мастер', v: x => x.therapist }, { t: 'Записей', v: x => x.appointments, num: true }, { t: 'Минут процедур', v: x => x.booked_min, num: true },
        { t: 'Минут в сменах', v: x => x.shift_min, num: true }, { t: 'Загрузка', v: x => (x.pct ?? '—') + '%', num: true }], r.therapists)),
      card('Удобства', null, table([{ t: 'Удобство', v: x => x.facility }, { t: 'Правило', v: x => MODE[x.mode] }, { t: 'Броней', v: x => x.bookings, num: true }, { t: 'Человек в бронях', v: x => x.booked_people, num: true },
        { t: 'Отменено', v: x => x.cancelled, num: true }, { t: 'Входов', v: x => x.entries, num: true }, { t: 'Человек вошло', v: x => x.entered_people, num: true }], r.amenities)));
  }

  async function adminAudit(main) {
    const rows = await GET('admin/audit?limit=300');
    put(main, top('Журнал изменений', 'Кто, что и когда изменил (последние 300 записей)'), card(null, rows.length, table([
      { t: 'Когда', v: x => fmtTS(x.at) }, { t: 'Кто', v: x => x.actor }, { t: 'Действие', v: x => h('span', { class: 'mono' }, x.action) },
      { t: 'Объект', v: x => x.entity ? (x.entity === 'stay' ? h('a', { href: '#/hotel/stay/' + x.entity_id }, 'бронь #' + x.entity_id) : x.entity === 'appointment' ? h('a', { href: '#/spa/appt/' + x.entity_id }, 'запись #' + x.entity_id) : x.entity + (x.entity_id ? ' #' + x.entity_id : '')) : '—' },
      { t: 'Подробности', v: x => h('small', { class: 'mono' }, (x.details || '').slice(0, 260)) },
    ], rows)));
  }
  async function adminFlags(main) {
    const rows = await GET('flags');
    put(main, top('Требуют внимания', 'Брони, задетые закрытиями, сменой часов или изменением дат проживания'), flagsCard(rows, 'Открытые отметки') || card(null, null, h('p', { class: 'empty' }, 'Всё проверено: открытых отметок нет.')));
  }
})();
