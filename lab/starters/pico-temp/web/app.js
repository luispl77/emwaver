import { flashUf2, rebootToBootsel, findRunningPort, storeDrive, storedDrive, driveReady, PICO_VID, PID_BOOTSEL } from './pico.js';
import { imageHash, markFlashed, autoEnabled, autoFlash, bindToggle, onGrant, banner } from './auto.js';
import { SerialConsole } from './serial.js';
import { stream, logLine, restore, save, saved } from './log.js';

const $ = (id) => document.getElementById(id);
const FW_URL = 'fw/temp.uf2';
const CONSOLE_BAUD = 115200;   // ignored by USB CDC, but the port wants a number

const hasSerial = 'serial' in navigator;
const hasFs = 'showDirectoryPicker' in window;
if (!hasSerial || !hasFs) $('support').textContent = 'Needs Chrome or Edge on a desktop (Web Serial' + (hasFs ? '' : ' and the drive picker') + '). You can still download the .uf2 and drag it onto the RPI-RP2 drive.';
if (!hasSerial) $('btn-connect').disabled = true;
if (!hasFs) $('btn-flash').disabled = true;

let port = null, busy = false;
const term = $('term');
restore(term);   // a reload (the Lab reloads the app when EMWaver changes it) keeps the console
const con = new SerialConsole({
  onText: (t) => { termAdd(t); stream(t); lines(t); },
  onClose: (e) => { setSerial(e ? 'Port lost: ' + e.message : 'Board rebooted, unplugged or port closed.', e ? 'bad' : ''); offline(); ui(); logLine('serial: closed'); },
});

function setStatus(id, msg, cls = '') { const e = $(id); e.textContent = msg; e.className = 'status ' + cls; }
const setConn = (m, c) => setStatus('conn-status', m, c), setFlash = (m, c) => setStatus('flash-status', m, c), setSerial = (m, c) => setStatus('serial-status', m, c);
function flog(msg) { const l = $('flash-log'); l.hidden = false; l.textContent += msg + '\n'; l.scrollTop = l.scrollHeight; stream(`[${new Date().toISOString().slice(11, 19)}] uf2: ${msg}\n`); }
function termAdd(text) {
  term.textContent += text;
  if (term.textContent.length > 60000) term.textContent = term.textContent.slice(-40000);
  term.scrollTop = term.scrollHeight;
}
const idOf = (p) => { const i = p.getInfo(); return i.usbVendorId ? `${i.usbVendorId.toString(16).padStart(4, '0')}:${i.usbProductId.toString(16).padStart(4, '0')}` : 'serial port'; };
function ui() {
  const open = con.isOpen;
  $('btn-connect').disabled = !hasSerial || busy;
  $('btn-bootsel').disabled = !port || busy;
  $('btn-flash').disabled = !hasFs || busy;
  $('send-input').disabled = !open; $('btn-send').disabled = !open;
}

// ---------------- the thermometer: lines from the firmware -> the page ----------------
const WINDOW_MS = 5 * 60 * 1000;
const st = { live: false, every: 1000, unit: saved('unit', 'C') === 'F' ? 'F' : 'C', last: null };
let samples = (saved('samples', []) || []).filter((s) => s && typeof s.t === 'number' && typeof s.c === 'number' && Date.now() - s.t < WINDOW_MS);
if (samples.length) st.last = samples[samples.length - 1];   // kept from before a reload
let buf = '', resync = [], saveTimer = null;

function lines(text) {
  buf += text;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).replace(/\r$/, '').trim(); buf = buf.slice(i + 1); if (l) handle(l); }
  if (buf.length > 512) buf = '';
}
function handle(l) {
  const w = l.split(/\s+/);
  if (w[0] === 'hello' && w[1] === 'pico-temp') { live(`Thermometer firmware v${w[2] || '?'} answering.`); return; }
  if (w[0] === 'state' && +w[1] > 0) { st.every = +w[1]; live(); renderRate(); return; }
  if (w[0] === 'temp' && w[1] !== undefined && Number.isFinite(+w[1])) {
    const c = +w[1], t = Date.now();
    samples.push({ t, c }); st.last = { t, c };
    samples = samples.filter((s) => t - s.t < WINDOW_MS);
    if (!saveTimer) saveTimer = setTimeout(() => { saveTimer = null; save('samples', samples); }, 2000);
    live(); flash(); render();
    return;
  }
  if (w[0] === 'err') setSerial('Board: ' + l.slice(4), 'bad');
}
function live(msg) {
  resync.forEach(clearTimeout); resync = [];
  if (!st.live || msg) { const h = $('hint'); h.textContent = msg || 'Board answering.'; h.className = 'hint ok'; }
  st.live = true; $('panel').disabled = false;
}
function offline(msg = 'Connect the board below to read its temperature.') {
  resync.forEach(clearTimeout); resync = [];
  st.live = false; $('panel').disabled = true;
  const h = $('hint'); h.textContent = msg; h.className = 'hint';
  render();
}
function flash() { const p = $('pulse'); p.classList.add('on'); setTimeout(() => p.classList.remove('on'), 120); }

const conv = (c) => (st.unit === 'F' ? c * 9 / 5 + 32 : c);
const fmt = (c) => conv(c).toFixed(1);
function ago(t) { const s = Math.round((Date.now() - t) / 1000); return s < 2 ? 'just now' : s < 60 ? `${s} s ago` : `${Math.floor(s / 60)} min ago`; }
function render() {
  const u = '°' + st.unit;
  $('big').firstChild.textContent = st.last && st.live ? fmt(st.last.c) : '—';
  $('big-unit').textContent = u;
  $('sub').textContent = !st.live ? (st.last ? `Last reading ${fmt(st.last.c)} ${u}, ${ago(st.last.t)}` : 'Waiting for the board') : st.last ? `Chip temperature · ${ago(st.last.t)}` : 'Chip temperature';
  for (const b of $('units').children) b.setAttribute('aria-pressed', String(b.dataset.u === st.unit));
  const cs = samples.filter((s) => Date.now() - s.t < WINDOW_MS).map((s) => s.c);
  $('lo').textContent = cs.length ? `${fmt(Math.min(...cs))} ${u}` : '—';
  $('hi').textContent = cs.length ? `${fmt(Math.max(...cs))} ${u}` : '—';
  draw();
}
function renderRate() { for (const b of $('rates').children) b.setAttribute('aria-pressed', String(+b.dataset.ms === st.every)); }

// the chart: last 5 minutes, time on x (now at the right), temperature on y; a gap of > 3 sample periods breaks the line
const cv = $('chart');
function draw() {
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  if (!W || !H) return;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const now = Date.now(), pts = samples.filter((s) => now - s.t < WINDOW_MS);
  $('chart-empty').hidden = pts.length > 0;
  const L = 44, R = 12, T = 12, B = 22;
  const vs = pts.map((s) => conv(s.c));
  let lo = vs.length ? Math.min(...vs) : 20, hi = vs.length ? Math.max(...vs) : 30;
  const span = st.unit === 'F' ? 4 : 2;                       // at least 2 °C (4 °F) tall, so noise looks like noise
  if (hi - lo < span) { const m = (hi + lo) / 2; lo = m - span / 2; hi = m + span / 2; }
  const pad = (hi - lo) * 0.12; lo -= pad; hi += pad;
  const x = (t) => L + (W - L - R) * (1 - (now - t) / WINDOW_MS), y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  // grid: 4 horizontal lines with labels, minute ticks
  g.font = '11px system-ui, sans-serif'; g.fillStyle = '#9aa7b8'; g.strokeStyle = 'rgba(232,238,246,.08)'; g.lineWidth = 1;
  g.textAlign = 'right'; g.textBaseline = 'middle';
  for (let i = 0; i <= 3; i++) {
    const v = lo + (hi - lo) * (i + 0.5) / 4, yy = Math.round(y(v)) + 0.5;
    g.beginPath(); g.moveTo(L, yy); g.lineTo(W - R, yy); g.stroke();
    g.fillText(v.toFixed(1) + '°', L - 6, yy);
  }
  g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  for (let m = 0; m <= 5; m++) {
    const xx = Math.round(x(now - m * 60000)) + 0.5;
    g.beginPath(); g.moveTo(xx, T); g.lineTo(xx, H - B); g.stroke();
    if (m === 0) { g.textAlign = 'right'; g.fillText('now', xx, H - 6); g.textAlign = 'center'; }
    else if (m === 5) { g.textAlign = 'left'; g.fillText('−5 min', xx, H - 6); g.textAlign = 'center'; }
    else if (W > 420) g.fillText(`−${m}`, xx, H - 6);
  }
  if (!pts.length) return;
  g.strokeStyle = st.live ? '#1fa8ff' : 'rgba(31,168,255,.5)'; g.lineWidth = 2; g.lineJoin = 'round'; g.lineCap = 'round';
  g.beginPath();
  const gap = Math.max(3 * st.every, 4000);
  pts.forEach((s, i) => { const X = x(s.t), Y = y(conv(s.c)); if (i === 0 || s.t - pts[i - 1].t > gap) g.moveTo(X, Y); else g.lineTo(X, Y); });
  g.stroke();
  const l = pts[pts.length - 1];
  g.fillStyle = st.live ? '#1fa8ff' : 'rgba(31,168,255,.5)'; g.beginPath(); g.arc(x(l.t), y(conv(l.c)), 3.5, 0, Math.PI * 2); g.fill();
}
new ResizeObserver(() => draw()).observe(cv);
setInterval(render, 1000);   // the chart scrolls and "n s ago" ages even between readings

async function send(cmd) {
  if (!con.isOpen) return;
  try { await con.send(cmd + '\n'); termAdd(`> ${cmd}\n`); logLine(`> ${cmd}`); }
  catch (e) { setSerial('Send failed: ' + e.message, 'bad'); }
}
for (const b of $('units').children) b.onclick = () => { st.unit = b.dataset.u; save('unit', st.unit); render(); };
for (const b of $('rates').children) b.onclick = () => send('every ' + b.dataset.ms);

// the Pico does not reset when the port opens: the firmware says hello when it sees the host (DTR); '?' asks anyway
function askState() {
  resync.forEach(clearTimeout);
  send('?');
  resync = [setTimeout(() => send('?'), 2000),
    setTimeout(() => { if (!st.live) offline('No answer from the thermometer firmware: flash it (Board, below).'); }, 4500)];
  const h = $('hint'); h.textContent = 'Connected. Waiting for the board…'; h.className = 'hint';
}

// ---------------- connect, BOOTSEL and flash (the template's, kept) ----------------
$('btn-connect').onclick = async () => {
  let p;
  try { p = await navigator.serial.requestPort({ filters: [{ usbVendorId: PICO_VID }] }); }
  catch (e) { if (e.name !== 'NotFoundError') setConn('Select failed: ' + e.message, 'bad'); return; }
  if (port && port !== p) { await con.close(); offline(); }
  port = p;
  setConn(`Port selected (${idOf(p)}).`, 'ok'); logLine(`port selected ${idOf(p)}`);
  await openConsole();
};

$('btn-bootsel').onclick = async () => {
  if (!port || busy) return;
  busy = true; ui();
  try {
    await con.close(); setSerial('Disconnected.'); offline('The board is in BOOTSEL: flash it below.');
    await rebootToBootsel(port);
    setConn('Rebooting into BOOTSEL: the RPI-RP2 drive should appear in a second. Now press Flash firmware.', 'ok');
    logLine('1200-baud touch sent');
    port = null;
  } catch (e) { setConn('Reboot failed: ' + e.message + ' (hold BOOTSEL while plugging in instead)', 'bad'); }
  finally { busy = false; ui(); }
};

async function fetchUf2() {
  const r = await fetch(FW_URL, { cache: 'no-store' });
  if (!r.ok) throw new Error(`could not fetch ${FW_URL} (HTTP ${r.status})`);
  return new Uint8Array(await r.arrayBuffer());
}

// the button (picks the drive), "Flash now" and auto.js (the drive handle kept from the last flash)
$('btn-flash').onclick = () => doFlash();
async function doFlash({ dir = null } = {}) {
  if (busy) return { ok: false, error: 'busy' };
  busy = true; ui();
  const bar = $('bar'); bar.hidden = false; bar.value = 0; $('flash-log').textContent = '';
  try {
    const bytes = await fetchUf2(), hash = await imageHash(bytes);
    flog(`${FW_URL}: ${bytes.length} bytes`);
    await con.close(); setSerial('Disconnected while flashing.'); offline('Flashing…');
    setFlash(dir ? 'Writing to the RPI-RP2 drive…' : 'Choose the RPI-RP2 drive…');
    const out = await flashUf2(bytes, {
      dir, log: flog,
      onProgress: ({ done, total }) => { bar.value = 100 * done / total; setFlash('Writing…'); },
    });
    bar.value = 100;
    setFlash(out.rebooted ? 'Written. The board rebooted into the thermometer.' : 'Written. If the drive is still there, unplug and replug the board.', 'ok');
    logLine('flash done');
    markFlashed(hash); await storeDrive(out.dir); $('btn-flash-now').hidden = true;
    busy = false;
    port = null; setConn('Looking for the running board…');
    const p = await findRunningPort();
    if (p) { port = p; setConn(`Board is running (${idOf(p)}).`, 'ok'); await openConsole(); }
    else { setConn('The board has not shown up as a serial port yet. Press Connect and pick it.', 'bad'); offline('Flashed. Press Connect (Board, below) to start reading.'); }
    return { ok: true };
  } catch (e) {
    setFlash('Flash failed: ' + e.message, 'bad'); flog('ERROR ' + e.message);
    if (!con.isOpen) offline();
    return { ok: false, error: e.message };
  } finally { busy = false; ui(); }
}

// ---------- auto-flash: 1200-baud reboot of the granted running board, then the kept drive handle ----------
// Writing to the drive needs its readwrite permission, which the browser often keeps only for the session: when it
// is not granted the page shows a one-tap "Flash now" (requestPermission needs a tap).
const runningPort = async () => (hasSerial ? (await navigator.serial.getPorts()).find((p) => { const i = p.getInfo(); return i.usbVendorId === PICO_VID && i.usbProductId !== PID_BOOTSEL; }) : null);
const writable = async (dir) => { try { return (await dir.queryPermission({ mode: 'readwrite' })) === 'granted'; } catch { return false; } };
$('btn-flash-now').onclick = async () => {
  const dir = await storedDrive();
  let ok = false;
  if (dir) { try { ok = (await dir.requestPermission({ mode: 'readwrite' })) === 'granted'; } catch {} }
  const r = await doFlash({ dir: ok ? dir : null });   // no kept drive or permission refused: pick the drive
  banner(r.ok ? 'Flashed ✓ New firmware from EMWaver is running.' : `Flash failed: ${r.error}.`, r.ok ? 'ok' : 'bad');
};
async function tryAuto() {   // on load, on the shell's 'emw-granted', on a granted board plugged in
  if (busy) return;
  if (!port) { const p = await runningPort(); if (p) { port = p; setConn(`Board is running (${idOf(p)}).`, 'ok'); ui(); } }
  let result = null;
  if (autoEnabled()) {
    let hash = null; try { hash = await imageHash(await fetchUf2()); } catch {}
    if (hash) result = await autoFlash({
      hash, kind: 'serial',
      device: async () => { if (port) return true; const d = await storedDrive(); return !!d && await writable(d) && await driveReady(d); },
      run: async () => {
        if (port) {
          busy = true; ui();
          try { await con.close(); offline('Flashing new firmware…'); await rebootToBootsel(port); logLine('auto-flash: 1200-baud touch sent'); setConn('Rebooted into BOOTSEL for the new firmware.', 'ok'); port = null; }
          catch (e) { return { ok: false, error: 'reboot into BOOTSEL failed: ' + e.message }; }
          finally { busy = false; ui(); }
        }
        const dir = await storedDrive();
        if (dir && await writable(dir)) {
          if (!(await driveReady(dir, 8000))) return { ok: false, error: 'the RPI-RP2 drive did not appear' };
          return doFlash({ dir });
        }
        $('btn-flash-now').hidden = false;
        return { pending: 'New firmware from EMWaver: the Pico is in BOOTSEL. Tap Flash now to write it (the browser asks for the drive once per session).' };
      },
    });
  }
  if (result !== 'flashed' && result !== 'pending' && port && !busy && !con.isOpen) await openConsole();
}
bindToggle($('auto-flash'));
onGrant(tryAuto);

// one open port serves the thermometer panel and the console
async function openConsole() {
  if (!port || con.isOpen) return;
  try {
    if (port.getInfo().usbProductId === PID_BOOTSEL) throw new Error('the board is in BOOTSEL (no serial): flash it first');
    buf = '';
    await con.open(port, CONSOLE_BAUD);
    setSerial('Connected.', 'ok'); logLine('serial: opened');
    askState();
  } catch (e) { setSerial('Open failed: ' + e.message, 'bad'); }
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
  if (ev.target === port && !busy) { port = null; setConn('Board unplugged or rebooted. Connect again.'); offline(); ui(); }
});
renderRate(); offline(); ui();
tryAuto();
