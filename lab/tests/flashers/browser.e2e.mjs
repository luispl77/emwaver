// node lab/tests/flashers/browser.e2e.mjs   (from the repo root; ~50 s)
// Serves the template pages the way the lab does (/app/<name>/), loads them in headless Chromium (Playwright),
// checks for console errors on load, takes screenshots, then drives each page end to end against a fake board
// injected as navigator.serial: Connect → Flash → console shows the sketch's lines → send a line → echo,
// and checks the /api/stream log received the board output. Then auto-flash (web/auto.js), with no click:
// a reload with a new image flashes the granted fake by itself, a reload with the same image does not, the
// checkbox off stops it; and in a stand-in for the Lab shell (shell-stub.html) the page asks for a device
// (emw-need-device) and flashes as soon as the shell grants one (emw-granted).
import http from 'node:http';
import { mkdirSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('/home/dev/continualmi/web/school-video/node_modules/playwright/index.js');
const root = fileURLToPath(new URL('../../../', import.meta.url));
const OUT = root + '.vidwork/tpltest/'; mkdirSync(OUT, { recursive: true });
const MOUNTS = {
  '/app/esp32-devkit/': root + 'lab/templates/esp32-devkit/web/',
  '/app/esp8266-nodemcu/': root + 'lab/templates/esp8266-nodemcu/web/',
  '/app/arduino-uno/': root + 'lab/templates/arduino-uno/web/',
  '/__fake/': root + 'lab/tests/flashers/',   // the fakes themselves, not copies
};
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };
const streams = {};

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (req.method === 'POST' && u.pathname === '/api/stream') {
    let body = ''; for await (const c of req) body += c;
    const n = u.searchParams.get('name'); streams[n] = (streams[n] || '') + body;
    res.writeHead(204); return res.end();
  }
  for (const [m, dir] of Object.entries(MOUNTS)) {
    if (!u.pathname.startsWith(m)) continue;
    let f = path.join(dir, decodeURIComponent(u.pathname.slice(m.length)) || 'index.html');
    if (!f.startsWith(dir)) break;
    try { if ((await stat(f)).isDirectory()) f = path.join(f, 'index.html'); const b = await readFile(f); res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); return res.end(b); }
    catch { break; }
  }
  res.writeHead(404); res.end('not found');
});
let port = 8790;
for (;; port++) { try { await new Promise((ok, bad) => { server.once('error', bad); server.listen(port, '127.0.0.1', ok); }); break; } catch (e) { if (port > 8799) throw e; } }
const base = `http://127.0.0.1:${port}`;
console.log('serving on ' + base);

// navigator.serial replaced by a fake board (created on the first requestPort)
const fakeSerial = (kind) => `
  (() => {
    let port = null;
    const make = async () => {
      if (port) return port;
      if ('${kind}' === 'esp32') {
        const { FakeESP32 } = await import('/__fake/fake-esp32.mjs');
        const { md5hex } = await import('/app/esp32-devkit/md5.js');
        port = new FakeESP32({ md5: md5hex });
      } else if ('${kind}' === 'esp8266') {
        const { FakeESP8266 } = await import('/__fake/fake-esp8266.mjs');
        const { md5hex } = await import('/app/esp8266-nodemcu/md5.js');
        port = new FakeESP8266({ md5: md5hex });
      } else {
        const { FakeOptiboot } = await import('/__fake/fake-optiboot.mjs');
        port = new FakeOptiboot('${kind}' === 'avr57' ? { baudRate: 57600 } : {});
      }
      window.__fake = port; return port;
    };
    // a grant outlives a reload (as in Chrome): requestPort or the shell stub's grant() mark it in localStorage
    const granted = () => { try { return localStorage.getItem('__granted') === '1'; } catch { return false; } };
    Object.defineProperty(navigator, 'serial', { configurable: true, value: {
      requestPort: () => { try { localStorage.setItem('__granted', '1'); } catch {} return make(); },
      getPorts: async () => (port ? [port] : granted() ? [await make()] : []),
      addEventListener() {}, removeEventListener() {},
    } });
  })();`;

// the image's identity as web/auto.js computes it: SHA-256 over the length-prefixed parts the page fetches
const WEB = (n) => root + 'lab/templates/' + n + '/web/';
function imageHashOf(name) {
  const parts = name === 'arduino-uno' ? [readFileSync(WEB(name) + 'fw/blink.ino.hex')]
    : JSON.parse(readFileSync(WEB(name) + 'fw/manifest.json', 'utf8')).parts.map((p) => readFileSync(WEB(name) + 'fw/' + p.file));
  const h = createHash('sha256');
  for (const p of parts) { const n = Buffer.alloc(4); n.writeUInt32BE(p.length); h.update(n); h.update(p); }
  return h.digest('hex');
}
// in the page: does the fake board's flash hold the firmware files?
const fakeMatches = async (target, kind) => target.evaluate(async (kind) => {
  const f = window.__fake; if (!f) return 'no fake board';
  if (kind === 'esp32' || kind === 'esp8266') {
    const m = await (await fetch('fw/manifest.json')).json();
    for (const p of m.parts) { const b = new Uint8Array(await (await fetch('fw/' + p.file)).arrayBuffer()); const o = Number(p.offset); for (let i = 0; i < b.length; i++) if (f.flash[o + i] !== b[i]) return `mismatch at 0x${(o + i).toString(16)}`; }
    return 'all ' + m.parts.length + ' parts match';
  }
  const { parseIntelHex } = await import('/app/arduino-uno/stk500.js');
  const { data } = parseIntelHex(await (await fetch('fw/blink.ino.hex')).text());
  for (let i = 0; i < data.length; i++) if (f.flash[i] !== data[i]) return `mismatch at 0x${i.toString(16)}`;
  return data.length + ' bytes match';
}, kind);
const text = (target, id) => target.evaluate((id) => document.getElementById(id)?.textContent || '', id);

const browser = await chromium.launch({ executablePath: chromium.executablePath() });
const results = []; let failed = 0;
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); if (!ok) failed++; };

for (const t of [
  { name: 'esp32-devkit', kind: 'esp32', alive: /emwaver esp32 alive \d+/, flashed: /Flashed and verified/ },
  { name: 'esp8266-nodemcu', kind: 'esp8266', alive: /emwaver esp8266 alive \d+/, flashed: /Flashed and verified \(MD5\) on ESP8266EX/ },
  { name: 'arduino-uno', kind: 'avr', alive: /emwaver avr alive \d+/, flashed: /Flashed and verified/ },
  { name: 'arduino-uno', kind: 'avr57', alive: /emwaver avr alive \d+/, flashed: /Flashed and verified/, label: 'arduino-uno (old-bootloader Nano, page left on 115200)' },
]) {
  if (t.kind === 'avr57') delete streams[t.name];
  const label = t.label || t.name;
  // 1. plain load: no console errors, screenshots at two sizes
  for (const [w, h] of (t.kind === 'avr57' ? [] : [[1280, 800], [390, 844]])) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    const page = await ctx.newPage(); const errs = [];
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    page.on('pageerror', (e) => errs.push(String(e)));
    page.on('requestfailed', (r) => errs.push('request failed ' + r.url()));
    page.on('response', (r) => { if (r.status() >= 400) errs.push(r.status() + ' ' + r.url()); });
    await page.goto(`${base}/app/${t.name}/`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1200);
    const shot = `${OUT}${t.name}-${w}x${h}.png`;
    await page.screenshot({ path: shot, fullPage: true });
    check(`${label} ${w}x${h} loads without console errors`, errs.length === 0, errs.join(' | ') || shot);
    if (t.kind === 'esp32' && w === 1280) {
      const parts = await page.locator('#parts').textContent();
      check('esp32 page read manifest.json', /0x10000/.test(parts) && /3\.3\.12/.test(parts), parts.replace(/\n/g, ' / '));
    }
    if (t.kind === 'esp8266' && w === 1280) {
      const parts = await page.locator('#parts').textContent();
      check('esp8266 page read manifest.json', /fw\/app\.bin at 0x0,/.test(parts) && /esp8266:esp8266 3\.1\.2/.test(parts) && /dio, 40m, 4MB/.test(parts), parts.replace(/\n/g, ' / '));
    }
    await ctx.close();
  }

  // 2. end to end against the fake board
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(fakeSerial(t.kind));
  const page = await ctx.newPage(); const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(`${base}/app/${t.name}/`, { waitUntil: 'networkidle' });
  const t0 = Date.now();
  try {
    await page.click('#btn-connect');
    await page.waitForFunction(() => !document.getElementById('btn-flash').disabled, null, { timeout: 5000 });
    await page.click('#btn-flash');
    await page.waitForFunction((re) => new RegExp(re).test(document.getElementById('flash-status').textContent) || /failed/i.test(document.getElementById('flash-status').textContent), t.flashed.source, { timeout: 60000 });
    const status = await page.locator('#flash-status').innerText();
    check(`${label} flash from the page`, t.flashed.test(status), `${status} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    if (t.kind === 'avr57') {
      const boot = await page.locator('#boot').inputValue(), flog = await page.locator('#flash-log').textContent();
      check(`${label} fell back to 57600 and kept that setting`, boot === 'nano-old' && /trying 57600 baud instead/.test(flog), `select=${boot}`);
    }
    await page.waitForFunction((re) => new RegExp(re).test(document.getElementById('term').textContent), t.alive.source, { timeout: 8000 });
    check(`${label} console shows the sketch output after flashing`, true, (await page.locator('#term').innerText()).split('\n').filter(Boolean).slice(-1)[0]);
    await page.fill('#send-input', 'hello lab');
    await page.press('#send-input', 'Enter');
    await page.waitForFunction(() => /echo: hello lab/.test(document.getElementById('term').textContent), null, { timeout: 5000 });
    check(`${label} send box → echo`, true);
    const fakeOk = await page.evaluate(async (kind) => {
      const f = window.__fake;
      if (kind === 'esp32' || kind === 'esp8266') {
        const m = await (await fetch('fw/manifest.json')).json();
        for (const p of m.parts) { const b = new Uint8Array(await (await fetch('fw/' + p.file)).arrayBuffer()); const o = Number(p.offset); for (let i = 0; i < b.length; i++) if (f.flash[o + i] !== b[i]) return `mismatch at 0x${(o + i).toString(16)}`; }
        return 'all ' + m.parts.length + ' parts match';
      }
      const { parseIntelHex } = await import('/app/arduino-uno/stk500.js');
      const { data } = parseIntelHex(await (await fetch('fw/blink.ino.hex')).text());
      for (let i = 0; i < data.length; i++) if (f.flash[i] !== data[i]) return `mismatch at 0x${i.toString(16)}`;
      return data.length + ' bytes match';
    }, t.kind);
    check(`${label} fake board flash == firmware files`, /match$/.test(fakeOk) && !/mismatch/.test(fakeOk), fakeOk);
    await page.waitForTimeout(1500);   // log.js posts once a second
    const s = streams[t.name] || '';
    check(`${label} /api/stream?name=${t.name} got the board output`, t.alive.test(s) && /echo: hello lab/.test(s) && /flash ok/.test(s), `${s.length} bytes`);

    // 3. auto-flash: no clicks from here on
    if (t.kind !== 'avr57') {
      const key = `emw.flashed./app/${t.name}/`, H = imageHashOf(t.name);
      const stored = () => page.evaluate((k) => localStorage.getItem(k), key);
      check(`${label} the manual flash stored the image hash in ${key}`, (await stored()) === H, String(await stored()).slice(0, 16));
      // EMWaver built a new image: what this page last flashed is no longer what it serves; the Lab reloads the page
      await page.evaluate((k) => localStorage.setItem(k, 'hash-of-the-previous-build'), key);
      const t1 = Date.now();
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForFunction(() => /Flashed ✓|failed/.test(document.getElementById('auto-status').textContent), null, { timeout: 60000 });
      const ban = await text(page, 'auto-status');
      check(`${label} reload with a new image flashes by itself, no click`, /Flashed ✓/.test(ban) && (await stored()) === H, `${ban} | ${await text(page, 'flash-status')} (${((Date.now() - t1) / 1000).toFixed(1)} s)`);
      const m2 = await fakeMatches(page, t.kind);
      check(`${label} auto-flash: fake board flash == firmware files`, /match$/.test(m2) && !/mismatch/.test(m2), m2);
      await page.waitForFunction((re) => new RegExp(re).test(document.getElementById('term').textContent), t.alive.source, { timeout: 8000 });
      check(`${label} auto-flash: console reopened, shows the sketch`, true, (await page.locator('#term').innerText()).split('\n').filter(Boolean).slice(-1)[0]);
      // the same image again (any other change under web/ reloads the page too): no flash
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForTimeout(2500);
      let fl = await text(page, 'flash-status'), ab = await text(page, 'auto-status');
      check(`${label} reload with the same image does not flash`, !/Flashed|Connecting|Writing|Resetting/.test(fl) && !/flashing/.test(ab), `${fl} | ${ab || '(no banner)'}`);
      if (t.kind === 'esp8266') {   // the checkbox off: a new image is left alone
        await page.uncheck('#auto-flash');
        await page.evaluate((k) => localStorage.setItem(k, 'hash-of-the-previous-build'), key);
        await page.reload({ waitUntil: 'networkidle' });
        await page.waitForTimeout(2500);
        fl = await text(page, 'flash-status'); ab = await text(page, 'auto-status');
        const off = !(await page.isChecked('#auto-flash'));
        check(`${label} checkbox off (kept across reloads): a new image is not flashed`, off && !/Flashed|Connecting|Writing/.test(fl) && !/flashing|Flashed/.test(ab) && (await stored()) === 'hash-of-the-previous-build', `checkbox ${off ? 'off' : 'on'} | ${fl}`);
        await page.check('#auto-flash');
      }
    }
  } catch (e) {
    check(`${label} end to end`, false, e.message.split('\n')[0] + ' | status: ' + await page.locator('#flash-status').innerText() + ' | log: ' + (await page.locator('#flash-log').innerText()).slice(-400));
  }
  await page.screenshot({ path: `${OUT}${t.name}${t.kind === 'avr57' ? '-57600' : ''}-flashed-1280x800.png`, fullPage: true });
  check(`${label} no console errors during the flow`, errs.length === 0, errs.join(' | '));
  await ctx.close();
}

// 4. in the Lab shell (stand-in): first visit, nothing granted -> the page asks the shell; the shell grants -> flash
for (const t of [
  { name: 'esp8266-nodemcu', kind: 'esp8266' }, { name: 'esp32-devkit', kind: 'esp32' }, { name: 'arduino-uno', kind: 'avr' },
]) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(fakeSerial(t.kind));
  const page = await ctx.newPage(); const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push(String(e)));
  try {
    await page.goto(`${base}/__fake/shell-stub.html?app=/app/${t.name}/`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__msgs.some((m) => m.type === 'emw-need-device'), null, { timeout: 8000 });
    const frame = page.frames().find((f) => f !== page.mainFrame() && f.url().includes('/app/' + t.name));
    const msgs = await page.evaluate(() => window.__msgs);
    check(`${t.name} in the shell: no granted board -> asks the shell (emw-need-device)`, msgs.length === 1 && msgs[0].kind === 'serial', JSON.stringify(msgs) + ' | ' + await text(frame, 'auto-status'));
    const t1 = Date.now();
    await page.evaluate(() => window.grant('serial'));
    await frame.waitForFunction(() => /Flashed ✓|failed/.test(document.getElementById('auto-status').textContent), null, { timeout: 60000 });
    const ban = await text(frame, 'auto-status'), m = await fakeMatches(frame, t.kind);
    check(`${t.name} in the shell: the grant (emw-granted) flashes on a first visit, no click`, /Flashed ✓/.test(ban) && /match$/.test(m) && !/mismatch/.test(m), `${ban} | ${m} (${((Date.now() - t1) / 1000).toFixed(1)} s)`);
    await page.waitForTimeout(1000);
    check(`${t.name} in the shell: asked once only`, (await page.evaluate(() => window.__msgs.length)) === 1);
  } catch (e) {
    check(`${t.name} in the shell`, false, e.message.split('\n')[0]);
  }
  check(`${t.name} in the shell: no console errors`, errs.length === 0, errs.join(' | '));
  await ctx.close();
}

await browser.close(); server.close();
console.log(results.join('\n'));
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
