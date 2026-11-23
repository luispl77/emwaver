import { flashEsp32 } from './esp.js';
import { md5hex } from './md5.js';
import { SerialConsole } from './serial.js';
import { stream, logLine, restore } from './log.js';
import { imageHash, markFlashed, autoEnabled, autoFlash, bindToggle, onGrant } from './auto.js';

const $ = (id) => document.getElementById(id);
const CONSOLE_BAUD = 115200;
// USB-serial bridges found on ESP32 DevKits: CP210x, CH340/CH9102, FTDI, Prolific, Espressif native USB.
const FILTERS = [0x10c4, 0x1a86, 0x0403, 0x067b, 0x303a].map((v) => ({ usbVendorId: v }));

const hasSerial = 'serial' in navigator;
if (!hasSerial) { $('support').textContent = 'This browser has no Web Serial. Use Chrome or Edge on a desktop.'; $('btn-connect').disabled = true; }

let port = null, busy = false, manifest = null;
const term = $('term');
restore(term);   // a reload (the Lab reloads the app when EMWaver changes it) keeps the console
const con = new SerialConsole({
  onText: (t) => { termAdd(t); stream(t); },
  onClose: (e) => { setSerial(e ? 'Port lost: ' + e.message : 'Board unplugged or port closed.', e ? 'bad' : ''); ui(); logLine('serial: closed'); },
});

function setStatus(id, msg, cls = '') { const e = $(id); e.textContent = msg; e.className = 'status ' + cls; }
const setFlash = (m, c) => setStatus('flash-status', m, c), setSerial = (m, c) => setStatus('serial-status', m, c);
function flog(msg) { const l = $('flash-log'); l.hidden = false; l.textContent += msg + '\n'; l.scrollTop = l.scrollHeight; stream(`[${new Date().toISOString().slice(11, 19)}] esptool: ${msg}\n`); }
function termAdd(text) {
  term.textContent += text;
  if (term.textContent.length > 60000) term.textContent = term.textContent.slice(-40000);
  term.scrollTop = term.scrollHeight;
}
function ui() {
  const open = con.isOpen;
  $('btn-connect').disabled = !hasSerial || busy;
  $('btn-flash').disabled = !port || busy || !manifest;
  $('btn-open').disabled = !port || open || busy;
  $('btn-close').disabled = !open || busy;
  $('btn-reset').disabled = !open || busy;
  $('send-input').disabled = !open; $('btn-send').disabled = !open;
}

// ---------- firmware manifest (written by fw/build.sh) ----------
async function loadManifest() {
  try {
    const r = await fetch('fw/manifest.json', { cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    manifest = await r.json();
    $('parts').innerHTML = '';
    for (const p of manifest.parts) {
      const li = document.createElement('li');
      li.innerHTML = `<code></code> at <code></code>, ${p.size.toLocaleString()} bytes`;
      li.children[0].textContent = 'fw/' + p.file; li.children[1].textContent = p.offset;
      $('parts').append(li);
    }
    const li = document.createElement('li'); li.textContent = `Built ${manifest.built} with ${manifest.core} for ${manifest.fqbn}.`; $('parts').append(li);
  } catch (e) {
    manifest = null; $('parts').innerHTML = '<li>No fw/manifest.json: run fw/build.sh.</li>';
  }
  ui();
}

async function fetchParts() {
  const out = [];
  for (const p of manifest.parts) {
    const r = await fetch('fw/' + p.file, { cache: 'no-store' });
    if (!r.ok) throw new Error(`could not fetch fw/${p.file} (HTTP ${r.status})`);
    const data = new Uint8Array(await r.arrayBuffer());
    if (data.length !== p.size) throw new Error(`fw/${p.file} is ${data.length} bytes, manifest says ${p.size}`);
    if (p.md5 && md5hex(data) !== p.md5) throw new Error(`fw/${p.file} does not match its MD5 in the manifest`);
    out.push({ data, address: Number(p.offset), name: p.file });
  }
  return out;
}

// ---------- connect ----------
$('btn-connect').onclick = async () => {
  let p;
  try { p = await navigator.serial.requestPort({ filters: FILTERS }); }
  catch (e) { if (e.name !== 'NotFoundError') setFlash('Select failed: ' + e.message, 'bad'); return; }
  if (port && port !== p) await con.close();
  port = p;
  const i = p.getInfo();
  const id = i.usbVendorId ? `${i.usbVendorId.toString(16).padStart(4, '0')}:${i.usbProductId.toString(16).padStart(4, '0')}` : 'serial port';
  setFlash(`Port selected (${id}). Press Flash firmware, or open the console to see what runs now.`, 'ok');
  logLine(`port selected ${id}`);
  await openConsole();
};

// ---------- flash (the button, and auto.js when EMWaver rebuilt the firmware) ----------
$('btn-flash').onclick = () => doFlash();
async function doFlash() {
  if (!port || busy) return { ok: false, error: 'no port or busy' };
  busy = true; ui();
  const bar = $('bar'); bar.hidden = false; bar.value = 0; $('flash-log').textContent = '';
  try {
    const files = await fetchParts();
    const hash = await imageHash(files.map((f) => f.data));   // all parts: the image's identity
    await con.close(); setSerial('Console closed while flashing.');
    setFlash('Connecting to the ROM loader…');
    const { chip } = await flashEsp32(port, files, {
      baudrate: Number($('baud').value), chipName: manifest.chip,
      flashMode: manifest.flashMode || 'keep', flashFreq: manifest.flashFreq || 'keep', flashSize: manifest.flashSize || 'keep',
      log: flog,
      onConnected: (c) => setFlash(`Connected: ${c}. Writing…`),
      onProgress: (f) => { bar.value = 100 * f; },
    });
    bar.value = 100;
    setFlash(`Flashed and verified (MD5) on ${chip}. The board restarted.`, 'ok');
    logLine('flash ok');
    markFlashed(hash);
    busy = false;
    await openConsole();
    return { ok: true };
  } catch (e) {
    const hint = /connect|timeout|sync/i.test(e.message) ? ' — hold BOOT, tap EN, release BOOT, then press Flash again.' : '';
    setFlash('Flash failed: ' + e.message + hint, 'bad'); flog('ERROR ' + e.message);
    return { ok: false, error: e.message };
  } finally { busy = false; ui(); }
}

// ---------- auto-flash: new image + a port this browser already granted (getPorts, no click) ----------
const grantedPort = async () => (await navigator.serial.getPorts()).find((p) => FILTERS.some((f) => p.getInfo().usbVendorId === f.usbVendorId));
async function tryAuto() {   // on load, on the shell's 'emw-granted', on a granted board plugged in
  if (!hasSerial || busy) return;
  if (!port) {   // granted by the Lab shell's Connect board, or by Connect here on an earlier visit
    const p = await grantedPort();
    if (p) { port = p; setFlash('Board connected. Press Flash firmware, or watch the console.', 'ok'); logLine('granted port found'); ui(); }
  }
  if (manifest && autoEnabled()) {
    let hash = null; try { hash = await imageHash((await fetchParts()).map((f) => f.data)); } catch {}
    if (hash) await autoFlash({ hash, kind: 'serial', device: async () => port, run: () => doFlash() });
  }
  if (port && !busy && !con.isOpen) await openConsole();
}
bindToggle($('auto-flash'));

// ---------- console ----------
async function openConsole() {
  if (!port || con.isOpen) return;
  try {
    await con.open(port, CONSOLE_BAUD);
    setSerial(`Console open at ${CONSOLE_BAUD} baud.`, 'ok'); logLine('serial: opened');
  } catch (e) { setSerial('Open failed: ' + e.message, 'bad'); }
  ui();
}
$('btn-open').onclick = openConsole;
$('btn-close').onclick = async () => { await con.close(); setSerial('Console closed.'); logLine('serial: closed'); ui(); };
$('btn-reset').onclick = async () => {   // EN low through RTS, IO0 high (DTR off): a normal reboot
  try {
    await port.setSignals({ dataTerminalReady: false, requestToSend: true });
    await new Promise((r) => setTimeout(r, 1000));
    await port.setSignals({ dataTerminalReady: true, requestToSend: true });  // release with both on: on the EMWaver Air (CH343, macOS) both off left EN low
    logLine('reset via RTS');
  } catch (e) { setSerial('Reset failed: ' + e.message, 'bad'); }
};
$('send-form').onsubmit = async (ev) => {
  ev.preventDefault();
  const v = $('send-input').value; if (!v) return;
  $('send-input').value = '';
  try { await con.send(v + '\n'); termAdd(`> ${v}\n`); logLine(`> ${v}`); }
  catch (e) { setSerial('Send failed: ' + e.message, 'bad'); }
};
$('btn-clear').onclick = () => { term.textContent = ''; };

if (hasSerial) navigator.serial.addEventListener('disconnect', (ev) => {
  if (ev.target === port && !busy) { port = null; setFlash('Board unplugged. Connect again.'); ui(); }
});
onGrant(tryAuto);
loadManifest().then(tryAuto);
ui();
