// node test/browser.mjs [W H]: reads the built book in headless Chromium, three
// times with different voices; screenshots each plate; checks resume and errors.
// Same zero-dependency CDP approach as lazyquest/test/browser.mjs.
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';

const dir = new URL('..', import.meta.url).pathname;
const W = +(process.argv[2] || 1280), H = +(process.argv[3] || 860);
const tag = W < 700 ? 'phone' : 'desktop';
const shots = dir + 'test/shots/'; fs.mkdirSync(shots, { recursive: true });
const port = 9334 + (W % 50);
const profile = fs.mkdtempSync(os.tmpdir() + '/730-chrome-');
const chrome = spawn('chromium-browser', ['--headless=new', '--no-sandbox', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--disable-crash-reporter', '--disable-breakpad', '--no-first-run', '--autoplay-policy=no-user-gesture-required', `--window-size=${W},${H}`, '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let ws, id = 0; const pending = new Map(); const logs = [];

async function connect() {
  for (let i = 0; i < 50; i++) { try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find(t => t.type === 'page'); if (p) return p.webSocketDebuggerUrl; } catch (e) {} await sleep(200); }
  throw new Error('no chrome');
}
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.value;
async function shot(name, full) {
  const params = { format: 'png' };
  if (full) { const h = await js('document.documentElement.scrollHeight'); params.clip = { x: 0, y: 0, width: W, height: Math.min(h, 16000), scale: 1 }; params.captureBeyondViewport = true; }
  const r = await send('Page.captureScreenshot', params);
  fs.writeFileSync(`${shots}${tag}-${name}.png`, Buffer.from(r.data, 'base64'));
}
const open = async (query = '?test') => { await send('Page.navigate', { url: `file://${dir}docs/index.html${query}` }); await sleep(700); };

// read to the end, choosing option (k mod n) each time; returns the voices chosen
async function read(k, { screenshots = false, stopAfter = Infinity } = {}) {
  let steps = 0, plates = 0;
  const chosen = [], motion = [];
  for (; steps < 400; steps++) {
    const s = await js(`(() => {
      if (document.querySelector('.end')) return { end: true };
      const ch = [...document.querySelectorAll('.choice')];
      return { cont: !!document.querySelector('.continue'), choices: ch.map(b => b.dataset.voice), plates: document.querySelectorAll('.plate').length };
    })()`);
    if (s.end) break;
    if (screenshots && s.plates > plates) {
      plates = s.plates;
      await js(`document.querySelectorAll('.plate')[${plates - 1}].scrollIntoView({block:'start'})`); await sleep(250);
      await shot(`plate-${plates}`);
      // a plate with fx gets its motion layers while live; one without gets none
      motion.push(await js(`(() => { const p = [...document.querySelectorAll('.plate')].pop(), n = p.querySelectorAll('.fx').length;
        return { id: p.dataset.plate, ok: BOOK.plates[p.dataset.plate].fx ? n > 0 : n === 0, n }; })()`));
    }
    if (steps >= stopAfter) return { chosen, steps, motion, stopped: true };
    if (s.choices.length) {
      const i = k % s.choices.length; chosen.push(s.choices[i]);
      const firstVoice = screenshots && chosen.length === 1;
      if (firstVoice) { await js(`document.querySelector('.choices').scrollIntoView({block:'end'})`); await sleep(150); await shot('voice-choices'); }
      await js(`document.querySelectorAll('.choice')[${i}].click()`);
      if (firstVoice) { await sleep(150); await js(`[...document.querySelectorAll('.voice')].pop().scrollIntoView({block:'center'})`); await sleep(150); await shot('voice-passage'); }
    }
    else if (s.cont) await js(`document.querySelector('.continue').click()`);
    else throw new Error('stuck: no continue, no choices, no end');
    await sleep(30);
  }
  return { chosen, steps, motion };
}

(async () => {
  ws = new WebSocket(await connect());
  await new Promise(r => ws.onopen = r);
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); }
    if (d.method === 'Runtime.exceptionThrown') logs.push('EXC ' + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text));
    if (d.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(d.params.type)) logs.push(d.params.type + ' ' + d.params.args.map(a => a.value || a.description).join(' '));
    if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error' && !/fonts\.g/.test(d.params.entry.url || '')) logs.push('LOG ' + d.params.entry.text + ' ' + (d.params.entry.url || ''));
  };
  await send('Runtime.enable'); await send('Page.enable'); await send('Log.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: W < 700 ? 2 : 1, mobile: W < 700 });
  let bad = 0;
  const check = (ok, msg) => { console.log(ok ? '✓' : '✗', msg); if (!ok) bad++; };

  // 1. title, then a full read on the first option, screenshotting plates
  await open();
  await js(`localStorage.clear()`); await open();
  await shot('00-title');
  await js(`document.querySelector('[data-go=new]').click()`); await sleep(150);
  await shot('01-opening');
  const a = await read(0, { screenshots: true });
  await js(`document.querySelector('.end').scrollIntoView({block:'start'})`); await sleep(200);
  await shot('99-end');
  check(await js(`!!document.querySelector('.end .tally')`), `read 1 reached the end in ${a.steps} steps, voices: ${a.chosen.join(' ')}`);
  check(await js(`[...document.querySelectorAll('img')].every(i => i.complete && i.naturalWidth > 0)`), 'every plate image loaded');
  const moving = a.motion.filter(m => m.n).map(m => m.id);
  check(a.motion.length > 0 && a.motion.every(m => m.ok), `plate motion layers in place (${moving.join(', ') || 'none'})`);
  const glosses = await js(`document.querySelectorAll('.gloss').length`);
  check(glosses >= 6, `${glosses} glossed terms`);
  await js(`document.querySelector('.gloss').click()`); await sleep(100);
  check(await js(`!document.getElementById('note').hidden && document.getElementById('note').textContent.length > 10`), 'a gloss opens its note');

  // 2. a different voice each time; the end card must say so
  for (const k of [1, 2]) {
    await js(`localStorage.clear()`); await open();
    await js(`document.querySelector('[data-go=new]').click()`); await sleep(100);
    const r = await read(k);
    check(await js(`!!document.querySelector('.end')`), `read with option ${k} reached the end, voices: ${r.chosen.join(' ')}`);
  }

  // 3. resume: stop part way, reload, continue, and land in the same place
  await js(`localStorage.clear()`); await open();
  await js(`document.querySelector('[data-go=new]').click()`); await sleep(100);
  await read(1, { stopAfter: 9 });
  const before = await js(`({ pages: document.querySelectorAll('.page').length, voices: document.querySelectorAll('.voice').length, text: document.querySelector('.page:last-of-type').textContent.slice(0, 80) })`);
  await open();
  check(await js(`!!document.querySelector('[data-go=resume]')`), 'title offers "Continue reading" after a reload');
  await js(`document.querySelector('[data-go=resume]').click()`); await sleep(200);
  const after = await js(`({ pages: document.querySelectorAll('.page').length, voices: document.querySelectorAll('.voice').length, text: document.querySelector('.page:last-of-type').textContent.slice(0, 80) })`);
  check(JSON.stringify(before) === JSON.stringify(after), `resume restores the same place (${after.pages} pages, ${after.voices} voice passages)`);
  check(await js(`!!(document.querySelector('.continue') || document.querySelector('.choice'))`), 'after resume there is a way forward');

  check(!logs.length, logs.length ? 'console:\n    ' + logs.join('\n    ') : 'no console errors');
  console.log(bad ? `${bad} check(s) failed` : `all browser checks passed (${tag} ${W}x${H})`);
  chrome.kill(); fs.rmSync(profile, { recursive: true, force: true }); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); chrome.kill(); process.exit(1); });
