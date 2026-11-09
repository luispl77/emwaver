import { parseIntelHex, flash } from './stk500.js';
import { SerialConsole } from './serial.js';
import { stream, logLine, restore } from './log.js';
import { imageHash, markFlashed, autoEnabled, autoFlash, bindToggle, onGrant } from './auto.js';

const $ = (id) => document.getElementById(id);
const FW_URL = 'fw/led.ino.hex';
const CONSOLE_BAUD = 115200;
// Optiboot (Uno, new Nano) sits in the last 512 bytes; the old Nano bootloader takes 2 KB.
const BOOT = {
  uno: { baudRate: 115200, maxSize: 32256 },
  'nano-old': { baudRate: 57600, maxSize: 30720 },
};
// Arduino (2341, 2a03), CH340 (1a86), FTDI (0403), CP210x (10c4), Prolific (067b).
const FILTERS = [0x2341, 0x2a03, 0x1a86, 0x0403, 0x10c4, 0x067b].map((v) => ({ usbVendorId: v }));

const hasSerial = 'serial' in navigator;
if (!hasSerial) { $('support').textContent = 'This browser has no Web Serial. Use Chrome or Edge on a desktop.'; $('btn-connect').disabled = true; }

let port = null, busy = false;
const term = $('term');
restore(term);   // a reload (the Lab reloads the app when EMWaver changes it) keeps the console
const con = new SerialConsole({
  onText: (t) => { termAdd(t); stream(t); lines(t); },
  onClose: (e) => { setSerial(e ? 'Port lost: ' + e.message : 'Board unplugged or port closed.', e ? 'bad' : ''); offline(); ui(); logLine('serial: closed'); },
});

function setStatus(id, msg, cls = '') { const e = $(id); e.textContent = msg; e.className = 'status ' + cls; }
const setFlash = (m, c) => setStatus('flash-status', m, c), setSerial = (m, c) => setStatus('serial-status', m, c);
function flog(msg) { const l = $('flash-log'); l.hidden = false; l.textContent += msg + '\n'; l.scrollTop = l.scrollHeight; stream(`[${new Date().toISOString().slice(11, 19)}] stk500: ${msg}\n`); }
function termAdd(text) {
  term.textContent += text;
  if (term.textContent.length > 60000) term.textContent = term.textContent.slice(-40000);
  term.scrollTop = term.scrollHeight;
}
function ui() {
  const open = con.isOpen;
  $('btn-connect').disabled = !hasSerial || busy;
  $('btn-flash').disabled = !port || busy;
  $('boot').disabled = busy;
  $('send-input').disabled = !open; $('btn-send').disabled = !open;
}

// ---------------- the LED panel: lines from the firmware -> the page ----------------
const PATTERNS = {
  steady: { name: 'Steady', note: 'Steady: the LED just stays on; the speed does nothing here.' },
  blink: { name: 'Blink', note: 'Blink: on for half a period, off for the other half.' },
  heart: { name: 'Heartbeat', note: 'Heartbeat: two quick beats and a rest, one heartbeat per period.' },
  sos: { name: 'SOS', note: 'SOS in Morse (· · · — — — · · ·): a dot lasts half a period, a dash three times that.' },
};
const MS_MIN = 50, MS_MAX = 2000;
const st = { live: false, on: false, pattern: 'blink', ms: 500, led: null };   // led: true | false | 'blink'
let buf = '', resync = [];

function lines(text) {
  buf += text;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).replace(/\r$/, '').trim(); buf = buf.slice(i + 1); if (l) handle(l); }
  if (buf.length > 512) buf = '';
}
function handle(l) {
  const w = l.split(/\s+/);
  if (w[0] === 'hello' && w[1] === 'uno-led') { live(`LED firmware v${w[2] || '?'} answering.`); return; }
  if (w[0] === 'state' && w.length >= 4 && PATTERNS[w[2]]) {
    st.on = w[1] === '1'; st.pattern = w[2]; st.ms = Math.min(MS_MAX, Math.max(MS_MIN, +w[3] || 500));
    live(); render(); return;
  }
  if (w[0] === 'led') { st.led = w[1] === 'blink' ? 'blink' : w[1] === '1'; renderDot(); return; }
  if (w[0] === 'err') setSerial('Board: ' + l.slice(4), 'bad');
}
function live(msg) {
  resync.forEach(clearTimeout); resync = [];
  if (!st.live || msg) { const h = $('hint'); h.textContent = msg || 'Board answering.'; h.className = 'hint ok'; }
  st.live = true; $('panel').disabled = false;
}
function offline(msg = 'Connect the board below to drive its LED.') {
  resync.forEach(clearTimeout); resync = []; clearTimeout(askTimer);
  st.live = false; st.led = null; $('panel').disabled = true;
  const h = $('hint'); h.textContent = msg; h.className = 'hint';
  renderDot();
}

const hz = (ms) => 1000 / ms;
const fmtHz = (h) => (h >= 10 ? h.toFixed(0) : h >= 1 ? (+h.toFixed(1)).toString() : h.toFixed(2).replace(/0$/, ''));
// the slider is logarithmic: 0 .. 1000 -> 0.5 .. 20 blinks per second
const toMs = (v) => Math.round(1000 / (0.5 * Math.pow(40, v / 1000)));
const toSlider = (ms) => Math.round(1000 * Math.log(1000 / ms / 0.5) / Math.log(40));
let dragging = false;

function speedText(ms) { $('speed-out').innerHTML = `<b>${fmtHz(hz(ms))}</b> blinks/s · ${ms} ms`; }
function render() {
  const sw = $('power');
  sw.setAttribute('aria-checked', String(st.on)); $('power-label').textContent = st.on ? 'On' : 'Off';
  for (const b of $('patterns').children) b.setAttribute('aria-pressed', String(b.dataset.p === st.pattern));
  if (!dragging) { $('speed').value = toSlider(st.ms); speedText(st.ms); }
  $('pattern-note').textContent = PATTERNS[st.pattern].note;
  $('led-sub').textContent = !st.on ? `${PATTERNS[st.pattern].name} · switched off` : st.pattern === 'steady' ? 'Steady' : `${PATTERNS[st.pattern].name} · ${fmtHz(hz(st.ms))} per second`;
  renderDot();
}
function renderDot() {
  const d = $('dot'), t = $('led-text');
  const fast = st.live && st.on && st.led === 'blink';
  d.classList.toggle('fast', fast);
  d.style.setProperty('--period', (st.pattern === 'heart' ? st.ms / 2 : st.ms) + 'ms');
  d.classList.toggle('on', st.live && st.led === true);
  t.textContent = !st.live ? 'LED —' : !st.on ? 'LED off' : fast ? 'Blinking fast' : st.led ? 'LED on' : 'LED off';
  if (!st.live) $('led-sub').textContent = 'Waiting for the board';
}

async function send(cmd) {
  if (!con.isOpen) return;
  try { await con.send(cmd + '\n'); termAdd(`> ${cmd}\n`); logLine(`> ${cmd}`); }
  catch (e) { setSerial('Send failed: ' + e.message, 'bad'); }
}
$('power').onclick = () => send(st.on ? 'off' : 'on');
for (const b of $('patterns').children) b.onclick = () => send('pattern ' + b.dataset.p);
// while dragging: at most one rate command every 150 ms, and the last one always goes out
let rateTimer = null, rateSent = 0, ratePending = null;
function rate(ms) {
  ratePending = ms;
  const wait = 150 - (Date.now() - rateSent);
  if (rateTimer) return;
  rateTimer = setTimeout(() => { rateTimer = null; rateSent = Date.now(); if (ratePending !== st.ms) send('rate ' + ratePending); }, Math.max(0, wait));
}
const sl = $('speed');
sl.oninput = () => { dragging = true; const ms = toMs(+sl.value); speedText(ms); rate(ms); };
sl.onchange = () => { const ms = toMs(+sl.value); rate(ms); setTimeout(() => { dragging = false; }, 400); };

// After the port opens the Uno resets (DTR) and prints hello + state by itself. '?' once the bootloader is done
// (~2 s) resyncs anyway (a Nano without auto-reset, a line lost in the reset); a second one, and a hint, only if
// nothing answered: the firmware on the board is something else.
let askTimer = null;
function askState() {
  resync.forEach(clearTimeout); clearTimeout(askTimer);
  askTimer = setTimeout(() => send('?'), 2000);
  resync = [setTimeout(() => send('?'), 4500),
    setTimeout(() => { if (!st.live) offline('No answer from the LED firmware: press Flash firmware below.'); }, 7000)];
  const h = $('hint'); h.textContent = 'Connected. Waiting for the board…'; h.className = 'hint';
}

// ---------------- connect and flash (the template's, kept) ----------------
$('btn-connect').onclick = async () => {
  let p;
  try { p = await navigator.serial.requestPort({ filters: FILTERS }); }
  catch (e) { if (e.name !== 'NotFoundError') setFlash('Select failed: ' + e.message, 'bad'); return; }
  if (port && port !== p) { await con.close(); offline(); }
  port = p;
  const i = p.getInfo();
  const id = i.usbVendorId ? `${i.usbVendorId.toString(16).padStart(4, '0')}:${i.usbProductId.toString(16).padStart(4, '0')}` : 'serial port';
  setFlash(`Port selected (${id}).`, 'ok');
  logLine(`port selected ${id}`);
  await openConsole();
};

// the button, and auto.js when EMWaver rebuilt the firmware
async function fetchHex() {
  const r = await fetch(FW_URL, { cache: 'no-store' });
  if (!r.ok) throw new Error(`could not fetch ${FW_URL} (HTTP ${r.status})`);
  return r.text();
}
$('btn-flash').onclick = () => doFlash();
async function doFlash() {
  if (!port || busy) return { ok: false, error: 'no port or busy' };
  busy = true; ui();
  const bar = $('bar'); bar.hidden = false; bar.value = 0; $('flash-log').textContent = '';
  const picked = $('boot').value, other = picked === 'uno' ? 'nano-old' : 'uno';
  try {
    const hex = await fetchHex(), hash = await imageHash(new TextEncoder().encode(hex));
    const { data } = parseIntelHex(hex, BOOT[picked].maxSize);
    flog(`${FW_URL}: ${data.length} bytes`);
    await con.close(); setSerial('Disconnected while flashing.'); offline('Flashing…');
    const run = (key) => {
      setFlash(`Resetting into the bootloader at ${BOOT[key].baudRate}…`);
      return flash(port, data, {
        baudRate: BOOT[key].baudRate, maxSize: BOOT[key].maxSize, log: flog,
        onProgress: ({ phase, done, total }) => { bar.value = 100 * done / total; setFlash(phase === 'write' ? 'Writing…' : 'Verifying…'); },
      });
    };
    let out;
    try { out = await run(picked); }
    catch (e) {   // the bootloader never answered: the other common rate (old Nano 57600 / Optiboot 115200) once
      if (!/no answer from the bootloader/.test(e.message)) throw e;
      flog(`${e.message}\ntrying ${BOOT[other].baudRate} baud instead`);
      out = await run(other);
      $('boot').value = other;
    }
    bar.value = 100;
    setFlash(`Flashed and verified: ${out.bytes} bytes on the ${out.part}. The LED firmware is running.`, 'ok');
    logLine('flash ok');
    markFlashed(hash);
    busy = false;
    await openConsole();
    return { ok: true };
  } catch (e) {
    setFlash('Flash failed: ' + e.message, 'bad'); flog('ERROR ' + e.message);
    if (!con.isOpen) offline();
    return { ok: false, error: e.message };
  } finally { busy = false; ui(); }
}

// auto-flash: new image + a port this browser already granted (getPorts, no click)
const grantedPort = async () => (await navigator.serial.getPorts()).find((p) => FILTERS.some((f) => p.getInfo().usbVendorId === f.usbVendorId));
async function tryAuto() {   // on load, on the shell's 'emw-granted', on a granted board plugged in
  if (!hasSerial || busy) return;
  if (!port) {   // granted by the Lab shell's Connect board, or by Connect here on an earlier visit
    const p = await grantedPort();
    if (p) { port = p; setFlash('Board found.', 'ok'); logLine('granted port found'); ui(); }
  }
  if (autoEnabled()) {
    let hash = null; try { hash = await imageHash(new TextEncoder().encode(await fetchHex())); } catch {}
    if (hash) await autoFlash({ hash, kind: 'serial', device: async () => port, run: () => doFlash() });
  }
  if (port && !busy && !con.isOpen) await openConsole();
}
bindToggle($('auto-flash'));

// one open port serves the LED panel and the console
async function openConsole() {
  if (!port || con.isOpen) return;
  try {
    buf = '';
    await con.open(port, CONSOLE_BAUD);
    setSerial(`Connected at ${CONSOLE_BAUD} baud.`, 'ok'); logLine('serial: opened');
    askState();
  } catch (e) { setSerial('Open failed: ' + e.message + ' (is the port open in another tab or program?)', 'bad'); }
  ui();
}
$('send-form').onsubmit = async (ev) => {
  ev.preventDefault();
  const v = $('send-input').value; if (!v) return;
  $('send-input').value = '';
  await send(v);
};
$('btn-clear').onclick = () => { term.textContent = ''; };

if (hasSerial) navigator.serial.addEventListener('disconnect', (ev) => {
  if (ev.target === port && !busy) { port = null; setFlash('Board unplugged. Connect again.'); offline(); ui(); }
});
onGrant(tryAuto);
render(); offline(); ui();
tryAuto();
