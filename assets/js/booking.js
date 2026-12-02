/* Ziyorat — public booking: rooms, spa treatments and "My booking" (private link).
   No payment and no account. The server re-checks every rule; this file only guides the guest.
   Texts come from the page (#bk-i18n), so the three languages live in src/partials/bk-i18n.html. */
(function () {
  'use strict';
  const $ = (s, c) => (c || document).querySelector(s);
  const $$ = (s, c) => Array.from((c || document).querySelectorAll(s));
  const box = $('[data-bk]');
  if (!box) return;
  const T = JSON.parse($('#bk-i18n').textContent);
  const lang = document.documentElement.lang || 'ru';
  const tag = { ru: 'ru-RU', en: 'en-GB', uz: 'uz-Latn-UZ' }[lang] || 'ru-RU';
  const me = $('script[src*="assets/js/booking.js"]');
  const SITE = me.src.replace(/assets\/js\/booking\.js.*$/, '');
  const API = SITE + 'api/';
  const PAGE_PREFIX = lang === 'ru' ? '' : lang + '/';
  const status = $('[data-status]', box);
  const kind = box.dataset.bk;
  const TEL = '+998906338900';

  // ---------------------------------------------------------------- helpers
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const t = (k, v) => (T[k] || k).replace(/\{(\w+)\}/g, (_, n) => (v && n in v ? v[n] : ''));
  const L = o => (o ? o[lang] || o.ru || '' : '');
  const plural = (k, n) => {
    const r = new Intl.PluralRules(tag).select(n);
    return t(k + '_' + (r === 'one' ? 'one' : r === 'few' ? 'few' : 'many'), { n });
  };
  const icon = id => '<svg aria-hidden="true"><use href="#' + id + '"/></svg>';
  const toUTC = iso => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  // Chrome has no Uzbek month names (prints "M12 30"), so Uzbek dates are spelled out here
  const UZM = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
  const UZD = ['Ya', 'Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh'];  // Sunday first, as getUTCDay()
  const uzDay = (d, long) => (long ? UZD[d.getUTCDay()] + ', ' : '') + d.getUTCDate() + '-' + UZM[d.getUTCMonth()] + (long ? ' ' + d.getUTCFullYear() + '-yil' : '');
  const fmtDate = (iso, long) => (lang === 'uz' ? uzDay(toUTC(iso), long)
    : new Intl.DateTimeFormat(tag, Object.assign({ day: 'numeric', month: 'long', timeZone: 'UTC' }, long ? { year: 'numeric', weekday: 'short' } : {})).format(toUTC(iso)));
  const addDays = (iso, n) => { const d = toUTC(iso); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const daysBetween = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 864e5);
  const money = p => new Intl.NumberFormat('ru-RU').format(p);
  const dur = m => (m >= 60 ? Math.floor(m / 60) + ' ' + t('hour') + (m % 60 ? ' ' : '') : '') + (m % 60 ? (m % 60) + ' ' + t('min') : '');
  const hhmm = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const mins = s => { const [h, m] = String(s).split(':').map(Number); return h * 60 + m; };
  const key = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : (Date.now().toString(36) + Math.random().toString(36).slice(2)).padEnd(24, '0'));
  const hasPrice = p => typeof p === 'number' && p > 0;  // a missing rate is never shown as a zero-price offer
  const telBtn = () => '<a class="btn btn--dark btn--sm bk__call" href="tel:' + TEL + '"><svg class="btn__icon" aria-hidden="true"><use href="#i-phone"/></svg><span>' + esc(T.call_reception) + '</span></a>';

  // change deadline, computed in Fergana time (UTC+5, no daylight saving) from the configured policy
  const tashkentMs = (iso, minutes) => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d, 0, minutes) - 5 * 3600e3; };
  const fmtWhen = ms => (lang === 'uz' ? (d => uzDay(d) + ', ' + hhmm(d.getUTCHours() * 60 + d.getUTCMinutes()))(new Date(ms + 5 * 3600e3))
    : new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Tashkent' }).format(new Date(ms)));
  function deadline(iso, startMin, cutoffHours) {
    const ms = tashkentMs(iso, startMin) - cutoffHours * 3600e3;
    return { open: Date.now() < ms, text: fmtWhen(ms) };
  }
  function deadlineHtml(dl) {
    return dl.open
      ? '<p class="bk__dl is-open">' + icon('i-clock') + '<span>' + esc(t('dl_until', { d: dl.text })) + '</span></p>'
      : '<div class="bk__dl is-closed">' + icon('i-alert') + '<div><p>' + esc(T.dl_passed) + '</p>' + telBtn() + '</div></div>';
  }

  function say(msg, type, extraHtml) {
    status.hidden = !msg;
    status.className = 'bk__status' + (type ? ' is-' + type : '');
    status.innerHTML = msg ? icon(type === 'error' ? 'i-alert' : type === 'ok' ? 'i-check' : 'i-clock') + '<div><p>' + esc(msg) + '</p>' + (extraHtml || '') + '</div>' : '';
  }
  function errText(d) {
    if (!d || d.error === 'net') return T.net;
    return T['err_' + d.error] || T[d.error] || (lang === 'ru' && d.message) || T.generic;
  }
  async function api(path, opts) {
    opts = opts || {};
    const h = Object.assign({ 'Content-Type': 'application/json', 'X-ZL': '1' }, opts.headers || {});
    let res;
    try {
      res = await fetch(API + path, { method: opts.method || 'GET', headers: h, body: opts.body ? JSON.stringify(opts.body) : undefined, credentials: 'same-origin' });
    } catch (e) { return { ok: false, status: 0, data: { error: 'net' } }; }
    let data = {};
    try { data = await res.json(); } catch (_) { /* empty body */ }
    return { ok: res.ok, status: res.status, data };
  }
  function busy(btn, on) { btn.disabled = on; btn.setAttribute('aria-busy', on ? 'true' : 'false'); }

  // ---------------------------------------------------------------- progress kept across RU/EN/UZ
  // Session storage only (this tab, cleared when it closes and after a confirmed booking): never the URL.
  const SKEY = 'zl-bk-' + kind;
  let saveState = null;
  const loadState = () => { try { return JSON.parse(sessionStorage.getItem(SKEY) || 'null'); } catch (_) { return null; } };
  const dropState = () => { try { sessionStorage.removeItem(SKEY); } catch (_) { /* private mode */ } };
  function persist() {
    const s = saveState && saveState();
    try { if (s) sessionStorage.setItem(SKEY, JSON.stringify(s)); else sessionStorage.removeItem(SKEY); } catch (_) { /* private mode */ }
  }
  if (kind !== 'manage') {
    $$('.lang a').forEach(a => a.addEventListener('click', persist));
    window.addEventListener('pagehide', persist);
  }

  // ---------------------------------------------------------------- steps
  const panels = $$('[data-step]', box), dots = $$('[data-dot]', box);
  const stepNames = dots.map(d => d.textContent.replace(/^\s*\d+/, '').trim());
  const stepLabel = $('[data-steplabel]', box);
  let step = 1, sumFor = null;
  const setLabel = n => { if (stepLabel) stepLabel.textContent = n <= dots.length ? t('step_of', { n, t: dots.length }) + ' · ' + stepNames[n - 1] : ''; };
  setLabel(1);
  function go(n, keepStatus) {
    step = n;
    panels.forEach(p => { p.hidden = +p.dataset.step !== n; });
    dots.forEach(d => {
      const k = +d.dataset.dot;
      d.classList.toggle('is-done', k < n);
      if (k === n) d.setAttribute('aria-current', 'step'); else d.removeAttribute('aria-current');
    });
    setLabel(n);
    if (!keepStatus) say('');
    const p = panels.find(x => +x.dataset.step === n);
    if (p && sumFor) {  // compact reminder of the selection on the steps in between
      let s = $('.bk__sum', p);
      const html = n > 1 && n < 4 ? sumFor(n) : '';
      if (html) { if (!s) { s = document.createElement('div'); s.className = 'bk__sum'; $('h2', p).after(s); } s.innerHTML = html; } else if (s) s.remove();
    }
    const h = p && ($('h2[tabindex], h3[tabindex]', p) || p);
    if (h && n > 1) {
      if (!h.hasAttribute('tabindex')) h.setAttribute('tabindex', '-1');
      h.focus({ preventScroll: true });
      const y = box.getBoundingClientRect().top + window.scrollY - 100;
      if (window.scrollY > y || box.getBoundingClientRect().top < 0) window.scrollTo({ top: y, behavior: 'smooth' });
    }
  }
  $$('[data-back]', box).forEach(b => b.addEventListener('click', () => go(+b.dataset.back)));
  box.addEventListener('click', e => { const b = e.target.closest('[data-edit-step]'); if (b) { e.preventDefault(); go(+b.dataset.editStep); } });
  const sumBox = (parts, back) => '<p>' + parts.filter(Boolean).map(esc).join(' · ') + '</p><button type="button" class="bk__edit-btn" data-edit-step="' + back + '">' + esc(T.edit) + '</button>';

  function guestFields(form, quiet) {
    const v = n => (form.elements[n] ? form.elements[n].value.trim() : '');
    const g = { name: v('name'), phone: v('phone'), email: v('email'), notes: v('notes'), stay_hint: v('stay_hint') };
    let bad = null;
    if (!g.name) bad = ['need_name', 'name'];
    else if (!g.phone && !g.email) bad = ['missing_contact', g.phone ? 'email' : 'phone'];
    else if (g.phone && !/^\+?[\d\s()-]{7,25}$/.test(g.phone)) bad = ['bad_phone', 'phone'];
    else if (g.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(g.email)) bad = ['bad_email', 'email'];
    $$('input', form).forEach(i => i.removeAttribute('aria-invalid'));
    if (bad) {
      if (quiet) return null;
      const el = form.elements[bad[1]];
      if (el) { el.setAttribute('aria-invalid', 'true'); el.focus(); }
      say(T[bad[0]], 'error');
      return null;
    }
    return g;
  }
  const contactLine = g => [g.phone, g.email].filter(Boolean).map(esc).join(' · ');
  const row = (k, v) => '<div><dt>' + esc(k) + '</dt><dd>' + v + '</dd></div>';
  const askRate = () => esc(T.rate_ask) + ' · <a href="tel:' + TEL + '">+998 90 633 89 00</a>';
  const contactFields = ['name', 'phone', 'email', 'notes', 'stay_hint'];
  const readContacts = f => Object.fromEntries(contactFields.filter(k => f.elements[k]).map(k => [k, f.elements[k].value]));
  const fillContacts = (f, s) => contactFields.forEach(k => { if (f.elements[k] && s[k] != null) f.elements[k].value = s[k]; });

  function doneBlock(d, title, rowsHtml, extraHtml) {
    const link = SITE + PAGE_PREFIX + 'my-booking.html#t=' + encodeURIComponent(d.token);
    const c = d.contact || {};
    return '<div class="done">' +
      '<p class="done__badge">' + icon('i-check') + esc(title) + '</p>' +
      '<p class="done__ref"><span>' + esc(T.ref) + '</span><b>' + esc(d.ref) + '</b><small>' + esc(T.ref_note) + '</small></p>' +
      '<dl class="bk__review">' + rowsHtml + '</dl>' + (extraHtml || '') +
      '<div class="done__link"><h3 class="h4">' + esc(T.link_title) + '</h3><p>' + esc(T.link_text) + '</p>' +
      '<div class="done__copy"><input readonly value="' + esc(link) + '" aria-label="' + esc(T.link_title) + '"><button type="button" class="btn btn--dark btn--sm" data-copy><span>' + esc(T.copy) + '</span></button></div>' +
      '<a class="link" href="' + esc(link) + '">' + esc(T.open_link) + ' ' + icon('i-arrow') + '</a></div>' +
      '<div class="done__contact"><h3 class="h4">' + esc(T.contact) + '</h3><p><a href="tel:' + esc((c.phone || '').replace(/\s/g, '')) + '">' + esc(c.phone) + '</a><br>' + esc(c.address) + '<br>Instagram: @' + esc(c.instagram) + '</p></div>' +
      '<p><a class="btn btn--ink" href="' + esc(location.pathname) + '"><span>' + esc(T.new_booking) + '</span></a></p></div>';
  }
  function wireCopy(scope) {
    const b = $('[data-copy]', scope);
    if (!b) return;
    b.addEventListener('click', () => {
      const i = $('.done__copy input', scope);
      i.select();
      (navigator.clipboard ? navigator.clipboard.writeText(i.value) : Promise.reject()).catch(() => document.execCommand('copy')).finally(() => say(T.copied, 'ok'));
    });
  }
  function finished() { saveState = null; dropState(); }

  // ---------------------------------------------------------------- start
  if (location.protocol === 'file:') {
    say(T.file, 'error');
    $$('button, input, select, textarea', box).forEach(x => { x.disabled = true; });
    return;
  }
  const preview = /[?&]preview=1/.test(location.search);
  let C = null;
  (async function start() {
    say(T.loading, 'info');
    const r = await api('public/catalog' + (preview ? '?preview=1' : ''));
    if (!r.ok) { say(errText(r.data), 'error'); return; }
    C = r.data;
    say('');
    if (C.preview) { say(T.preview, 'info'); $$('[data-confirm]', box).forEach(b => { b.disabled = true; }); }
    if (kind === 'room') roomFlow();
    else if (kind === 'spa') spaFlow();
    else manageFlow();
  })();

  function policyHtml(which) {
    const p = (C.policies || {})[which];
    return '<p>' + icon('i-alert') + '<span>' + esc(p ? L(p) : T.r_nopay) + '</span></p>';
  }

  // ================================================================ ROOMS
  function roomFlow() {
    const q = new URLSearchParams(location.search);
    const f1 = $('[data-step="1"]', box), f3 = $('[data-step="3"]', box);
    const ci = $('#ci'), co = $('#co'), gn = $('#gn'), hint = $('[data-nights]'), cap = $('[data-cap]');
    const agree = $('[data-agree]', box);
    const S = { type: q.get('type'), avail: null, key: null };
    const maxG = Math.max(1, ...C.room_types.map(x => x.max_guests));
    ci.min = C.today; co.min = addDays(C.today, 1);
    ci.value = q.get('check_in') || C.today; co.value = q.get('check_out') || addDays(ci.value, 1);
    const nights = () => daysBetween(ci.value, co.value);
    function nightsHint() {
      if (ci.value && co.value && co.value > ci.value) hint.textContent = plural('night', nights()) + ' · ' + fmtDate(ci.value, true) + ' – ' + fmtDate(co.value, true);
      else hint.textContent = '';
    }
    const groupMsg = () => t('group', { g: plural('guest', +gn.value), m: maxG });
    function capNote() {  // room capacity next to the selector; a larger party goes straight to reception
      if (+gn.value > maxG) cap.innerHTML = '<span class="bk__msg">' + icon('i-users') + '<span>' + esc(groupMsg()) + '</span></span>' + telBtn();
      else cap.textContent = t('cap', { m: maxG });
    }
    ci.addEventListener('change', () => {
      if (ci.value) { co.min = addDays(ci.value, 1); if (!co.value || co.value <= ci.value) co.value = addDays(ci.value, 1); }
      nightsHint();
    });
    co.addEventListener('change', nightsHint);
    gn.addEventListener('change', capNote);
    nightsHint();
    capNote();
    const types = () => C.room_types.slice().sort((a, b) => (b.code === S.type) - (a.code === S.type));
    const typeOf = code => C.room_types.find(x => x.code === code);
    const priceOf = code => { const x = typeOf(code); return x && x.content.price; };
    const stayPrice = code => (hasPrice(priceOf(code)) ? t('price_night', { p: money(priceOf(code)) }) + ' · ' + t('total', { p: money(priceOf(code) * nights()), n: plural('night', nights()) }) : T.rate_ask);

    sumFor = n => {
      const when = fmtDate(ci.value) + ' – ' + fmtDate(co.value) + ', ' + plural('night', nights());
      if (n === 2) return sumBox([when, plural('guest', +gn.value)], 1);
      const rt = typeOf(S.type);
      return sumBox([rt && L(rt.content.name), when, plural('guest', +gn.value), stayPrice(S.type)], 2);
    };

    async function check(focusStep) {
      if (!ci.value || !co.value) { say(T.need_dates, 'error'); return false; }
      if (co.value <= ci.value) { say(T.dates_order, 'error'); co.focus(); return false; }
      if (+gn.value > maxG) { say(groupMsg(), 'error', telBtn()); gn.focus(); return false; }
      say(T.checking, 'info');
      const r = await api('public/rooms/availability?check_in=' + ci.value + '&check_out=' + co.value + '&guests=' + gn.value);
      if (!r.ok) { say(errText(r.data), 'error'); return false; }
      S.avail = r.data;
      renderRooms();
      if (focusStep) go(2);
      return true;
    }
    function renderRooms() {
      const a = S.avail, g = +gn.value;
      const info = {};
      a.room_types.forEach(x => { info[x.code] = x; });
      const list = types().filter(x => info[x.code]);
      let html = '';
      if (!list.some(x => info[x.code].fits)) html += '<div class="bk__msg">' + icon('i-alert') + '<span>' + esc(T.bigparty) + '</span>' + telBtn() + '</div>';
      else if (!list.some(x => info[x.code].fits && info[x.code].available)) html += '<div class="bk__msg">' + icon('i-alert') + '<span>' + esc(T.none_free) + '</span><button type="button" class="btn btn--ink btn--sm" data-edit-step="1"><span>' + esc(T.other_dates) + '</span></button></div>';
      html += list.map(x => {
        const c = x.content || {}, i = info[x.code];
        const state = !i.fits ? ['no', t('nofit', { n: plural('guest', g) })] : i.available ? ['ok', T.available] : ['no', T.soldout];
        return '<article class="rbk' + (x.code === S.type ? ' is-pick' : '') + (state[0] === 'no' ? ' is-off' : '') + '">' +
          (c.photo ? '<img src="' + esc(SITE + c.photo) + '" alt="" loading="lazy">' : '') +
          '<div class="rbk__body"><h3 class="h4">' + esc(L(c.name)) + '</h3>' +
          '<p class="rbk__meta">' + esc([L(c.beds), t('upto', { n: x.max_guests })].filter(Boolean).join(' · ')) + '</p>' +
          (c.desc ? '<p class="rbk__desc">' + esc(L(c.desc)) + '</p>' : '') +
          (c.amenities && c.amenities.length ? '<ul class="chips">' + c.amenities.map(m => '<li>' + esc(L(m)) + '</li>').join('') + '</ul>' : '') +
          '<div class="rbk__foot"><p class="badge badge--' + state[0] + '">' + icon(state[0] === 'ok' ? 'i-check' : 'i-alert') + esc(state[1]) + '</p>' +
          '<p class="rbk__price">' + esc(stayPrice(x.code)) + '</p>' +
          '<button type="button" class="btn btn--dark btn--sm" data-pick="' + esc(x.code) + '"' + (state[0] === 'ok' ? '' : ' disabled') + '><span>' + esc(T.choose) + '</span></button></div>' +
          (x.code === S.type && q.get('type') ? '<p class="rbk__note">' + esc(T.preselected) + '</p>' : '') +
          '</div></article>';
      }).join('');
      const wrap = $('[data-rooms]');
      wrap.innerHTML = html;
      $$('[data-pick]', wrap).forEach(b => b.addEventListener('click', () => { S.type = b.dataset.pick; go(3); }));
    }
    function review(quiet) {
      const g = guestFields(f3, quiet);
      if (!g) return false;
      S.g = g;
      const rt = typeOf(S.type), c = (rt && rt.content) || {}, n = nights();
      const early = daysBetween(C.today, ci.value) >= 15, long = n >= 3;  // the advertised offers: confirmed by reception, not applied here
      $('[data-review]').innerHTML =
        row(T.r_room, esc(L(c.name))) +
        row(T.r_dates, esc(fmtDate(ci.value, true) + ' – ' + fmtDate(co.value, true)) + '<br><small>' + esc(plural('night', n) + ' · ' + t('r_checkin', { t: C.settings.checkin_time }) + ', ' + t('r_checkout', { t: C.settings.checkout_time })) + '</small>') +
        row(T.r_guests, esc(plural('guest', +gn.value))) +
        row(T.r_price, hasPrice(c.price) ? esc(t('price_calc', { p: money(c.price), n: plural('night', n), total: money(c.price * n) })) : askRate()) +
        row(T.r_name, esc(g.name)) + row(T.r_contact, contactLine(g)) + (g.notes ? row(T.r_notes, esc(g.notes)) : '');
      $('[data-policy]').innerHTML = policyHtml('rooms') +
        ((early || long) ? '<p class="bk__offer">' + icon('i-sparkle') + '<span>' + esc(t('offer_note', { o: [early && T.offer_early, long && T.offer_long].filter(Boolean).join(', ') })) + '</span></p>' : '') +
        deadlineHtml(deadline(ci.value, mins(C.settings.checkin_time), C.settings.room_change_cutoff_hours));
      go(4);
      return true;
    }
    f1.addEventListener('submit', e => { e.preventDefault(); check(true); });
    f3.addEventListener('submit', e => { e.preventDefault(); review(false); });
    saveState = () => (step < 5 ? Object.assign({ step, ci: ci.value, co: co.value, gn: gn.value, type: S.type, agree: agree.checked, key: S.key }, readContacts(f3)) : null);

    const confirmBtn = $('[data-confirm]', box);
    confirmBtn.addEventListener('click', async () => {
      if (!agree.checked) { say(T.agree, 'error'); agree.focus(); return; }
      if (confirmBtn.disabled) return;
      busy(confirmBtn, true);
      say(T.confirming, 'info');
      S.key = S.key || key();  // the same key on a retry: never two bookings
      const g = S.g;
      const r = await api('public/stays', { method: 'POST', headers: { 'Idempotency-Key': S.key }, body: { room_type: S.type, check_in: ci.value, check_out: co.value, guests: +gn.value, name: g.name, phone: g.phone, email: g.email, notes: g.notes, lang } });
      busy(confirmBtn, false);
      if (r.ok) {
        S.key = null;
        finished();
        const d = r.data, p = priceOf(d.room_type.code);
        const done = $('[data-step="5"]', box);
        done.innerHTML = doneBlock(d, T.done_room,
          row(T.r_room, esc(L(d.room_type.name))) +
          row(T.r_dates, esc(fmtDate(d.check_in, true) + ' – ' + fmtDate(d.check_out, true)) + '<br><small>' + esc(plural('night', d.nights) + ' · ' + t('r_checkin', { t: d.checkin_time }) + ', ' + t('r_checkout', { t: d.checkout_time })) + '</small>') +
          row(T.r_guests, esc(plural('guest', d.guests))) +
          row(T.r_price, hasPrice(p) ? esc(t('price_calc', { p: money(p), n: plural('night', d.nights), total: money(p * d.nights) })) : askRate()),
          deadlineHtml(deadline(d.check_in, mins(d.checkin_time), C.settings.room_change_cutoff_hours)));
        wireCopy(done);
        dots.forEach(x => x.classList.add('is-done'));
        go(5, false);
        done.setAttribute('tabindex', '-1'); done.focus();
        return;
      }
      if (r.status === 0) { say(T.net, 'error'); return; }  // keep the key: the retry returns the same booking
      S.key = null;
      const code = r.data.error;
      if (code === 'no_availability' || code === 'too_many_guests') { await check(false); go(2, true); say(errText(r.data), 'error'); }
      else if (['past_date', 'dates_order', 'too_long', 'too_far', 'bad_date'].includes(code)) { go(1, true); say(errText(r.data), 'error'); }
      else if (['missing_contact', 'bad_phone', 'bad_email', 'missing_name'].includes(code)) { go(3, true); say(errText(r.data), 'error'); }
      else say(errText(r.data), 'error');
    });

    // came here from another language mid-booking: rebuild the same step, rechecking availability
    const s = loadState();
    const fresh = s && q.get('type') && s.type && q.get('type') !== s.type;  // a new room link wins over an old draft
    if (s && !fresh && s.ci >= C.today) (async () => {
      ci.value = s.ci; co.value = s.co; gn.value = s.gn; S.type = s.type || S.type; S.key = s.key || null;
      fillContacts(f3, s); agree.checked = !!s.agree;
      nightsHint(); capNote();
      if (s.step === 1) return;
      if (!(await check(false))) { go(1, true); return; }
      const free = S.avail.room_types.some(x => x.code === S.type && x.fits && x.available);
      if (s.step >= 3 && !free) { go(2, true); say(T.expired_room, 'error'); return; }
      if (s.step === 4 && review(true)) return;
      go(Math.min(s.step, 3));
    })();
  }

  // ================================================================ SPA
  const CATS = ['massage', 'scrub', 'wrap', 'programme', 'turkish'];
  function spaFlow() {
    const q = new URLSearchParams(location.search);
    const f1 = $('[data-step="1"]', box), f2 = $('[data-step="2"]', box), f3 = $('[data-step="3"]', box);
    const sel = $('#tr'), sd = $('#sd'), slotsBox = $('[data-slots]'), agree = $('[data-agree]', box);
    const S = { code: null, start: null, key: null };
    const by = code => C.treatments.find(x => x.code === code);
    // one menu line per treatment; its real durations (e.g. 1 h and 1 h 30 min) are chosen explicitly
    const groups = [];
    C.treatments.forEach(x => {
      const k = x.category + '|' + (x.content.name || {}).ru;
      let g = groups.find(y => y.k === k);
      if (!g) groups.push(g = { k, cat: x.category, items: [] });
      g.items.push(x);
    });
    groups.forEach(g => g.items.sort((a, b) => a.duration_min - b.duration_min));
    const groupOf = code => groups.find(g => g.items.some(x => x.code === code));
    const label = g => L(g.items[0].content.name) + ' · ' + g.items.map(x => dur(x.duration_min)).join(' / ');
    sel.innerHTML = '<option value="">—</option>' + CATS.map(cat => {
      const gs = groups.filter(g => g.cat === cat);
      return gs.length ? '<optgroup label="' + esc(T['cat_' + cat]) + '">' + gs.map(g => '<option value="' + esc(g.items[0].code) + '">' + esc(label(g)) + '</option>').join('') + '</optgroup>' : '';
    }).join('');
    const priceText = x => (hasPrice(x.content.price) ? t('price', { p: money(x.content.price) }) : T.rate_ask);
    function pick(code) {  // select the menu line; with several durations the guest chooses one explicitly
      const g = groupOf(code);
      sel.value = g ? g.items[0].code : '';
      S.code = g && g.items.length === 1 ? g.items[0].code : null;
      treatCard();
    }
    function treatCard() {
      const g = groupOf(sel.value), out = $('[data-treat]');
      if (!g) { out.innerHTML = ''; return; }
      const x0 = g.items[0], c = x0.content || {};
      const durs = g.items.length > 1
        ? '<fieldset class="bk__dur"><legend>' + esc(T.duration) + '</legend>' + g.items.map(x => '<label><input type="radio" name="dur" value="' + esc(x.code) + '"' + (x.code === S.code ? ' checked' : '') + '><span>' + esc(dur(x.duration_min)) + ' · ' + esc(priceText(x)) + '</span></label>').join('') + '</fieldset>'
        : '<p class="rbk__meta">' + icon('i-clock') + esc(dur(x0.duration_min)) + ' · ' + esc(priceText(x0)) + '</p>';
      out.innerHTML = '<h3 class="h4">' + esc(L(c.name)) + '</h3>' + durs +
        (c.desc && L(c.desc) ? '<p>' + esc(L(c.desc)) + '</p>' : '') + (x0.code === 'prog-for-two' ? '<p>' + esc(T.for_two) + '</p>' : '');
      $$('input[name=dur]', out).forEach(r => r.addEventListener('change', () => { S.code = r.value; S.start = null; }));
    }
    sel.addEventListener('change', () => { S.start = null; pick(sel.value); });
    if (q.get('t') && by(q.get('t'))) pick(q.get('t'));
    sd.min = C.today; sd.max = addDays(C.today, 60);
    sd.value = q.get('date') || C.today;
    $('[data-tz]').textContent = T.local_time;

    sumFor = n => {
      const x = by(S.code);
      if (!x) return '';
      const base = [L(x.content.name), dur(x.duration_min), priceText(x)];
      return n === 2 ? sumBox(base, 1) : sumBox(base.concat(fmtDate(sd.value, true) + ', ' + hhmm(S.start) + '–' + hhmm(S.start + x.duration_min)), 2);
    };

    async function loadSlots(keepStatus) {
      const x = by(S.code);
      slotsBox.innerHTML = '<p class="hint">' + esc(T.loading) + '</p>';
      const r = await api('public/spa/slots?treatment=' + encodeURIComponent(x.code) + '&date=' + sd.value);
      if (!r.ok) { slotsBox.innerHTML = ''; say(errText(r.data), 'error'); return; }
      if (!keepStatus) say('');
      const sl = r.data.slots;
      $('h2', f2).textContent = t('slots_for', { d: fmtDate(sd.value, true) });
      if (!sl.length) {
        S.start = null;
        slotsBox.innerHTML = '<p class="bk__msg">' + icon('i-alert') + '<span>' + esc(r.data.hours ? T.no_slots : T.closed_day) + '</span></p><div class="btns"><button type="button" class="btn btn--ink btn--sm" data-next><span>' + esc(T.next_day) + '</span></button><button type="button" class="btn btn--ink btn--sm" data-edit-step="1"><span>' + esc(T.other_treatment) + '</span></button></div>';
        $('[data-next]', slotsBox).addEventListener('click', () => { sd.value = addDays(sd.value, 1); S.start = null; loadSlots(); });
        return;
      }
      if (S.start !== null && !sl.some(s => s.start_min === S.start)) S.start = null;
      slotsBox.innerHTML = sl.map(s => '<button type="button" class="slot" aria-pressed="' + (s.start_min === S.start) + '" data-m="' + s.start_min + '">' + esc(s.time) + '</button>').join('');
      $$('.slot', slotsBox).forEach(b => b.addEventListener('click', () => {
        S.start = +b.dataset.m;
        $$('.slot', slotsBox).forEach(o => o.setAttribute('aria-pressed', String(o === b)));
      }));
    }
    sd.addEventListener('change', () => { S.start = null; if (sd.value) loadSlots(); });
    f1.addEventListener('submit', e => {
      e.preventDefault();
      if (!groupOf(sel.value)) { say(T.pick_treatment, 'error'); sel.focus(); return; }
      if (!by(S.code)) { say(T.pick_duration, 'error'); const r = $('input[name=dur]', f1); if (r) r.focus(); return; }
      go(2); loadSlots();
    });
    f2.addEventListener('submit', e => { e.preventDefault(); if (S.start === null) { say(T.pick_time, 'error'); return; } go(3); });
    function review(quiet) {
      const g = guestFields(f3, quiet);
      if (!g) return false;
      S.g = g;
      const x = by(S.code), c = x.content || {};
      $('[data-review]').innerHTML =
        row(T.r_treatment, esc(L(c.name))) +
        row(T.r_when, esc(fmtDate(sd.value, true) + ', ' + hhmm(S.start) + '–' + hhmm(S.start + x.duration_min)) + '<br><small>' + esc(T.local_time) + '</small>') +
        row(T.r_duration, esc(dur(x.duration_min))) +
        row(T.r_price, hasPrice(c.price) ? esc(t('price', { p: money(c.price) })) : askRate()) +
        row(T.r_name, esc(g.name)) + row(T.r_contact, contactLine(g)) +
        (g.stay_hint ? row(T.r_stay, esc(g.stay_hint)) : '') + (g.notes ? row(T.r_notes, esc(g.notes)) : '');
      $('[data-policy]').innerHTML = policyHtml('spa') + deadlineHtml(deadline(sd.value, S.start, C.settings.spa_change_cutoff_hours));
      go(4);
      return true;
    }
    f3.addEventListener('submit', e => { e.preventDefault(); review(false); });
    saveState = () => (step < 5 ? Object.assign({ step, code: S.code, sel: sel.value, date: sd.value, start: S.start, agree: agree.checked, key: S.key }, readContacts(f3)) : null);

    const confirmBtn = $('[data-confirm]', box);
    confirmBtn.addEventListener('click', async () => {
      if (!agree.checked) { say(T.agree, 'error'); agree.focus(); return; }
      if (confirmBtn.disabled) return;
      busy(confirmBtn, true);
      say(T.confirming, 'info');
      S.key = S.key || key();
      const g = S.g;
      const r = await api('public/appointments', { method: 'POST', headers: { 'Idempotency-Key': S.key }, body: { treatment: S.code, date: sd.value, start_min: S.start, name: g.name, phone: g.phone, email: g.email, notes: g.notes, stay_hint: g.stay_hint, lang } });
      busy(confirmBtn, false);
      if (r.ok) {
        S.key = null;
        finished();
        const d = r.data, done = $('[data-step="5"]', box), x = by(S.code);
        const ins = L(d.instructions);
        done.innerHTML = doneBlock(d, T.done_spa,
          row(T.r_treatment, esc(L(d.treatment.name))) +
          row(T.r_when, esc(fmtDate(d.date, true) + ', ' + d.time + '–' + d.end_time) + '<br><small>' + esc(T.local_time) + '</small>') +
          row(T.r_duration, esc(dur(d.duration_min))) +
          row(T.r_price, x && hasPrice(x.content.price) ? esc(t('price', { p: money(x.content.price) })) : askRate()),
          deadlineHtml(deadline(d.date, d.start_min, C.settings.spa_change_cutoff_hours)) +
          (ins ? '<div class="done__arrival"><h3 class="h4">' + esc(T.arrival) + '</h3><p>' + esc(ins) + '</p></div>' : ''));
        wireCopy(done);
        dots.forEach(x2 => x2.classList.add('is-done'));
        go(5, false);
        done.setAttribute('tabindex', '-1'); done.focus();
        return;
      }
      if (r.status === 0) { say(T.net, 'error'); return; }
      S.key = null;
      if (r.data.error === 'slot_taken') {
        S.start = null;
        go(2, true);
        await loadSlots(true);
        const alts = (r.data.alternatives || []).slice(0, 6);
        say(errText(r.data), 'error', alts.length ? '<p>' + esc(T.alts_slots) + '</p><div class="bk__alts">' + alts.map(a => '<button type="button" class="slot" data-d="' + a.date + '" data-m="' + a.start_min + '">' + esc(fmtDate(a.date) + ', ' + a.time) + '</button>').join('') + '</div>' : '');
        $$('.bk__alts .slot', status).forEach(b => b.addEventListener('click', async () => {
          sd.value = b.dataset.d; S.start = +b.dataset.m; say(''); await loadSlots();
        }));
      } else if (['missing_contact', 'bad_phone', 'bad_email', 'missing_name'].includes(r.data.error)) { go(3, true); say(errText(r.data), 'error'); }
      else say(errText(r.data), 'error');
    });

    // came here from another language mid-booking: same treatment, duration, date and time if still free
    const s = loadState();
    const fresh = s && q.get('t') && by(q.get('t')) && groupOf(q.get('t')) !== groupOf(s.code || s.sel);  // a new treatment link wins
    if (s && !fresh && by(s.code || s.sel)) (async () => {
      pick(s.code || s.sel); S.code = s.code; treatCard();
      if (s.date >= C.today) sd.value = s.date;
      S.key = s.key || null;
      fillContacts(f3, s); agree.checked = !!s.agree;
      if (s.step === 1) return;
      if (s.date < C.today) { go(1, true); say(T.err_past_date, 'error'); return; }
      go(2);
      S.start = s.start;
      await loadSlots();
      if (s.step >= 3 && S.start === null) { say(T.expired_slot, 'error'); return; }
      if (s.step === 4 && review(true)) return;
      if (s.step >= 3) go(3);
    })();
  }

  // ================================================================ MY BOOKING
  function manageFlow() {
    window.addEventListener('hashchange', () => location.reload());  // another private link pasted into the same tab
    document.querySelectorAll('.lang a').forEach(a => { a.setAttribute('href', a.getAttribute('href').split('#')[0] + location.hash); });  // keep the private link when switching language
    const view = $('[data-view]', box);
    const m = /[#&]t=([^&]+)/.exec(location.hash);
    const token = m ? decodeURIComponent(m[1]) : '';
    if (!token) { say(T.err_token_required, 'info'); return; }
    const H = { 'X-Booking-Token': token };
    let B = null;
    async function load(msg) {
      const r = await api('public/booking', { headers: H });
      if (!r.ok) { view.innerHTML = ''; say(errText(r.data), 'error'); return; }
      B = r.data;
      render();
      if (msg) say(msg, 'ok');
    }
    const until = () => { const [d, tm] = B.change_until.split(' '); return fmtWhen(tashkentMs(d, mins(tm))); };
    function render() {
      const isStay = B.kind === 'stay';
      const live = ['confirmed', 'in_house', 'booked', 'arrived'].includes(B.status);
      let rows;
      if (isStay) {
        rows = row(T.r_room, esc(L(B.room_type.name))) +
          row(T.r_dates, esc(fmtDate(B.check_in, true) + ' – ' + fmtDate(B.check_out, true)) + '<br><small>' + esc(plural('night', B.nights) + ' · ' + t('r_checkin', { t: B.checkin_time }) + ', ' + t('r_checkout', { t: B.checkout_time })) + '</small>') +
          row(T.r_guests, esc(plural('guest', B.guests)));
      } else {
        rows = row(T.r_treatment, esc(L(B.treatment.name))) +
          row(T.r_when, esc(fmtDate(B.date, true) + ', ' + B.time + '–' + B.end_time) + '<br><small>' + esc(T.local_time) + '</small>') +
          row(T.r_duration, esc(dur(B.duration_min)));
      }
      rows += row(T.r_name, esc(B.guest.name)) + row(T.r_contact, contactLine(B.guest));
      const ins = !isStay && live ? L(B.instructions) : '';
      view.innerHTML =
        '<p class="badge badge--' + (live ? 'ok' : 'no') + '">' + icon(live ? 'i-check' : 'i-alert') + esc(T['st_' + B.status] || B.status) + '</p>' +
        '<h2 class="h3">' + esc(isStay ? L(B.room_type.name) : L(B.treatment.name)) + '</h2>' +
        '<p class="done__ref"><span>' + esc(T.ref) + '</span><b>' + esc(B.ref) + '</b></p>' +
        '<dl class="bk__review">' + rows + '</dl>' +
        (ins ? '<div class="done__arrival"><h3 class="h4">' + esc(T.arrival) + '</h3><p>' + esc(ins) + '</p></div>' : '') +
        (B.can_change ? deadlineHtml({ open: true, text: until() }) + '<div class="btns"><button type="button" class="btn btn--dark" data-change><span>' + esc(T.m_change) + '</span></button><button type="button" class="btn btn--ink" data-cancel><span>' + esc(T.m_cancel) + '</span></button></div><div data-edit></div>'
          : (live ? deadlineHtml({ open: false }) : '')) +
        '<div class="done__contact"><h3 class="h4">' + esc(T.contact) + '</h3><p><a href="tel:' + esc(B.contact.phone.replace(/\s/g, '')) + '">' + esc(B.contact.phone) + '</a><br>' + esc(B.contact.address) + '</p></div>';
      if (!B.can_change) return;
      $('[data-cancel]', view).addEventListener('click', askCancel);
      $('[data-change]', view).addEventListener('click', () => (isStay ? editStay() : editAppt()));
    }
    function askCancel() {
      const ed = $('[data-edit]', view);
      ed.innerHTML = '<div class="bk__confirm" role="alertdialog" aria-labelledby="cq"><p id="cq">' + esc(T.m_cancel_q) + '</p><div class="btns"><button type="button" class="btn btn--dark" data-yes><span>' + esc(T.m_cancel_yes) + '</span></button><button type="button" class="btn btn--ink" data-no><span>' + esc(T.m_keep) + '</span></button></div></div>';
      $('[data-yes]', ed).focus();
      $('[data-no]', ed).addEventListener('click', () => { ed.innerHTML = ''; });
      $('[data-yes]', ed).addEventListener('click', async e => {
        busy(e.currentTarget, true);
        const r = await api('public/booking/cancel', { method: 'POST', headers: H });
        if (!r.ok) { busy(e.currentTarget, false); say(errText(r.data), 'error'); return; }
        B = r.data; render(); say(T.m_cancelled, 'ok');
      });
    }
    function editStay() {
      const ed = $('[data-edit]', view);
      const maxG = Math.max(1, ...C.room_types.map(x => x.max_guests));
      ed.innerHTML = '<form class="bk__edit" novalidate><div class="fields fields--3">' +
        '<div class="field"><label for="m-ci">' + esc(T.m_checkin) + '</label><input type="date" id="m-ci" min="' + C.today + '" value="' + B.check_in + '" required></div>' +
        '<div class="field"><label for="m-co">' + esc(T.m_checkout) + '</label><input type="date" id="m-co" min="' + addDays(C.today, 1) + '" value="' + B.check_out + '" required></div>' +
        '<div class="field"><label for="m-gn">' + esc(T.m_guests) + '</label><select id="m-gn">' + Array.from({ length: maxG }, (_, i) => i + 1).map(n => '<option' + (n === B.guests ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></div>' +
        '<div class="field field--wide"><label for="m-rt">' + esc(T.m_room_type) + '</label><select id="m-rt">' + C.room_types.map(x => '<option value="' + esc(x.code) + '"' + (x.code === B.room_type.code ? ' selected' : '') + '>' + esc(L(x.content.name)) + '</option>').join('') + '</select></div>' +
        '</div><div class="btns"><button class="btn btn--gold" type="submit"><span>' + esc(T.m_save) + '</span></button><button class="btn btn--ink" type="button" data-no><span>' + esc(T.m_close) + '</span></button></div></form>';
      const f = $('form', ed);
      $('#m-ci', f).focus();
      $('[data-no]', f).addEventListener('click', () => { ed.innerHTML = ''; });
      f.addEventListener('submit', async e => {
        e.preventDefault();
        const ci = $('#m-ci', f).value, co = $('#m-co', f).value;
        if (!ci || !co || co <= ci) { say(T.dates_order, 'error'); return; }
        const btn = $('button[type=submit]', f);
        busy(btn, true);
        const r = await api('public/booking/change', { method: 'POST', headers: H, body: { check_in: ci, check_out: co, guests: +$('#m-gn', f).value, room_type: $('#m-rt', f).value } });
        busy(btn, false);
        if (!r.ok) {
          const alts = r.data.alternatives || [];
          say(errText(r.data), 'error', alts.length ? '<p>' + esc(T.alts_rooms) + ' ' + alts.map(a => esc(L(a.name))).join(', ') + '</p>' : '');
          return;  // the form keeps what the guest typed; the booking is unchanged
        }
        B = r.data; render(); say(T.m_saved, 'ok');
      });
    }
    function editAppt() {
      const ed = $('[data-edit]', view);
      let pickM = null;
      ed.innerHTML = '<form class="bk__edit" novalidate><div class="fields fields--3"><div class="field"><label for="m-d">' + esc(T.m_date) + '</label><input type="date" id="m-d" min="' + C.today + '" max="' + addDays(C.today, 60) + '" value="' + B.date + '"></div></div>' +
        '<p class="hint">' + esc(T.local_time) + '</p><div class="bk__slots" data-ms role="group" aria-label="' + esc(T.pick_time) + '"></div>' +
        '<div class="btns"><button class="btn btn--gold" type="submit"><span>' + esc(T.m_save) + '</span></button><button class="btn btn--ink" type="button" data-no><span>' + esc(T.m_close) + '</span></button></div></form>';
      const f = $('form', ed), d = $('#m-d', f), box2 = $('[data-ms]', f);
      async function slots() {
        box2.innerHTML = '<p class="hint">' + esc(T.loading) + '</p>';
        const r = await api('public/spa/manage-slots?date=' + d.value, { headers: H });
        if (!r.ok) { box2.innerHTML = ''; say(errText(r.data), 'error'); return; }
        const sl = r.data.slots;
        box2.innerHTML = sl.length ? sl.map(s => '<button type="button" class="slot" aria-pressed="' + (s.start_min === pickM) + '" data-m="' + s.start_min + '">' + esc(s.time) + '</button>').join('') : '<p class="bk__msg">' + icon('i-alert') + '<span>' + esc(T.no_slots) + '</span></p>';
        $$('.slot', box2).forEach(b => b.addEventListener('click', () => { pickM = +b.dataset.m; $$('.slot', box2).forEach(o => o.setAttribute('aria-pressed', String(o === b))); }));
      }
      d.addEventListener('change', () => { pickM = null; slots(); });
      $('[data-no]', f).addEventListener('click', () => { ed.innerHTML = ''; });
      f.addEventListener('submit', async e => {
        e.preventDefault();
        if (pickM === null) { say(T.pick_time, 'error'); return; }
        const btn = $('button[type=submit]', f);
        busy(btn, true);
        const r = await api('public/booking/change', { method: 'POST', headers: H, body: { date: d.value, start_min: pickM } });
        busy(btn, false);
        if (!r.ok) { say(errText(r.data), 'error'); slots(); return; }
        B = r.data; render(); say(T.m_saved, 'ok');
      });
      d.focus();
      slots();
    }
    load();
  }
})();
