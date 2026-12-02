// Phone loading measurement (before deciding on any broad asset change).
// Emulates a mid-range phone on a slow 4G link and reports, per page: largest paint, load, requests, bytes,
// and when the booking controls (header "Book" / bottom bar / booking form) become usable.
//   BASE=http://127.0.0.1:8765/ node tools/phone-load.mjs
import { launch } from './cdp.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8765/';
const PAGES = ['index.html', 'rooms.html', 'spa.html', 'pools.html', 'book-room.html', 'book-spa.html'];
// pages run side by side: each has its own browser and network limit (one main thread each, fine on a multi-core machine)
const rows = await Promise.all(PAGES.map(async p => {
  const b = await launch({ width: 390, height: 844, mobile: true });
  await b.send('Network.enable');
  await b.send('Network.setCacheDisabled', { cacheDisabled: true });
  // "Slow 4G" as in Chrome DevTools: 150 ms RTT, ~1.6 Mbit/s down, 750 kbit/s up; CPU 4x slower
  await b.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6 * 1024 * 1024 / 8, uploadThroughput: 750 * 1024 / 8 });
  await b.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await b.go(BASE + p);
  await b.waitFor(`document.readyState === 'complete'`, p + ' load', 90000);
  await b.sleep(1500);
  const m = await b.eval(`new Promise(done => {
    let lcp = 0;
    try { new PerformanceObserver(l => { for (const e of l.getEntries()) lcp = Math.max(lcp, e.startTime); }).observe({ type: 'largest-contentful-paint', buffered: true }); } catch (e) {}
    setTimeout(() => {
      const nav = performance.getEntriesByType('navigation')[0] || {};
      const res = performance.getEntriesByType('resource');
      const bytes = res.reduce((s, r) => s + (r.transferSize || 0), nav.transferSize || 0);
      const img = res.filter(r => /\\.(webp|jpg|png)/.test(r.name)).reduce((s, r) => s + (r.transferSize || 0), 0);
      const vid = res.filter(r => /\\.mp4/.test(r.name)).reduce((s, r) => s + (r.transferSize || 0), 0);
      const book = document.querySelector('.bk [type=submit], .mbar__main, .hero__mobile-ctas a');
      done(JSON.stringify({ lcp: Math.round(lcp), load: Math.round(nav.loadEventEnd || 0), dcl: Math.round(nav.domContentLoadedEventEnd || 0),
        req: res.length + 1, kb: Math.round(bytes / 1024), imgKb: Math.round(img / 1024), vidKb: Math.round(vid / 1024),
        bookUsable: !!book && !book.disabled && book.getBoundingClientRect().width > 0 }));
    }, 300);
  })`);
  await b.close();
  return { page: p, ...JSON.parse(m) };
}));
console.log('page            LCP ms  DCL ms  load ms  requests  KB total  KB images  KB video  booking usable');
for (const r of rows) console.log(`${r.page.padEnd(15)} ${String(r.lcp).padStart(6)}  ${String(r.dcl).padStart(6)}  ${String(r.load).padStart(7)}  ${String(r.req).padStart(8)}  ${String(r.kb).padStart(8)}  ${String(r.imgKb).padStart(9)}  ${String(r.vidKb).padStart(8)}  ${r.bookUsable}`);
