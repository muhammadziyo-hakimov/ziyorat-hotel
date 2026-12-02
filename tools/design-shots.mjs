// Screenshots of the spots changed in the design pass (real motion on).
//   node tools/design-shots.mjs <outdir> <width> <height> [mobile]
import fs from 'node:fs';
import { launch } from './cdp.mjs';

const [out, W, H, mob] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const BASE = process.env.BASE || 'http://127.0.0.1:8765/';
const b = await launch({ width: +W, height: +H, mobile: mob === 'mobile', motion: true });
await b.go(BASE + 'index.html');
await b.sleep(3200);
await b.shot(`${out}/1-hero.jpg`);
if (!mob) {
  await b.eval(`document.querySelector('[data-fac]').scrollIntoView({block:'center'})`);
  await b.sleep(1400);
  const p = await b.eval(`(() => { const r = document.querySelectorAll('.fac__link')[1].getBoundingClientRect(); return { x: r.left + r.width * 0.35, y: r.top + r.height / 2 }; })()`);
  for (const dx of [0, 20, 40]) await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x + dx, y: p.y });
  await b.sleep(900);
  await b.shot(`${out}/2-hover.jpg`);
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
}
await b.eval(`scrollTo(0, document.querySelector('[data-day]').getBoundingClientRect().top + scrollY + (${+H} > 800 ? 0 : 60))`);
await b.sleep(1600);
await b.shot(`${out}/3-day.jpg`);
await b.eval(`document.querySelector('.craft').scrollIntoView({block:'center'})`);
await b.sleep(1800);
await b.shot(`${out}/5-light.jpg`);
await b.go(BASE + 'spa.html');
await b.eval(`document.querySelector('#hammam').scrollIntoView({block:'center'})`);
await b.sleep(1800);
await b.shot(`${out}/4-spa.jpg`);
console.log('shots in', out, 'page errors:', b.errors.length ? b.errors : 'none');
await b.close();
