// Tiny headless-Chrome driver (no dependencies, Node 22+) for clicking through the real pages.
// const b = await launch({ width: 390, height: 844, mobile: true }); await b.go(url); await b.fill('#nm', 'Ann'); await b.click('button'); ...
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function launch({ width = 1440, height = 900, mobile = false, motion = false } = {}) {
  const port = 9400 + Math.floor(Math.random() * 2000);
  const prof = path.join(process.env.TEMP || '.', 'zl-e2e-' + port);
  const proc = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--hide-scrollbars',
    '--no-first-run', '--mute-audio', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
  let targets;
  for (let i = 0; i < 80; i++) { try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (targets.find(t => t.type === 'page')) break; } catch { } await sleep(250); }
  const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  let id = 0; const pending = new Map(); const events = []; const errors = [];
  ws.addEventListener('message', m => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); return; }
    events.push(d);
    if (d.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true });  // confirm() → OK
    if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
    if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errors.push(d.params.args.map(a => a.value || a.description).join(' '));
  });
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evaluate = async expr => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error('page JS: ' + (r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text));
    return r.result?.result?.value;
  };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  if (mobile) {
    await send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36' });
  }
  // skip the opening gate animation and reduce motion so clicks land on still elements
  await send('Page.addScriptToEvaluateOnNewDocument', { source: "try{sessionStorage.setItem('zl-gate','1')}catch(e){}" });
  if (!motion) await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });  // motion:true = real animations

  const b = {
    errors, send, eval: evaluate, sleep,
    async go(url) {
      events.length = 0;
      await send('Page.navigate', { url });
      for (let i = 0; i < 100 && !events.find(e => e.method === 'Page.loadEventFired'); i++) await sleep(100);
      await sleep(400);
    },
    async waitFor(test, what, timeout = 10000) {
      const t0 = Date.now();
      while (Date.now() - t0 < timeout) {
        try { const v = await evaluate(test); if (v) return v; } catch { /* page navigating */ }
        await sleep(150);
      }
      throw new Error('timed out waiting for ' + what);
    },
    waitSel(sel, timeout) { return b.waitFor(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});return !!(e&&e.offsetParent!==null)})()`, sel, timeout); },
    waitText(text, timeout) { return b.waitFor(`document.body.innerText.includes(${JSON.stringify(text)})`, JSON.stringify(text), timeout); },
    text(sel) { return evaluate(`(document.querySelector(${JSON.stringify(sel)})||{}).innerText||''`); },
    async fill(sel, value) {
      await b.waitSel(sel);
      const ok = await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});e.focus();
        const proto=e.tagName==='SELECT'?HTMLSelectElement.prototype:e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto,'value').set.call(e,${JSON.stringify(String(value))});
        e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return e.value})()`);
      if (ok !== String(value)) throw new Error(`fill ${sel}: got ${ok}`);
    },
    async type(sel, text) {  // real key presses
      await b.click(sel);
      await send('Input.insertText', { text });
    },
    async setFiles(sel, files) {  // choose files in an <input type=file>, as a person would
      await b.waitSel(sel);
      const doc = await send('DOM.getDocument', { depth: -1 });
      const node = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: sel });
      await send('DOM.setFileInputFiles', { nodeId: node.result.nodeId, files });
    },
    async acceptAsk() {  // the staff panel's in-page "are you sure?" -> Yes (as the old confirm() auto-accept did)
      if (await evaluate(`(()=>{const y=document.querySelector('dialog.ask[open] .btn-p');if(y){y.click();return true}return false})()`)) await sleep(900);
    },
    async click(sel, opts = {}) {
      await b.waitSel(sel, opts.timeout);
      let box, hit = false;
      for (let tries = 0; tries < 3 && !hit; tries++) {  // a page's own smooth scroll may still be moving: measure again
        if (tries) await sleep(500);
        box = await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});e.scrollIntoView({block:'center'});
          const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,disabled:!!e.disabled,w:r.width,h:r.height}})()`);
        if (box.disabled) throw new Error('click on disabled ' + sel);
        await sleep(120);
        // what is really under the pointer (catches overlays)
        hit = await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});const h=document.elementFromPoint(${box.x},${box.y});return !!h&&(e===h||e.contains(h))})()`);
      }
      if (!hit) throw new Error('something covers ' + sel);
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
        await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
      }
      await sleep(opts.after ?? 250);
      await b.acceptAsk();
    },
    async clickText(sel, text, opts = {}) {
      const idx = await evaluate(`[...document.querySelectorAll(${JSON.stringify(sel)})].findIndex(e=>e.offsetParent!==null&&e.innerText.trim().includes(${JSON.stringify(text)}))`);
      if (idx < 0) throw new Error(`no ${sel} with text ${text}`);
      await evaluate(`document.querySelectorAll('[data-e2e]').forEach(e=>e.removeAttribute('data-e2e'));document.querySelectorAll(${JSON.stringify(sel)})[${idx}].setAttribute('data-e2e','')`);
      return b.click('[data-e2e]', opts);
    },
    async shot(file) {
      const s = await send('Page.captureScreenshot', { format: 'jpeg', quality: 70, captureBeyondViewport: false });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(s.result.data, 'base64'));
    },
    async close() { ws.close(); proc.kill(); await sleep(400); try { fs.rmSync(prof, { recursive: true, force: true }); } catch { } },
  };
  return b;
}
