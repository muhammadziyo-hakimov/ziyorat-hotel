/* Ziyorat Luxury — interactions.
   Libraries (local, assets/vendor): GSAP + ScrollTrigger + SplitText, Lenis.
   Rule: nothing is hidden unless the animation that reveals it is already set up,
   and reveals are triggered by watching an element that is never clipped itself. */
(function () {
  'use strict';
  const root = document.documentElement;
  const $ = (s, c) => (c || document).querySelector(s);
  const $$ = (s, c) => Array.from((c || document).querySelectorAll(s));
  const reduce = root.classList.contains('reduced');
  const G = window.gsap, ST = window.ScrollTrigger, Split = window.SplitText;
  const anim = !!(G && ST) && !reduce;
  const fine = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const gateOn = !root.classList.contains('gate-off');
  const lang = root.lang || 'ru';
  if (anim) G.registerPlugin(ST, ...(Split ? [Split] : []));

  /* ---------- Video: AV1 when the browser can decode it, H.264 otherwise ---------- */
  const probe = document.createElement('video');
  const av1 = !!probe.canPlayType && probe.canPlayType('video/mp4; codecs="av01.0.08M.08"') !== '';
  const srcFor = base => base + (av1 ? '-av1.mp4' : '.mp4');
  const play = v => { if (reduce) return; const p = v.play(); if (p && p.catch) p.catch(() => {}); };
  // if a browser claims AV1 but cannot decode it, fall back to H.264 once
  function setSrc(v, base) {
    v.src = srcFor(base);
    if (av1) v.addEventListener('error', () => { if (/-av1\.mp4$/.test(v.src)) { v.src = base + '.mp4'; play(v); } }, { once: true });
  }
  function load(v) { if (!v.dataset.loaded && v.dataset.src) { setSrc(v, v.dataset.src); v.dataset.loaded = '1'; } }
  const lazyVideos = $$('video[data-src]');
  if ('IntersectionObserver' in window) {
    const vio = new IntersectionObserver(es => es.forEach(e => {
      if (e.isIntersecting) { load(e.target); play(e.target); } else if (!e.target.paused) e.target.pause();
    }), { rootMargin: '200px 0px' });
    lazyVideos.forEach(v => vio.observe(v));
  } else lazyVideos.forEach(v => { load(v); play(v); });

  /* ---------- Smooth scroll ---------- */
  let lenis = null;
  if (!reduce && window.Lenis) {
    lenis = new window.Lenis({ lerp: 0.095, smoothWheel: true });
    if (anim) { lenis.on('scroll', ST.update); G.ticker.add(t => lenis.raf(t * 1000)); G.ticker.lagSmoothing(0); }
    else { const raf = t => { lenis.raf(t); requestAnimationFrame(raf); }; requestAnimationFrame(raf); }
  }
  const headerH = () => (window.innerWidth < 640 ? 64 : 76);
  function scrollToY(y) { if (lenis) lenis.scrollTo(y, { duration: 1.4 }); else window.scrollTo({ top: y, behavior: reduce ? 'auto' : 'smooth' }); }
  document.addEventListener('click', e => {
    const a = e.target.closest('a[href^="#"]');
    if (!a || a.getAttribute('href').length < 2) return;
    const t = document.getElementById(a.getAttribute('href').slice(1));
    if (!t) return;
    e.preventDefault();
    scrollToY(t.getBoundingClientRect().top + window.scrollY - headerH());
    if (t.id === 'main') t.setAttribute('tabindex', '-1'), t.focus({ preventScroll: true });
  });
  $$('[data-totop]').forEach(b => b.addEventListener('click', () => scrollToY(0)));

  /* ---------- Page-change veil ---------- */
  const veil = $('.veil');
  document.addEventListener('click', e => {
    const a = e.target.closest('a[href]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if ((a.target && a.target !== '_self') || a.hasAttribute('download') || a.hasAttribute('data-lb')) return;
    const href = a.getAttribute('href');
    if (!/\.html([?#].*)?$/.test(href) || /^[a-z]+:/i.test(href)) return;
    const url = new URL(a.href, location.href);
    if (url.pathname === location.pathname && url.hash) return;
    e.preventDefault();
    try { sessionStorage.setItem('zl-veil', '1'); } catch (_) { /* private mode: no veil on arrival */ }
    veil.classList.add('is-on');
    setTimeout(() => { location.href = a.href; }, reduce ? 0 : 560);
  });
  window.addEventListener('pageshow', e => { if (e.persisted) { veil.classList.remove('is-on'); root.classList.remove('veil-in'); } });

  /* ---------- Header, progress bar ---------- */
  const header = $('[data-header]'), bar = $('.progress span');
  let lastY = window.scrollY, ticking = false;
  function onScroll() {
    const y = window.scrollY, vh = window.innerHeight;
    header.classList.toggle('is-solid', y > 40);
    if (!root.classList.contains('menu-open')) {
      if (y > vh * 0.9 && y > lastY + 3) header.classList.add('is-hidden');
      else if (y < lastY - 3 || y < vh * 0.9) header.classList.remove('is-hidden');
    }
    const max = document.documentElement.scrollHeight - vh;
    if (bar) bar.style.transform = 'scaleX(' + (max > 0 ? Math.min(1, y / max) : 0).toFixed(4) + ')';
    lastY = y; ticking = false;
  }
  window.addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
  onScroll();

  // one set of booking actions on phones: the bottom bar steps aside while the hero buttons are on screen
  const heroCtas = $$('[data-hero] .btns, .hero__mobile-ctas');
  if (heroCtas.length && $('.mbar') && 'IntersectionObserver' in window) {
    const seen = new Set();
    const io = new IntersectionObserver(es => {
      es.forEach(e => { if (e.isIntersecting && e.target.offsetParent) seen.add(e.target); else seen.delete(e.target); });
      root.classList.toggle('mbar-off', seen.size > 0);
    });
    heroCtas.forEach(el => io.observe(el));
  }

  /* ---------- Full-screen menu ---------- */
  const menu = $('#menu'), toggle = $('[data-menu-toggle]');
  // the section pictures load when the menu first opens, and never on phones, where they are not shown
  let previews = false;
  function loadPreviews() {
    if (previews || !$('.menu__arch', menu).offsetParent) return;
    previews = true;
    $$('[data-img]', menu).forEach(a => { new Image().src = a.dataset.img; });
  }
  function setMenu(open) {
    toggle.setAttribute('aria-expanded', String(open));
    if (toggle.dataset.open) toggle.setAttribute('aria-label', open ? toggle.dataset.close : toggle.dataset.open);
    root.classList.toggle('menu-open', open);
    if (open) {
      menu.hidden = false;
      loadPreviews();
      requestAnimationFrame(() => requestAnimationFrame(() => menu.classList.add('is-open')));
      if (lenis) lenis.stop();
      document.body.style.overflow = 'hidden';
      setTimeout(() => { const f = $('a', menu); if (f) f.focus({ preventScroll: true }); }, 400);
    } else {
      menu.classList.remove('is-open');
      if (lenis) lenis.start();
      document.body.style.overflow = '';
      setTimeout(() => { if (!menu.classList.contains('is-open')) menu.hidden = true; }, 950);
    }
  }
  if (menu && toggle) {
    toggle.addEventListener('click', () => setMenu(toggle.getAttribute('aria-expanded') !== 'true'));
    $$('.menu__nav a', menu).forEach((a, i) => { a.firstElementChild.style.transitionDelay = (0.25 + i * 0.045) + 's'; });
    const prev = $('.menu__arch img', menu);
    $$('[data-img]', menu).forEach(a => {
      a.addEventListener('mouseenter', () => { prev.style.opacity = 0; setTimeout(() => { prev.src = a.dataset.img; prev.style.opacity = 1; }, 160); });
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && root.classList.contains('menu-open')) { setMenu(false); toggle.focus(); } });
  }

  /* ---------- Reveals (watch the unclipped element, animate what is inside) ---------- */
  function onEnter(el, fn, margin) {
    if (!('IntersectionObserver' in window)) { fn(); return; }
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); fn(); } }, { rootMargin: margin || '0px 0px -6% 0px' });
    io.observe(el);
  }
  if (anim) {
    // headings: lines rise out of a mask
    $$('[data-split]').forEach(el => {
      if (!Split) return;
      Split.create(el, { type: 'lines', mask: 'lines', linesClass: 'split-line', autoSplit: true, reduceWhiteSpace: false, wordDelimiter: ' ', onSplit(self) {
        const tw = G.from(self.lines, { yPercent: 115, duration: 1.25, ease: 'expo.out', stagger: 0.09, paused: true });
        onEnter(el, () => tw.play());
        return tw;
      } });
    });
    // text and blocks fade up
    $$('[data-reveal]').forEach(el => {
      const tw = G.from(el, { y: 36, autoAlpha: 0, duration: 1.1, ease: 'power3.out', paused: true, delay: +(el.dataset.delay || 0) });
      onEnter(el, () => tw.play());
    });
    $$('[data-reveal-group]').forEach(g => {
      const tw = G.from(g.children, { y: 40, autoAlpha: 0, duration: 1.05, ease: 'power3.out', stagger: 0.09, paused: true });
      onEnter(g, () => tw.play());
    });
    // arch frames: media rises from below inside the arch, gold outline draws in
    $$('.frame:not([data-static])').forEach(f => {
      const media = $('.frame__clip > img, .frame__clip > video', f);
      if (!media) return;
      const endScale = media.hasAttribute('data-parallax') ? 1.18 : 1;
      const tl = G.timeline({ paused: true })
        .fromTo(media, { clipPath: 'inset(100% 0% 0% 0%)', scale: 1.35 }, { clipPath: 'inset(0% 0% 0% 0%)', scale: endScale, duration: 1.7, ease: 'expo.out' });
      const line = $('.frame__line', f);
      if (line) tl.from(line, { autoAlpha: 0, scale: 0.94, transformOrigin: '50% 100%', duration: 1.4, ease: 'power3.out' }, 0.25);
      onEnter(f, () => tl.play());
    });
    // ornaments unfurl from their centre star
    $$('[data-draw]').forEach(el => {
      const tw = G.fromTo(el, { clipPath: 'inset(0% 50% 0% 50%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 1.6, ease: 'power3.inOut', paused: true });
      onEnter(el, () => tw.play());
    });
    // slow parallax for images marked data-parallax
    $$('[data-parallax]').forEach(el => {
      G.fromTo(el, { yPercent: -7 }, { yPercent: 7, ease: 'none', scrollTrigger: { trigger: el.closest('.frame') || el, start: 'top bottom', end: 'bottom top', scrub: true } });
    });
    // rosettes turn with the scroll
    $$('[data-spin]').forEach(el => {
      G.to(el, { rotation: 140, ease: 'none', scrollTrigger: { trigger: el.closest('section,footer') || el, start: 'top bottom', end: 'bottom top', scrub: 1 } });
    });
    // number counters
    $$('[data-count]').forEach(el => {
      const to = +el.dataset.count, o = { v: 0 };
      el.textContent = '0';
      const tw = G.to(o, { v: to, duration: 2, ease: 'power2.out', paused: true, onUpdate: () => { el.textContent = Math.round(o.v); } });
      onEnter(el, () => tw.play());
    });
    // big statement: words light up as you read
    $$('[data-words]').forEach(el => {
      if (!Split) return;
      const s = Split.create(el, { type: 'words', wordsClass: 'w' });
      G.to(s.words, { opacity: 1, stagger: 0.08, ease: 'none', scrollTrigger: { trigger: el, start: 'top 78%', end: 'bottom 50%', scrub: true } });
    });
    // next-page teaser image drifts
    // (scaled up, so the drift never shows a strip of background)
    $$('.next img').forEach(im => G.fromTo(im, { yPercent: -8, scale: 1.2 }, { yPercent: 8, scale: 1.2, ease: 'none', scrollTrigger: { trigger: im.parentElement, start: 'top bottom', end: 'bottom top', scrub: true } }));
    window.addEventListener('load', () => ST.refresh());
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => ST.refresh());
  }

  /* ---------- Home hero: portal + scene captions ---------- */
  const hero = $('[data-hero]');
  if (hero) {
    const v = $('[data-hero-video]', hero);
    const portrait = window.matchMedia('(max-aspect-ratio: 1/1)').matches;
    const base = v.dataset.base + (portrait ? '-mobile' : '-desktop');
    // tall screens: lower the arch so its rings sit under the title instead of crossing it (the veil is drawn far beyond the view)
    if (portrait) $('.hero__veil', hero).setAttribute('viewBox', '0 -190 1600 1190');
    v.poster = base + '.webp';
    if (reduce) v.autoplay = false;  // reduced motion: the still poster stays, the scene buttons can still play it
    setSrc(v, base);
    play(v);
    const btns = $$('.scenes button', hero);
    // scene ranges in seconds (see tools/make_hero.py): [start, end, caption index]
    const R = [[0, 2.1, 0], [2.1, 3.95, 1], [3.95, 5.65, 2], [5.65, 6.45, 1], [6.45, 7.75, 3], [7.75, 99, 4]];
    let cur = -1;
    (function sync() {
      if (btns.length && !v.paused) {
        const t = v.currentTime, r = R.find(x => t >= x[0] && t < x[1]) || R[0];
        if (r[2] !== cur) { btns.forEach((b, i) => { b.classList.toggle('is-on', i === r[2]); b.style.setProperty('--sp', 0); }); cur = r[2]; }
        const end = Math.min(r[1], v.duration || r[1]);
        btns[cur].style.setProperty('--sp', Math.min(1, (t - r[0]) / (end - r[0])).toFixed(3));
      }
      requestAnimationFrame(sync);
    })();
    btns.forEach((b, i) => b.addEventListener('click', () => { const r = R.find(x => x[2] === i); v.currentTime = r[0] + 0.05; play(v); }));
    if (anim) {
      const d = gateOn ? 2.05 : 0.35;
      const title = $('.display__main', hero);
      if (Split && title) {
        const s = Split.create(title, { type: 'chars', mask: 'chars' });
        // once the letters have risen, put the plain word back: no letter boxes left to clip the top of the Z
        G.from(s.chars, { yPercent: 110, duration: 1.3, ease: 'expo.out', stagger: 0.06, delay: d, onComplete: () => s.revert() });
      }
      G.from('.hero__ring, .hero__apex', { autoAlpha: 0, scale: 0.92, svgOrigin: '800 1000', duration: 1.8, ease: 'expo.out', stagger: 0.12, delay: d - 0.2 });
      G.from($$('.hero__place, .display__sub, .hero__lead, .hero__left .btns, .hero__right > *, .hero__cue', hero), { y: 26, autoAlpha: 0, duration: 1.1, ease: 'power3.out', stagger: 0.08, delay: d + 0.35 });
      G.timeline({ scrollTrigger: { trigger: hero, start: 'top top', end: 'bottom bottom', scrub: 0.7 } })
        .to('.hero__portal', { scale: portrait ? 3.2 : 4.6, svgOrigin: '800 1000', ease: 'power2.in', duration: 1 }, 0)
        .to(v, { scale: 1, ease: 'none', duration: 1 }, 0)
        .to($$('.hero__left, .hero__right, .hero__cue', hero), { autoAlpha: 0, y: -50, ease: 'power1.in', duration: 0.35 }, 0)
        .to('.hero__fill', { opacity: 0, ease: 'power1.in', duration: 0.45 }, 0.55);
    }
  }

  /* ---------- Home: facilities list with a floating arch preview ---------- */
  const fac = $('[data-fac]'), float = $('.fac-float');
  if (fac && float && fine && G) {
    const imgs = $$('img', float), name = $('.fac-float__name', float), info = $('.fac-float__info', float);
    const xTo = G.quickTo(float, 'x', { duration: 0.5, ease: 'power3' }), yTo = G.quickTo(float, 'y', { duration: 0.5, ease: 'power3' });
    $$('.fac__link', fac).forEach((a, i) => a.addEventListener('mouseenter', () => {
      imgs.forEach((im, j) => { im.style.opacity = i === j ? 1 : 0; });
      name.textContent = $('.fac__name', a).textContent;
      info.textContent = a.dataset.info || '';
      float.classList.add('is-on');
    }));
    // a small card that drops below-right of the pointer and flips to stay on screen
    fac.addEventListener('mousemove', e => {
      const w = float.offsetWidth, h = float.offsetHeight;
      xTo(e.clientX + 24 + w > innerWidth ? e.clientX - 24 - w : e.clientX + 24);
      yTo(e.clientY + 24 + h > innerHeight ? e.clientY - 24 - h : e.clientY + 24);
    });
    fac.addEventListener('mouseleave', () => float.classList.remove('is-on'));
  }

  /* ---------- Home: a day at Ziyorat. The whole day fits one screen, so it can stay pinned
     while the sun crosses the sky and each part of the day lights up in turn. ---------- */
  const day = $('[data-day]');
  if (day && anim) {
    G.matchMedia().add('(min-width: 981px) and (min-height: 600px)', () => {
      const sun = $('.day__sun', day), sky = $('.day__sky', day), panels = $$('.day__panel', day);
      const apply = t => {
        const w = sky.clientWidth, h = sky.clientHeight;
        const x = ((1 - t) * (1 - t) * 40 + 2 * (1 - t) * t * 500 + t * t * 960) / 1000 * w;
        const y = ((1 - t) * (1 - t) * 280 + 2 * (1 - t) * t * -120 + t * t * 280) / 300 * h;
        G.set(sun, { x, y });
        const night = t > 0.8;
        sun.classList.toggle('is-moon', night);
        day.style.setProperty('--sx', x + 'px');
        day.style.setProperty('--sy', y + 'px');
        day.style.setProperty('--glow', (night ? 0.07 : 0.06 + 0.2 * Math.sin(Math.PI * t / 0.8)).toFixed(3));
        const k = Math.min(panels.length - 1, Math.floor(t * panels.length));
        panels.forEach((p, i) => p.classList.toggle('is-now', i === k));
      };
      day.classList.add('is-live');
      apply(0);
      // pin only when the section really fits the window; otherwise the sun moves as the section scrolls past
      const fits = day.offsetHeight <= window.innerHeight + 4;
      const o = { t: 0 };
      const tl = G.timeline({ scrollTrigger: { trigger: day, start: fits ? 'top top' : 'top 80%', end: fits ? () => '+=' + Math.round(window.innerHeight * 1.5) : 'bottom 30%',
        pin: fits, scrub: 0.6, invalidateOnRefresh: true } })
        .to(o, { t: 1, ease: 'none', onUpdate: () => apply(o.t) });
      return () => { tl.scrollTrigger.kill(); tl.kill(); day.classList.remove('is-live'); panels.forEach(p => p.classList.remove('is-now')); };
    });
  }

  /* ---------- Ambient life: a few gold stars drift slowly through the patterned sections ---------- */
  if (!reduce) $$('.sec--girih, .phero, .day').forEach(sec => {
    const box = document.createElement('div');
    box.className = 'motes';
    box.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 7; i++) {
      const z = 6 + Math.random() * 10;
      box.insertAdjacentHTML('beforeend', `<svg class="mote" style="left:${(Math.random() * 100).toFixed(1)}%;top:${(15 + Math.random() * 80).toFixed(1)}%;width:${z.toFixed(0)}px;height:${z.toFixed(0)}px;animation-duration:${(16 + Math.random() * 16).toFixed(1)}s;animation-delay:-${(Math.random() * 30).toFixed(1)}s"><use href="#star"/></svg>`);
    }
    sec.prepend(box);
  });

  /* ---------- Drag-to-scroll rows (rooms on phones, day story on phones) ---------- */
  $$('[data-drag]').forEach(row => {
    let down = false, x0 = 0, s0 = 0;
    row.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse') return; down = true; x0 = e.clientX; s0 = row.scrollLeft; });
    window.addEventListener('pointerup', () => { down = false; });
    row.addEventListener('pointermove', e => { if (down) row.scrollLeft = s0 - (e.clientX - x0); });
  });

  /* ---------- Magnetic buttons + custom cursor ---------- */
  if (fine && G && !reduce) {
    $$('[data-magnetic]').forEach(el => {
      const xTo = G.quickTo(el, 'x', { duration: 0.5, ease: 'power3' }), yTo = G.quickTo(el, 'y', { duration: 0.5, ease: 'power3' });
      el.addEventListener('mousemove', e => { const r = el.getBoundingClientRect(); xTo((e.clientX - r.left - r.width / 2) * 0.25); yTo((e.clientY - r.top - r.height / 2) * 0.35); });
      el.addEventListener('mouseleave', () => { xTo(0); yTo(0); });
    });
    const cur = $('.cursor'), label = $('.cursor__label', cur);
    const cx = G.quickTo(cur, 'x', { duration: 0.35, ease: 'power3' }), cy = G.quickTo(cur, 'y', { duration: 0.35, ease: 'power3' });
    window.addEventListener('mousemove', e => { cx(e.clientX); cy(e.clientY); }, { passive: true });
    document.addEventListener('mouseover', e => {
      const lab = e.target.closest('[data-cursor]');
      cur.classList.toggle('is-label', !!lab);
      if (lab) label.textContent = lab.dataset.cursor;
      cur.classList.toggle('is-link', !lab && !!e.target.closest('a, button, [role="tab"]'));
    });
    document.addEventListener('mouseleave', () => G.set(cur, { autoAlpha: 0 }));
    document.addEventListener('mouseenter', () => G.set(cur, { autoAlpha: 1 }));
  }

  /* ---------- Lightbox (photos and videos, grouped) ---------- */
  const lb = $('.lightbox'), stage = $('.lightbox__stage', lb), cap = $('.lightbox__caption', lb), count = $('.lightbox__count', lb);
  let group = [], idx = 0, lastFocus = null;
  function show(i) {
    idx = (i + group.length) % group.length;
    const it = group[idx], im = $('img', it);
    stage.innerHTML = '';
    let node;
    if (it.dataset.video) {
      node = document.createElement('video');
      Object.assign(node, { muted: true, loop: true, playsInline: true, controls: true, autoplay: true });
      node.src = srcFor(it.dataset.video);
    } else {
      node = new Image();
      node.src = it.dataset.full || it.getAttribute('href');
      node.alt = im ? im.alt : '';
    }
    stage.appendChild(node);
    cap.textContent = it.dataset.caption || (im ? im.alt : '');
    count.textContent = (idx + 1) + ' / ' + group.length;
  }
  function openLb(it) {
    const name = it.dataset.lb;
    group = $$('[data-lb="' + name + '"]').filter(x => !x.closest('[hidden]') && !x.hidden);
    lastFocus = document.activeElement;
    show(group.indexOf(it));
    lb.hidden = false;
    requestAnimationFrame(() => lb.classList.add('is-open'));
    if (lenis) lenis.stop();
    document.body.style.overflow = 'hidden';
    $('.lightbox__close', lb).focus();
  }
  function closeLb() {
    lb.classList.remove('is-open');
    if (lenis) lenis.start();
    document.body.style.overflow = '';
    setTimeout(() => { lb.hidden = true; stage.innerHTML = ''; }, 350);
    if (lastFocus) lastFocus.focus({ preventScroll: true });
  }
  document.addEventListener('click', e => {
    const it = e.target.closest('[data-lb]');
    if (it) { e.preventDefault(); openLb(it); }
  });
  $('.lightbox__close', lb).addEventListener('click', closeLb);
  $('.lightbox__prev', lb).addEventListener('click', () => show(idx - 1));
  $('.lightbox__next', lb).addEventListener('click', () => show(idx + 1));
  lb.addEventListener('click', e => { if (e.target === lb || e.target === stage) closeLb(); });
  let tx = null;
  lb.addEventListener('touchstart', e => { tx = e.touches[0].clientX; }, { passive: true });
  lb.addEventListener('touchend', e => { if (tx === null) return; const dx = e.changedTouches[0].clientX - tx; if (Math.abs(dx) > 50) show(idx + (dx < 0 ? 1 : -1)); tx = null; });
  document.addEventListener('keydown', e => {
    if (lb.hidden) return;
    if (e.key === 'Escape') closeLb();
    else if (e.key === 'ArrowLeft') show(idx - 1);
    else if (e.key === 'ArrowRight') show(idx + 1);
    else if (e.key === 'Tab') {
      const f = $$('button', lb), first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });

  // a photo picked in the home page strip opens right away in the gallery
  const deep = /#img=([a-z0-9-]+)/.exec(location.hash);
  if (deep) {
    const it = $$('[data-lb]').find(a => (a.getAttribute('href') || '').endsWith('/' + deep[1] + '.webp'));
    if (it) { it.scrollIntoView({ block: 'center' }); openLb(it); lastFocus = it; }
  }

  /* ---------- Room galleries ---------- */
  $$('[data-room]').forEach(room => {
    const main = $$('.room__main img', room), thumbs = $$('.room__thumbs button', room), tl = ($('.room__thumbs', room) || {}).dataset;
    if (tl && tl.label) thumbs.forEach((t, i) => t.setAttribute('aria-label', tl.label.replace('{n}', i + 1).replace('{t}', thumbs.length)));
    thumbs.forEach((t, i) => t.addEventListener('click', () => {
      main[i].sizes = '(max-width: 900px) 90vw, 42vw';  // hidden photos wait in the small size; the sharp one loads when chosen
      main.forEach((im, j) => { im.style.opacity = i === j ? 1 : 0; im.style.transform = i === j ? 'scale(1.04)' : 'scale(1)'; });
      thumbs.forEach((x, j) => x.setAttribute('aria-pressed', String(i === j)));
      $('.room__main', room).dataset.i = i;
      const row = t.parentElement; row.scrollTo({ left: t.offsetLeft - row.offsetLeft - (row.clientWidth - t.offsetWidth) / 2, behavior: reduce ? 'auto' : 'smooth' });  // the chosen one never stays half hidden
    }));
    const opener = $('.room__main', room);
    opener.addEventListener('click', () => { const links = $$('[data-lb]', room); const it = links[+(opener.dataset.i || 0)]; if (it) openLb(it); });
    opener.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); opener.click(); } });
  });

  /* ---------- Tabs (spa menu) and accordions ---------- */
  $$('[role="tablist"]').forEach(list => {
    const tabs = $$('[role="tab"]', list);
    function select(t, focus) {
      tabs.forEach(x => {
        const on = x === t, p = document.getElementById(x.getAttribute('aria-controls'));
        x.setAttribute('aria-selected', String(on)); x.tabIndex = on ? 0 : -1; p.hidden = !on;
        if (on && anim) G.from(p.children[0] ? p.children[0].children : [], { y: 20, autoAlpha: 0, stagger: 0.04, duration: 0.7, ease: 'power3.out' });
      });
      if (focus) t.focus();
      if (anim) ST.refresh();
    }
    tabs.forEach((t, i) => {
      t.addEventListener('click', () => select(t));
      t.addEventListener('keydown', e => {
        const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (d) { e.preventDefault(); select(tabs[(i + d + tabs.length) % tabs.length], true); }
      });
    });
  });
  $$('button.svc__head').forEach(h => h.addEventListener('click', () => {
    h.setAttribute('aria-expanded', String(h.getAttribute('aria-expanded') !== 'true'));
    if (anim) setTimeout(() => ST.refresh(), 650);
  }));

  /* ---------- Hammam or sauna? ---------- */
  $$('[data-cmp]').forEach(box => {
    const btns = $$('.toggle button', box), states = $$('[data-state]', box), imgs = $$('.cmp__media img', box), tg = $('.toggle', box);
    function set(i) {
      tg.dataset.side = i;
      btns.forEach((b, j) => b.setAttribute('aria-pressed', String(i === j)));
      imgs.forEach((im, j) => im.classList.toggle('is-on', i === j));
      states.forEach((s, j) => {
        s.hidden = i !== j;
        if (i === j) $$('.gauge__bar i', s).forEach(b => { b.style.setProperty('--v', '0%'); requestAnimationFrame(() => requestAnimationFrame(() => b.style.setProperty('--v', b.dataset.v + '%'))); });
        if (i === j && anim) G.from($$('.gauge, .cmp__list li, .cmp__text', s), { y: 18, autoAlpha: 0, stagger: 0.05, duration: 0.7, ease: 'power3.out' });
      });
    }
    btns.forEach((b, i) => b.addEventListener('click', () => set(i)));
    onEnter(box, () => set(0));
  });

  /* ---------- Gallery filter ---------- */
  const gal = $('[data-gal]');
  if (gal) {
    const items = $$('.gal__item', gal), fbtns = $$('[data-filter]');
    fbtns.forEach(b => b.addEventListener('click', () => {
      const f = b.dataset.filter;
      fbtns.forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      items.forEach(it => { it.hidden = !(f === 'all' || it.dataset.cat.split(' ').includes(f)); });
      if (anim) { G.from(items.filter(it => !it.hidden), { y: 30, autoAlpha: 0, stagger: 0.03, duration: 0.6, ease: 'power3.out' }); ST.refresh(); }
    }));
  }

  /* ---------- Marquee: duplicate rows so the loop is seamless ---------- */
  $$('.marquee__row').forEach(row => {
    Array.from(row.children).forEach(ch => { const c = ch.cloneNode(true); c.setAttribute('aria-hidden', 'true'); c.tabIndex = -1; row.appendChild(c); });
  });

  /* ---------- Fergana local time + live weather (Open-Meteo, no key) ---------- */
  const lives = $$('[data-live]');
  if (lives.length) {
    const locale = lang === 'en' ? 'en-GB' : lang === 'uz' ? 'uz-Latn-UZ' : 'ru-RU';
    let fmt;
    try { fmt = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Tashkent' }); }
    catch (_) { fmt = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tashkent' }); }
    const tick = () => { const s = fmt.format(new Date()); $$('[data-live-time]').forEach(b => { b.textContent = s; }); };
    tick(); setInterval(tick, 15000);
    const icon = (code, isDay) => code <= 1 ? (isDay ? 'i-sun' : 'i-moon') : code <= 48 ? 'i-cloud' : (code >= 71 && code <= 77) || code === 85 || code === 86 ? 'i-snowfall' : 'i-rain';
    const paint = w => {
      const t = Math.round(w.temperature_2m);
      const html = '<svg aria-hidden="true"><use href="#' + icon(w.weather_code, w.is_day) + '"/></svg>' + (t > 0 ? '+' : '') + t + '°C';
      $$('[data-live-weather]').forEach(i => { i.innerHTML = html; });
    };
    let cached = null;
    try { cached = JSON.parse(sessionStorage.getItem('zl-wx') || 'null'); } catch (_) { cached = null; }
    if (cached && Date.now() - cached.ts < 30 * 60e3) paint(cached.w);
    else if (window.fetch) {
      fetch('https://api.open-meteo.com/v1/forecast?latitude=40.39&longitude=71.78&current=temperature_2m,weather_code,is_day&timezone=Asia%2FTashkent')
        .then(r => (r.ok ? r.json() : Promise.reject(r.status)))
        .then(d => { if (!d || !d.current) return; paint(d.current); try { sessionStorage.setItem('zl-wx', JSON.stringify({ ts: Date.now(), w: d.current })); } catch (_) { /* ignore */ } })
        .catch(() => { /* weather is optional: the clock still works */ });
    }
  }

  /* ---------- Opening hours, season and prices from the booking system ----------
     The same hours the server uses for bookings. Without the server (file://) the page keeps its own text. */
  const dyn = $$('[data-hours], [data-season], [data-price]');
  const mainSrc = ($('script[src*="assets/js/main.js"]') || {}).src;
  if (dyn.length && mainSrc && location.protocol !== 'file:' && window.fetch) {
    const words = { ru: ['сегодня', 'сегодня закрыто', 'сум', 'закрыто до начала сезона'], en: ['today', 'closed today', 'UZS', 'closed until the season starts'], uz: ['bugun', 'bugun yopiq', 'soʻm', 'mavsum boshlanguncha yopiq'] }[lang] || ['', '', '', ''];
    const tag = { ru: 'ru-RU', en: 'en-GB', uz: 'uz-Latn-UZ' }[lang] || 'ru-RU';
    const preview = /[?&]preview=1/.test(location.search) ? '?preview=1' : '';
    fetch(mainSrc.replace(/assets\/js\/main\.js.*$/, '') + 'api/public/catalog' + preview, { credentials: 'same-origin' })
      .then(r => (r.ok ? r.json() : Promise.reject(r.status)))
      .then(c => {
        const fac = {};
        c.facilities.forEach(f => { fac[f.code] = f; });
        const wd = (new Date(c.today + 'T00:00:00Z').getUTCDay() + 6) % 7;  // Monday = 0, as on the server
        $$('[data-hours]').forEach(el => {
          const f = fac[el.dataset.hours];
          if (f && f.season_from && !f.in_season) { el.textContent = words[3]; return; }  // seasonal place out of season
          if (!f || !f.hours.length) return;  // no hours entered yet: keep the page text
          const today = f.hours.find(h => h.weekday === wd);
          const same = f.hours.length === 7 && f.hours.every(h => h.open === f.hours[0].open && h.close === f.hours[0].close);
          const wholeDayClosed = f.closed_today.some(x => x.from === '00:00' && x.to === '24:00');
          if (wholeDayClosed || !today) el.textContent = words[1];
          else el.textContent = today.open + ' – ' + today.close + (same ? '' : ' (' + words[0] + ')');
        });
        // Chrome has no Uzbek month names (prints "M06 1"), so Uzbek dates are spelled out here
        const UZM = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
        const dm = d => (lang === 'uz' ? d.getUTCDate() + '-' + UZM[d.getUTCMonth()] : new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(d));
        const md = s => dm(new Date('2000-' + s + 'T00:00:00Z'));
        $$('[data-season]').forEach(el => {
          const f = fac[el.dataset.season];
          if (f && f.season_from && f.season_to) el.textContent = md(f.season_from) + ' – ' + md(f.season_to);
        });
        // access rules only once the manager has confirmed them; otherwise the page keeps "ask reception"
        const A = {
          ru: { gi: 'Гостям отеля — входит в проживание', gp: 'Только гостям отеля, за отдельную плату', vi: 'Гостям отеля — входит в проживание; гостям города — по запросу на ресепшене', vp: 'Гостям отеля и гостям города, за отдельную плату', open: 'без записи', excl: 'индивидуальный сеанс {s} мин по записи на ресепшене', shared: 'сеанс {s} мин, до {c} человек, запись на ресепшене', closed: 'Закрыто' },
          en: { gi: 'Hotel guests: included in your stay', gp: 'Hotel guests only, charged separately', vi: 'Hotel guests: included in your stay; day visitors: ask reception', vp: 'Hotel guests and day visitors, charged separately', open: 'no booking needed', excl: 'private {s}-min session, book at reception', shared: '{s}-min session, up to {c} people, book at reception', closed: 'Closed' },
          uz: { gi: 'Mehmonxona mehmonlari uchun — narxga kiritilgan', gp: 'Faqat mehmonxona mehmonlari uchun, alohida toʻlov', vi: 'Mehmonxona mehmonlari uchun — narxga kiritilgan; shahar mehmonlari — resepshndan soʻrang', vp: 'Mehmonxona va shahar mehmonlari uchun, alohida toʻlov', open: 'yozilishsiz', excl: '{s} daqiqalik shaxsiy seans, resepshnda yoziling', shared: '{s} daqiqalik seans, {c} kishigacha, resepshnda yoziling', closed: 'Yopiq' },
        }[lang] || {};
        const day = s => dm(new Date(s + 'T00:00:00Z'));
        $$('[data-access]').forEach(el => {
          const f = fac[el.dataset.access];
          if (!f) return;
          if (f.rules) {
            const r = f.rules;
            const who = A[(r.guests_only ? 'g' : 'v') + (r.included ? 'i' : 'p')];
            const how = r.mode === 'open' ? A.open : r.mode === 'exclusive' && r.session_min ? A.excl : r.mode === 'shared' && r.session_min && r.capacity ? A.shared : '';
            el.textContent = who + (how ? '; ' + how.replace('{s}', r.session_min).replace('{c}', r.capacity) : '');
          }
          const box = el.closest('.hours');
          if (box && f.closures && f.closures.length && !$('[data-closures]', box)) {
            box.insertAdjacentHTML('beforeend', '<div data-closures><span></span><b></b></div>');
            const row = $('[data-closures]', box);
            row.firstChild.textContent = A.closed;
            row.lastChild.textContent = f.closures.map(x => (x.from === x.to ? day(x.from) : day(x.from) + ' – ' + day(x.to))).join(', ');
          }
        });
        const price = {};
        c.room_types.forEach(x => { price['room:' + x.code] = x.content.price; });
        c.treatments.forEach(x => { price['treatment:' + x.code] = x.content.price; });
        $$('[data-price]').forEach(el => {
          const ps = el.dataset.price.split(' ').map(k => price[k]);
          if (!ps.every(p => typeof p === 'number' && p > 0)) return;  // a missing rate keeps the "ask reception" text, never 0
          el.textContent = ps.map(p => new Intl.NumberFormat('ru-RU').format(p)).join(' / ') + ' ' + (el.dataset.unit || words[2]);
        });
      })
      .catch(() => { /* no server: the printed text stays */ });
  }
})();
