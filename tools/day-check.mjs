// Regression check for the home page "A day at Ziyorat" section (real motion on):
//  1. while the section fills the window, every panel caption is inside the viewport;
//  2. the section stays pinned while you scroll (so the sun's journey can be watched);
//  3. the sun actually moves and the highlighted part of the day changes.
//   node tools/day-check.mjs [width] [height]
import { launch } from './cdp.mjs';

const [W = 1440, H = 900] = process.argv.slice(2).map(Number);
const b = await launch({ width: W, height: H, motion: true });
await b.go((process.env.BASE || 'http://127.0.0.1:8765/') + 'index.html');
await b.sleep(800);
const top = await b.eval(`document.querySelector('[data-day]').getBoundingClientRect().top + scrollY`);
const fails = [];
const samples = [];
for (const extra of [0, Math.round(H * 0.5), Math.round(H * 1.0), Math.round(H * 1.4)]) {
  await b.eval(`scrollTo(0, ${top + extra})`);
  await b.sleep(1100);
  const r = await b.eval(`(() => {
    const day = document.querySelector('[data-day]'), d = day.getBoundingClientRect();
    const cut = [];
    day.querySelectorAll('.day__panel').forEach(p => {
      const t = p.querySelector('p:last-child').getBoundingClientRect();
      if (t.bottom > innerHeight || t.top < 0) cut.push(p.querySelector('h3').textContent.slice(0, 16));
    });
    const s = document.querySelector('.day__sun').getBoundingClientRect();
    const now = [...day.querySelectorAll('.day__panel')].findIndex(p => p.classList.contains('is-now'));
    return { top: Math.round(d.top), cut, sun: Math.round(s.left) + ',' + Math.round(s.top), now };
  })()`);
  samples.push(r);
  console.log(`scroll +${extra}: section top ${r.top}, sun ${r.sun}, lit panel ${r.now}${r.cut.length ? ', CUT: ' + r.cut.join(' | ') : ''}`);
  if (Math.abs(r.top) <= 2 && r.cut.length) fails.push(`captions outside the window at +${extra}`);
}
if (samples.slice(0, 3).some(s => Math.abs(s.top) > 2)) fails.push('section is not pinned while scrolling through it');
if (new Set(samples.map(s => s.sun)).size < 3) fails.push('the sun does not move');
if (new Set(samples.map(s => s.now)).size < 3) fails.push('the lit part of the day does not change');
console.log(fails.length ? 'RED: ' + fails.join('; ') : `GREEN: pinned, captions visible, sun moving (${W}x${H})`);
await b.close();
process.exit(fails.length ? 1 : 0);
