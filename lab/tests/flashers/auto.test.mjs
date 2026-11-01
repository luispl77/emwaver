// node --test lab/tests/flashers/*.test.mjs  (from the repo root)
// web/auto.js, the auto-flash shared by every template: the pure decision, the image hash, one attempt per image,
// the ask-the-shell message once per image, and that every template carries the same file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const T = root + 'lab/templates/';
const TEMPLATES = ['esp8266-nodemcu', 'esp32-devkit', 'arduino-uno', 'blackpill-rfid', 'rp2040-pico'];

// a browser-ish global: storage, location, a parent frame that records postMessage
class Store { constructor() { this.m = new Map(); } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } clear() { this.m.clear(); } }
const posted = [], listeners = [];
Object.assign(globalThis, {
  localStorage: new Store(), sessionStorage: new Store(),
  location: { pathname: '/app/esp8266-nodemcu/', origin: 'https://emwaver.ai' },
});
globalThis.window = { parent: { postMessage: (m, o) => posted.push([m, o]) }, addEventListener: (t, f) => listeners.push([t, f]) };
const A = await import(T + 'esp8266-nodemcu/web/auto.js');
const reset = () => { localStorage.clear(); sessionStorage.clear(); posted.length = 0; };

test('decide: flash only a new image, when on, once', () => {
  const d = A.decide;
  assert.equal(d({ enabled: true, stored: 'aa', current: 'bb', attempted: [] }), 'flash');
  assert.equal(d({ enabled: true, stored: 'bb', current: 'bb', attempted: [] }), 'same');
  assert.equal(d({ enabled: false, stored: 'aa', current: 'bb', attempted: [] }), 'off');
  assert.equal(d({ enabled: true, stored: 'aa', current: 'bb', attempted: ['bb'] }), 'attempted');
  assert.equal(d({ enabled: true, stored: 'aa', current: 'cc', attempted: ['bb'] }), 'flash');
  assert.equal(d({ enabled: true, stored: 'aa', current: null, attempted: [] }), 'no-image');
  // first visit (nothing flashed from this page yet): a granted device is the person's consent, so flash
  assert.equal(d({ enabled: true, stored: null, current: 'bb', attempted: [] }), 'flash');
  assert.equal(d({ enabled: false, stored: null, current: 'bb', attempted: [] }), 'off');
  assert.equal(d({ current: 'bb' }), 'flash');
});

test('imageHash: SHA-256 of the length-prefixed parts', async () => {
  const a = new Uint8Array([1, 2, 3]), b = new Uint8Array([4, 5]);
  const want = (parts) => { const h = createHash('sha256'); for (const p of parts) { const n = Buffer.alloc(4); n.writeUInt32BE(p.length); h.update(n); h.update(p); } return h.digest('hex'); };
  assert.equal(await A.imageHash(a), want([a]));
  assert.equal(await A.imageHash([a, b]), want([a, b]));
  assert.notEqual(await A.imageHash([a, b]), await A.imageHash([new Uint8Array([1, 2]), new Uint8Array([3, 4, 5])]));
});

test('storage keys: emw.flashed.<path>, toggle default on', () => {
  reset();
  assert.equal(A.lastFlashed(), null);
  A.markFlashed('abc');
  assert.equal(localStorage.getItem('emw.flashed./app/esp8266-nodemcu/'), 'abc');
  assert.equal(A.autoEnabled(), true);
  localStorage.setItem('emw.autoflash./app/esp8266-nodemcu/', '0');
  assert.equal(A.autoEnabled(), false);
});

test('autoFlash: flashes a new image once, never loops', async () => {
  reset(); A.markFlashed('old');
  let runs = 0;
  const go = () => A.autoFlash({ hash: 'new', device: async () => true, run: async () => { runs++; return { ok: false, error: 'no sync' }; } });
  assert.equal(await go(), 'failed');
  assert.equal(await go(), 'attempted');   // a reload of the same image: no second try this session
  assert.equal(runs, 1);
  let ok = 0;
  assert.equal(await A.autoFlash({ hash: 'newer', device: async () => true, run: async () => { ok++; A.markFlashed('newer'); return { ok: true }; } }), 'flashed');
  assert.equal(await A.autoFlash({ hash: 'newer', device: async () => true, run: async () => { ok++; return { ok: true }; } }), 'same');
  assert.equal(ok, 1);
});

test('autoFlash: off, and first visit with a granted device', async () => {
  reset();
  localStorage.setItem('emw.autoflash./app/esp8266-nodemcu/', '0');
  assert.equal(await A.autoFlash({ hash: 'x', device: async () => true, run: async () => assert.fail('must not run') }), 'off');
  localStorage.clear();
  let ran = false;
  assert.equal(await A.autoFlash({ hash: 'x', device: async () => true, run: async () => { ran = true; return { ok: true }; } }), 'flashed');
  assert.ok(ran);
});

test('no granted device: ask the shell once per image, not marked attempted', async () => {
  reset(); A.markFlashed('old');
  const run = async () => assert.fail('must not run');
  assert.equal(await A.autoFlash({ hash: 'h1', kind: 'serial', device: async () => null, run }), 'no-device');
  assert.equal(await A.autoFlash({ hash: 'h1', kind: 'serial', device: async () => null, run }), 'no-device');
  assert.equal(posted.length, 1);
  assert.deepEqual(posted[0][0], { type: 'emw-need-device', kind: 'serial', why: 'New firmware is ready to flash' });
  assert.equal(posted[0][1], 'https://emwaver.ai');
  await A.autoFlash({ hash: 'h2', kind: 'serial', device: async () => null, run });
  assert.equal(posted.length, 2);
  // the device shows up later (shell grant / plug-in): the same image still flashes
  assert.equal(await A.autoFlash({ hash: 'h1', device: async () => true, run: async () => ({ ok: true }) }), 'flashed');
});

test('a run that needs a grant asks the shell for that kind; the grant allows one more try', async () => {
  reset(); A.markFlashed('old'); listeners.length = 0;
  let calls = 0;
  const run = async () => (++calls === 1 ? { need: 'usb', message: 'allow the DFU device' } : { ok: true });
  assert.equal(await A.autoFlash({ hash: 'h', kind: 'serial', device: async () => true, run }), 'need-device');
  assert.deepEqual(posted.at(-1)[0], { type: 'emw-need-device', kind: 'usb', why: 'allow the DFU device' });
  assert.equal(await A.autoFlash({ hash: 'h', device: async () => true, run }), 'attempted');
  let fired = null;
  A.onGrant((k) => { fired = k; });
  const [, onMsg] = listeners.find(([t]) => t === 'message');
  onMsg({ origin: 'https://evil.example', data: { type: 'emw-granted', kind: 'usb' } });
  assert.equal(fired, null);                                  // other origins are ignored
  onMsg({ origin: 'https://emwaver.ai', data: { type: 'emw-granted', kind: 'usb' } });
  assert.equal(fired, 'usb');
  assert.equal(await A.autoFlash({ hash: 'h', device: async () => true, run }), 'flashed');
  assert.equal(calls, 2);
});

test('every template carries the same auto.js, the checkbox, the banner and app.json device filters', () => {
  const ref = readFileSync(T + 'esp8266-nodemcu/web/auto.js', 'utf8');
  for (const t of TEMPLATES) {
    assert.equal(readFileSync(T + t + '/web/auto.js', 'utf8'), ref, `${t}/web/auto.js differs`);
    const html = readFileSync(T + t + '/web/index.html', 'utf8');
    assert.match(html, /id="auto-flash" checked/, t);
    assert.match(html, /id="auto-status"/, t);
    assert.match(readFileSync(T + t + '/web/app.js', 'utf8'), /from '\.\/auto\.js'/, t);
    const dev = JSON.parse(readFileSync(T + t + '/app.json', 'utf8')).device;
    assert.ok(dev && (dev.serial || dev.usb), `${t}/app.json has no device`);
  }
});

test('app.json device filters are the FILTERS the pages use', () => {
  const vids = (t) => JSON.parse(readFileSync(T + t + '/app.json', 'utf8')).device.serial.map((f) => f.usbVendorId);
  for (const t of ['esp8266-nodemcu', 'esp32-devkit', 'arduino-uno']) {
    const src = readFileSync(T + t + '/web/app.js', 'utf8');
    const m = /const FILTERS = \[([^\]]+)\]/.exec(src);
    assert.deepEqual(vids(t), m[1].split(',').map((s) => Number(s.trim())), t);
  }
  const bp = JSON.parse(readFileSync(T + 'blackpill-rfid/app.json', 'utf8')).device;
  assert.deepEqual(bp.usb, [{ vendorId: 0x0483, productId: 0xdf11 }]);
  assert.deepEqual(bp.serial, [{ usbVendorId: 0x0483, usbProductId: 0x5740 }]);
  assert.deepEqual(vids('rp2040-pico'), [0x2e8a]);
});
