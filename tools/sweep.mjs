// Screen-by-screen screenshots of every page for a design review (headless Chrome).
//   node tools/sweep.mjs <outdir> <width> <height> [mobile] [pages comma-separated]
import fs from 'node:fs';
import path from 'node:path';
import { launch } from './cdp.mjs';

const [out, W = '1440', H = '900', mobile = '', only = ''] = process.argv.slice(2);
const BASE = process.env.BASE || 'http://127.0.0.1:8765/';
const pages = (only || 'index,rooms,spa,pools,dining,conference,gym,gallery,contacts,book-room,book-spa,my-booking').split(',');
const b = await launch({ width: +W, height: +H, mobile: mobile === 'mobile' });
for (const p of pages) {
  await b.go(BASE + p + '.html');
  await b.sleep(1200);
  const h = await b.eval('document.documentElement.scrollHeight');
  const dir = path.join(out, p);
  fs.mkdirSync(dir, { recursive: true });
  let i = 0;
  for (let y = 0; y < h && i < 30; y += +H - 60, i++) {
    await b.eval(`window.scrollTo(0, ${y})`);
    await b.sleep(450);
    await b.shot(path.join(dir, `shot-${i}.jpg`));
  }
  console.log(p, 'height', h, 'shots', i);
}
console.log('page errors:', b.errors.length ? b.errors : 'none');
await b.close();
