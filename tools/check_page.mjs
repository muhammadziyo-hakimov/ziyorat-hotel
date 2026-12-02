// Headless-Chrome page check (no dependencies, Node 22+).
// node tools/check_page.mjs <url> <width> <height> <outdir> [mobile] [shots: "#id,.class,..."] [evalFile]
// Scrolls the whole page like a visitor, reports images that never appeared, hidden reveals,
// console errors and failed requests, then saves screenshots at the given selectors.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const [url, W = '1440', H = '900', out = '.', mobile = '', shots = '', evalFile = '', gateShot = ''] = process.argv.slice(2);
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9333 + Math.floor(Math.random() * 500);
const prof = path.join(process.env.TEMP || '.', 'zl-chrome-' + port);
const proc = spawn(chrome, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--hide-scrollbars',
  '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--mute-audio', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let targets;
for (let i = 0; i < 60; i++) { try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (targets.find(t => t.type === 'page')) break; } catch { } await sleep(250); }
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
let id = 0; const pending = new Map(); const events = [];
ws.addEventListener('message', m => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } else events.push(d); });
const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJS = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description; };
await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable'); await send('Log.enable');
const isMobile = mobile === 'mobile';
await send('Emulation.setDeviceMetricsOverride', { width: +W, height: +H, deviceScaleFactor: 1, mobile: isMobile });
if (isMobile) { await send('Emulation.setTouchEmulationEnabled', { enabled: true }); await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36' }); }
await send('Page.navigate', { url });
for (let i = 0; i < 80 && !events.find(e => e.method === 'Page.loadEventFired'); i++) await sleep(100);
if (gateShot) { await sleep(+gateShot); const g = await send('Page.captureScreenshot', { format: 'jpeg', quality: 72 }); fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'gate.jpg'), Buffer.from(g.result.data, 'base64')); }
await sleep(2500);
const report = await evalJS(`(async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 const H=document.documentElement.scrollHeight; for(let y=0;y<H;y+=300){scrollTo(0,y);await sleep(140);} await sleep(2200);
 const bad=[]; document.querySelectorAll('main img').forEach(im=>{ if(im.closest('[aria-hidden="true"]')||im.closest('.marquee')||im.offsetParent===null||im.closest('[hidden]')) return;
  if(!(im.complete&&im.naturalWidth>0)) bad.push('not loaded: '+im.src.split('/').pop());
  const c=getComputedStyle(im).clipPath; if(c.startsWith('inset(')&&/[1-9]/.test(c)) bad.push('still clipped: '+im.src.split('/').pop()+' '+c); });
 document.querySelectorAll('main [data-reveal], main [data-reveal-group] > *, main .split-line > *').forEach(el=>{ if(el.closest('[hidden]')) return; if(+getComputedStyle(el).opacity<0.99) bad.push('still hidden: '+(el.className||el.tagName)); const t=getComputedStyle(el).transform; if(el.closest('.split-line')&&t!=='none'&&!/matrix\(1, 0, 0, 1, 0, 0\)/.test(t)) bad.push('line not risen: '+el.textContent.slice(0,30)); });
 const over=document.documentElement.scrollWidth>innerWidth+1;
 return {height:H, overflowX: over? document.documentElement.scrollWidth : false, problems:bad};})()`);
const failed = events.filter(e => e.method === 'Network.loadingFailed' || (e.method === 'Network.responseReceived' && e.params.response.status >= 400)).map(e => e.params.response ? e.params.response.status + ' ' + e.params.response.url : 'failed ' + (e.params.errorText));
const errors = events.filter(e => (e.method === 'Runtime.exceptionThrown') || (e.method === 'Log.entryAdded' && e.params.entry.level === 'error') || (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error'))
  .map(e => JSON.stringify(e.params.exceptionDetails?.exception?.description || e.params.entry?.text || e.params.args?.map(a => a.value)).slice(0, 300));
let extra = null;
if (evalFile) extra = await evalJS(fs.readFileSync(evalFile, 'utf8'));
console.log(JSON.stringify({ url, size: `${W}x${H}${isMobile ? ' mobile' : ''}`, ...report, failedRequests: failed.filter(f => !/favicon\.ico/.test(f)), errors, extra }, null, 1));
fs.mkdirSync(out, { recursive: true });
const list = shots ? shots.split(',') : [];
for (let i = 0; i < list.length; i++) {
  const sel = list[i];
  await evalJS(`(async()=>{const el=${sel === 'top' ? 'null' : `document.querySelector(${JSON.stringify(sel)})`}; window.scrollTo(0, el? el.getBoundingClientRect().top+scrollY-10 : 0); await new Promise(r=>setTimeout(r,1800));})()`);
  let s = await send('Page.captureScreenshot', { format: 'jpeg', quality: 72 });
  if (!s.result) { await sleep(2000); s = await send('Page.captureScreenshot', { format: 'jpeg', quality: 72 }); }  // page was mid-navigation
  fs.writeFileSync(path.join(out, `shot-${i}.jpg`), Buffer.from(s.result.data, 'base64'));
}
if (list.length) console.log('final page:', await evalJS('location.href'));
ws.close(); proc.kill();
setTimeout(() => { try { fs.rmSync(prof, { recursive: true, force: true }); } catch { } process.exit(0); }, 800);
