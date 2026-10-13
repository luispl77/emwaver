// EMWaver Lab device bridge: on every page the lab serves (loaded by the SDK). The agent runs on a server and the
// boards are plugged into this computer, so this script is the only way between them: it long-polls the shell for
// the agent's requests (flash, send), does them with WebUSB / Web Serial, and streams what boards print back.
// Apps reach devices through window.lab.device. Chrome or Edge only. Spec: docs/lab.md §4.
(() => {
if (window.lab) return;
const hasSerial = 'serial' in navigator, hasUsb = 'usb' in navigator;
const post = (path, body) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});
const hex4 = (n) => n.toString(16).padStart(4, '0');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const devices = new Map();  // name -> {name, api, id, port|usb, writer, bootloader}
const listeners = new Set();
let status = '', picker = null;

// ---- naming and state

function idOf(info) { return info && info.usbVendorId != null ? hex4(info.usbVendorId) + ':' + hex4(info.usbProductId) : 'serial'; }
function uniqueName(base) { let n = base, i = 2; while (devices.has(n)) n = base + '-' + i++; return n; }
function publish() {
  const list = [...devices.values()].map((d) => ({ name: d.name, api: d.api, id: d.id, bootloader: !!d.bootloader, product: d.product || null }));
  post('/lab/device/state', { devices: list });
  listeners.forEach((f) => f(list));
  render();
}
function event(kind, device, text) { post('/lab/device/event', { kind, device, text }); }

// ---- Web Serial

async function addSerial(port, announce) {
  for (const d of devices.values()) if (d.port === port) return d;
  const info = port.getInfo(), id = idOf(info);
  const d = { name: uniqueName('serial-' + id.replace(':', '-')), api: 'serial', id, port };
  try { await port.open({ baudRate: 115200 }); } catch (err) { setStatus('Could not open ' + d.name + ': ' + err.message); return null; }
  devices.set(d.name, d);
  d.writer = port.writable.getWriter();
  readSerial(d);
  if (announce) event('connected', d.name, 'serial ' + id);
  publish();
  return d;
}
async function readSerial(d) {
  const decoder = new TextDecoder();
  let buffer = '', timer = null;
  const flush = () => { timer = null; if (buffer) { post('/lab/device/log', { device: d.name, text: buffer }); buffer = ''; } };
  try {
    const reader = d.port.readable.getReader();
    d.reader = reader;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const text = decoder.decode(value, { stream: true });
      buffer += text;
      d.onData && d.onData(value);
      if (buffer.length > 16384) flush(); else if (!timer) timer = setTimeout(flush, 300);
    }
  } catch { /* unplugged */ }
  flush();
  drop(d, 'disconnected');
}
function drop(d, why) {
  if (!devices.has(d.name)) return;
  devices.delete(d.name);
  event(why, d.name);
  publish();
}

// ---- WebUSB (the STM32 ROM bootloader, for now)

function addUsb(usb, announce) {
  for (const d of devices.values()) if (d.usb === usb) return d;
  const id = hex4(usb.vendorId) + ':' + hex4(usb.productId);
  const d = { name: uniqueName('usb-' + id.replace(':', '-')), api: 'usb', id, usb, product: usb.productName, bootloader: id === '0483:df11' };
  devices.set(d.name, d);
  if (announce) event('connected', d.name, (d.bootloader ? 'STM32 ROM bootloader ' : 'usb ') + id);
  publish();
  return d;
}

async function restore() {
  if (hasSerial) for (const p of await navigator.serial.getPorts()) await addSerial(p, false);
  if (hasUsb) for (const u of await navigator.usb.getDevices()) addUsb(u, false);
  publish();
}
if (hasSerial) {
  navigator.serial.addEventListener('connect', (e) => addSerial(e.target, true));
}
if (hasUsb) {
  navigator.usb.addEventListener('connect', (e) => { addUsb(e.device, true); if (picker && e.device.vendorId === picker.vid && e.device.productId === picker.pid) picker.found(e.device); });
  navigator.usb.addEventListener('disconnect', (e) => { for (const d of devices.values()) if (d.usb === e.device) drop(d, 'disconnected'); });
}

async function pickSerial() { if (!hasSerial) return setStatus('No Web Serial in this browser: use Chrome or Edge.'); try { await addSerial(await navigator.serial.requestPort(), true); } catch { /* cancelled */ } }
async function pickUsb(filters) { if (!hasUsb) return setStatus('No WebUSB in this browser: use Chrome or Edge.'); try { return addUsb(await navigator.usb.requestDevice({ filters: filters || [] }), true); } catch { return null; } }

// ---- DfuSe over WebUSB (from web/lib/emwaver/dfu.ts, plus page erase for F4 parts)

const DNLOAD = 1, UPLOAD = 2, GETSTATUS = 3, CLRSTATUS = 4, ABORT = 6, BLOCK = 2048;
class Dfu {
  constructor(dev) { this.dev = dev; }
  async open() {
    const dev = this.dev;
    await dev.open();
    for (const c of dev.configurations) for (const i of c.interfaces) for (const a of i.alternates)
      if (a.interfaceClass === 0xfe && a.interfaceSubclass === 0x01 && !this.iface) this.iface = { config: c.configurationValue, num: i.interfaceNumber, alt: a.alternateSetting };
    if (!this.iface) throw new Error('no DFU interface on this device');
    if (dev.configuration?.configurationValue !== this.iface.config) await dev.selectConfiguration(this.iface.config);
    await dev.claimInterface(this.iface.num);
    if (this.iface.alt) await dev.selectAlternateInterface(this.iface.num, this.iface.alt);
    const s = await this.status();
    if (s.state === 10) await this.out(CLRSTATUS);
  }
  setup(request, value = 0) { return { requestType: 'class', recipient: 'interface', request, value, index: this.iface.num }; }
  async out(request, value, data) { const r = await this.dev.controlTransferOut(this.setup(request, value), data); if (r.status !== 'ok') throw new Error('DFU request ' + request + ' rejected'); }
  async status() {
    const r = await this.dev.controlTransferIn(this.setup(GETSTATUS), 6);
    const d = r.data;
    return { status: d.getUint8(0), poll: d.getUint8(1) | (d.getUint8(2) << 8) | (d.getUint8(3) << 16), state: d.getUint8(4) };
  }
  async idle(what) {
    const deadline = Date.now() + 60000;
    let s = await this.status();
    while (s.state === 4 || s.state === 7) { if (Date.now() > deadline) throw new Error('still busy after ' + what); await sleep(Math.max(s.poll, 5)); s = await this.status(); }
    if (s.state === 10 || s.status) { await this.out(CLRSTATUS); throw new Error('device error ' + s.status + ' during ' + what); }
  }
  async command(bytes, what) { await this.out(DNLOAD, 0, Uint8Array.from(bytes)); await this.idle(what); }
  addr(cmd, a) { return [cmd, a & 255, (a >>> 8) & 255, (a >>> 16) & 255, (a >>> 24) & 255]; }
  async close() { try { await this.dev.releaseInterface(this.iface.num); } catch {} try { await this.dev.close(); } catch {} }
}
// Sector starts for STM32F4 parts with 16/16/16/16/64/128… KB sectors (F401, F411, F405/407).
function f4Sectors(base, size) {
  const starts = [], sizes = [16, 16, 16, 16, 64, 128, 128, 128, 128, 128, 128, 128].map((k) => k * 1024);
  let a = 0x08000000;
  for (const s of sizes) { if (a + s > base && a < base + size) starts.push(a); a += s; }
  return starts;
}
async function flash(dev, image, opts, progress) {
  const base = parseInt(opts.address || '0x08000000', 16), dfu = new Dfu(dev);
  await dfu.open();
  try {
    if ((opts.erase || 'sectors') === 'mass') { progress('erasing'); await dfu.command([0x41], 'mass erase'); }
    else for (const s of f4Sectors(base, image.length)) { progress('erasing sector at 0x' + s.toString(16)); await dfu.command(dfu.addr(0x41, s), 'erase'); }
    await dfu.command(dfu.addr(0x21, base), 'addressing');
    const blocks = Math.ceil(image.length / BLOCK);
    for (let i = 0; i < blocks; i++) {
      await dfu.out(DNLOAD, 2 + i, image.subarray(i * BLOCK, (i + 1) * BLOCK));
      await dfu.idle('writing block ' + i);
      if (i % 4 === 0) progress('writing ' + Math.round(100 * i / blocks) + '%');
    }
    await dfu.out(ABORT);
    await dfu.command(dfu.addr(0x21, base), 'addressing');
    let verified = true;
    for (let i = 0; i < blocks; i++) {
      const want = image.subarray(i * BLOCK, (i + 1) * BLOCK);
      let got = null;
      try { const r = await dev.controlTransferIn(dfu.setup(UPLOAD, 2 + i), want.length); got = r.status === 'ok' && new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength); } catch {}
      if (!got) { verified = false; break; }
      for (let j = 0; j < want.length; j++) if (got[j] !== want[j]) throw new Error('verify failed at byte ' + (i * BLOCK + j));
    }
    await dfu.out(ABORT);
    await dfu.command(dfu.addr(0x21, base), 'addressing');
    try { await dfu.out(DNLOAD, 0); await dfu.status(); } catch { /* it reset into the new firmware: the success case */ }
    return verified;
  } finally { await dfu.close(); }
}

// ---- the agent's requests

function waitForBootloader(vid, pid, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { picker = null; render(); resolve(null); }, ms);
    picker = { vid, pid, found: (dev) => { clearTimeout(timer); picker = null; render(); resolve(dev); } };
    render();
  });
}

async function handle(req) {
  if (req.kind === 'send') {
    const d = devices.get(req.device);
    if (!d || !d.writer) return { ok: false, text: 'no serial device named ' + req.device + ' (connected: ' + [...devices.keys()].join(', ') + ')' };
    const bytes = req.hex ? Uint8Array.from((req.data.replace(/[^0-9a-f]/gi, '').match(/../g) || []).map((x) => parseInt(x, 16))) : new TextEncoder().encode(req.data);
    await d.writer.write(bytes);
    return { ok: true, text: bytes.length + ' bytes written' };
  }
  if (req.kind === 'flash') {
    const [vid, pid] = (req.usb.dfu || '0483:df11').split(':').map((x) => parseInt(x, 16));
    setStatus('Fetching ' + req.target + '…');
    const image = new Uint8Array(await (await fetch(req.url)).arrayBuffer());
    const sum = [...new Uint8Array(await crypto.subtle.digest('SHA-256', image))].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (sum !== req.sha256) return { ok: false, text: 'the image changed between the build and the flash (sha256 mismatch); build again' };
    let dev = [...devices.values()].find((d) => d.api === 'usb' && d.usb.vendorId === vid && d.usb.productId === pid)?.usb;
    if (!dev) {
      setStatus('Put the board in its bootloader (hold BOOT0, tap NRST, release), then press “Pick bootloader”.');
      dev = await waitForBootloader(vid, pid, 120000);
      if (!dev) return { ok: false, text: 'no bootloader within 2 minutes. Someone has to hold BOOT0, tap NRST, release BOOT0, and pick "STM32 BOOTLOADER" in Chrome (the Pick bootloader button on the lab page).' };
    }
    try {
      const verified = await flash(dev, image, req.flash || {}, (s) => setStatus('Flashing ' + req.target + ': ' + s));
      setStatus('Flashed ' + req.target + (verified ? ', verified.' : '.'));
      event('flashed', req.target, image.length + ' bytes' + (verified ? ', verified' : ', not verified (no read-back)'));
      return { ok: true, text: image.length + ' bytes written to 0x' + parseInt(req.flash?.address || '0x08000000', 16).toString(16) + (verified ? ', read back and verified' : ', not verified: the bootloader refused read-back') + '. The board is resetting into it.' };
    } catch (err) {
      setStatus('Flash failed: ' + err.message);
      return { ok: false, text: 'flash failed: ' + err.message };
    }
  }
  return { ok: false, text: 'this page does not know "' + req.kind + '"' };
}

async function loop() {
  for (;;) {
    try {
      const r = await fetch('/lab/device/next?wait=25');
      if (r.status === 401 || r.status === 403) return;
      const { request } = await r.json();
      if (request) post('/lab/device/result', { id: request.id, ...(await handle(request).catch((err) => ({ ok: false, text: String(err.message || err) }))) });
    } catch { await sleep(3000); }
  }
}

// ---- the dock

let dock;
function setStatus(s) { status = s; render(); }
function el(tag, attrs, ...kids) { const e = document.createElement(tag); Object.assign(e, attrs || {}); e.append(...kids.filter(Boolean)); return e; }
function render() {
  if (!document.body) return;
  if (!dock) {
    dock = el('div', { id: 'lab-dock' });
    const css = el('style', {}, `#lab-dock{position:fixed;left:12px;bottom:12px;z-index:2147483000;font:12px/1.4 ui-monospace,Menlo,monospace;color:#e8eef6;background:#0e1422ee;border:1px solid #e8eef633;border-radius:12px;padding:8px 10px;max-width:340px;box-shadow:0 4px 18px #0006}
#lab-dock b{font-weight:600;color:#2ee6f0;letter-spacing:.08em}#lab-dock button{font:inherit;color:#04121f;background:#1fa8ff;border:0;border-radius:7px;padding:3px 8px;margin:4px 4px 0 0;cursor:pointer}
#lab-dock button.ghost{background:transparent;color:#e8eef6b3;border:1px solid #e8eef633}#lab-dock .warn{color:#ffb020}#lab-dock ul{margin:4px 0 0;padding:0 0 0 14px}`);
    document.head.appendChild(css);
    document.body.appendChild(dock);
  }
  const list = [...devices.values()];
  dock.replaceChildren(
    el('div', {}, el('b', { textContent: 'DEVICES' }), ' ', list.length ? '' : el('span', { textContent: hasSerial || hasUsb ? 'none connected' : 'this browser has no WebUSB / Web Serial', className: 'warn' })),
    list.length ? el('ul', {}, ...list.map((d) => el('li', { textContent: d.name + (d.bootloader ? ' (bootloader)' : '') }))) : null,
    status ? el('div', { textContent: status, className: picker ? 'warn' : '' }) : null,
    el('div', {},
      picker ? el('button', { textContent: 'Pick bootloader', onclick: () => pickUsb([{ vendorId: picker.vid, productId: picker.pid }]).then((d) => d && picker && picker.found(d.usb)) }) : null,
      hasSerial ? el('button', { textContent: 'Serial…', className: picker ? 'ghost' : '', onclick: pickSerial }) : null,
      hasUsb ? el('button', { textContent: 'USB…', className: 'ghost', onclick: () => pickUsb([]) }) : null));
}

window.lab = {
  device: {
    list: () => [...devices.values()].map((d) => ({ name: d.name, api: d.api, id: d.id, bootloader: !!d.bootloader })),
    onChange: (f) => { listeners.add(f); return () => listeners.delete(f); },
    send: async (name, data) => { const d = devices.get(name); if (!d || !d.writer) throw new Error('no serial device ' + name); await d.writer.write(typeof data === 'string' ? new TextEncoder().encode(data) : data); },
    onData: (name, f) => { const d = devices.get(name); if (!d) throw new Error('no device ' + name); d.onData = f; },
    pickSerial, pickUsb,
  },
};
const start = () => { render(); restore().then(loop); setInterval(publish, 10000); };
document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', start) : start();
})();
