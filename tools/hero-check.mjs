// Home hero + header geometry check: hero text must not touch the arch rings; header controls share one height.
//   node tools/hero-check.mjs width height [mobile]
import { launch } from './cdp.mjs';

const [W, H, mob] = process.argv.slice(2);
const b = await launch({ width: +W, height: +H, mobile: mob === 'mobile' });
await b.go((process.env.BASE || 'http://127.0.0.1:8765/') + 'index.html');
await b.sleep(600);
const r = await b.eval(`(() => {
  const vis = e => e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0;
  const rings = [...document.querySelectorAll('.hero__ring')].filter(vis).map(e => e.getBoundingClientRect());
  const outer = rings.reduce((a, x) => ({ l: Math.min(a.l, x.left), r: Math.max(a.r, x.right), t: Math.min(a.t, x.top) }), { l: 1e9, r: -1e9, t: 1e9 });
  const blocks = ['.hero__left', '.hero__right'].map(s => document.querySelector(s)).filter(vis);
  const overlap = [];
  const portrait = matchMedia('(max-width: 980px)').matches;
  blocks.forEach(bl => bl.querySelectorAll('h1, p, a, li, .btns, .live, .hero__chip').forEach(el => {
    if (!vis(el)) return;
    const x = el.getBoundingClientRect();
    if (portrait) { if (x.bottom > outer.t + 2 && x.top < outer.t + 40 && el.closest('.hero__left')) overlap.push(el.className || el.tagName); }
    else if ((bl.classList.contains('hero__left') && x.right > outer.l - 4) || (bl.classList.contains('hero__right') && x.left < outer.r + 4)) overlap.push((el.className || el.tagName) + ' ' + Math.round(x.left) + '-' + Math.round(x.right));
  }));
  const ctl = [...document.querySelectorAll('.header__tools > *')].filter(vis).map(e => (e.className.split(' ')[0] || e.tagName) + ':' + Math.round(e.getBoundingClientRect().height));
  const brand = document.querySelector('.brand').getBoundingClientRect(), burger = document.querySelector('.burger').getBoundingClientRect();
  const star = document.querySelector('.hero__apex use');
  return { rings: Math.round(outer.l) + '..' + Math.round(outer.r) + ' top ' + Math.round(outer.t), overlap, controls: ctl.join(' '), edges: Math.round(brand.left) + ' / ' + Math.round(innerWidth - burger.right), sideStars: document.querySelectorAll('.hero__apex use').length };
})()`);
console.log(`${W}x${H}${mob ? ' mobile' : ''}`, JSON.stringify(r), r.overlap.length ? 'RED' : 'GREEN');
await b.close();
process.exit(r.overlap.length ? 1 : 0);
