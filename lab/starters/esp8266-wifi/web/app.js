// Wi-Fi scanner on an ESP8266 NodeMCU / Wemos D1 mini: the board section (connect, flash, auto-flash) and the serial
// console come from the esp8266-nodemcu template unchanged in logic; the scanner panel is scanner.js, fed by the same
// open port.
import { flashEsp } from './esp.js';
import { md5hex } from './md5.js';
import { SerialConsole } from './serial.js';
import { stream, logLine, restore } from './log.js';
import { imageHash, markFlashed, autoEnabled, autoFlash, bindToggle, onGrant } from './auto.js';
import { createScanner } from './scanner.js';

const $ = (id) => document.getElementById(id);
const CHIP = 'ESP8266';   // esptool-js CHIP_NAME; the manifest says the same, and any other chip is refused
// USB-serial bridges found on ESP8266 boards: CH340 (NodeMCU v3, D1 mini), CP210x (NodeMCU v2), FTDI, Prolific.
const FILTERS = [0x1a86, 0x10c4, 0x0403, 0x067b].map((v) => ({ usbVendorId: v }));
const conBaud = () => Number($('con-baud').value);

const hasSerial = 'serial' in navigator;
if (!hasSerial) { $('support').textContent = 'This browser has no Web Serial. Use Chrome or Edge on a desktop.'; $('btn-connect').disabled = true; }

let port = null, busy = false, manifest = null;
const term = $('term');
restore(term);   // a reload (the Lab reloads the app when EMWaver changes it) keeps the console
const con = new SerialConsole({
  onText: (t) => { termAdd(t); stream(t); scanner.feed(t); },
  onClose: (e) => { setSerial(e ? 'Port lost: ' + e.message : 'Board unplugged or port closed.', e ? 'bad' : ''); scanner.closed(); ui(); logLine('serial: closed'); },
});
const scanner = createScanner({
  chip: 'esp8266',
  onChange: () => ui(),   // the Flash button's emphasis follows the scanner's state
  send: async (cmd) => { await con.send(cmd + '\n'); termAdd(`> ${cmd}\n`); logLine(`> ${cmd}`); },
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
  $('btn-flash').classList.toggle('primary', !!port && !scanner.state.ready && !busy);   // the next step, until the scanner answers
  $('btn-reset').disabled = !open || busy;
  $('send-input').disabled = !open; $('btn-send').disabled = !open;
}

// ---------- firmware manifest (written by fw/build.sh) ----------
async function loadManifest() {
  try {
    const r = await fetch('fw/manifest.json', { cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    manifest = await r.json();
    if (manifest.chip !== CHIP) { const c = manifest.chip; manifest = null; throw Object.assign(new Error(`fw/manifest.json is for ${c}, this page flashes ${CHIP}.`), { shown: true }); }
    $('parts').innerHTML = '';
    for (const p of manifest.parts) {
      const li = document.createElement('li');
      li.innerHTML = `<code></code> at <code></code>, ${p.size.toLocaleString()} bytes`;
      li.children[0].textContent = 'fw/' + p.file; li.children[1].textContent = p.offset;
      $('parts').append(li);
    }
    const im = manifest.image ? ` Image header: ${manifest.image.flashMode}, ${manifest.image.flashFreq}, ${manifest.image.flashSize}.` : '';
    const li = document.createElement('li'); li.textContent = `Built ${manifest.built} with ${manifest.core} for ${manifest.fqbn}.${im}`; $('parts').append(li);
  } catch (e) {
    manifest = null; $('parts').innerHTML = '';
    const li = document.createElement('li'); li.textContent = e.shown ? e.message : 'No fw/manifest.json: run fw/build.sh.'; $('parts').append(li);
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
  setFlash(`Port selected (${id}).`, 'ok');
  logLine(`port selected ${id}`);
  await openConsole();
};

// ---------- flash (the button, and auto.js when EMWaver rebuilt the firmware) ----------
$('btn-flash').onclick = () => doFlash();
async function doFlash() {
  if (!port || busy) return { ok: false, error: 'no port or busy' };
  busy = true; scanner.busy(true); ui();
  const bar = $('bar'); bar.hidden = false; bar.value = 0; $('flash-log').textContent = '';
  try {
    const files = await fetchParts();
    const hash = await imageHash(files.map((f) => f.data));
    await con.close(); scanner.closed(); setSerial('Port handed to the flasher.');
    setFlash('Connecting to the ROM loader…');
    const { chip } = await flashEsp(port, files, {
      chipName: CHIP, baudrate: Number($('baud').value),
      flashMode: manifest.flashMode || 'keep', flashFreq: manifest.flashFreq || 'keep', flashSize: manifest.flashSize || 'keep',
      log: flog,
      onConnected: (c) => setFlash(`Connected: ${c}. Writing…`),
      onProgress: (f) => { bar.value = 100 * f; },
    });
    bar.value = 100;
    setFlash(`Flashed and verified (MD5) on ${chip}. The board restarted.`, 'ok');
    logLine('flash ok');
    markFlashed(hash);
    $('con-baud').value = '115200';
    busy = false; scanner.busy(false);
    await openConsole();   // the scanner sends "?" as soon as the port is open
    return { ok: true };
  } catch (e) {
    const hint = /connect|timeout|sync/i.test(e.message)
      ? ' — NodeMCU: hold FLASH, tap RST, release FLASH; D1 mini: D3 to GND, tap RST, remove the wire. Then press Flash again.' : '';
    setFlash('Flash failed: ' + e.message + hint, 'bad'); flog('ERROR ' + e.message);
    return { ok: false, error: e.message };
  } finally {
    busy = false; scanner.busy(false); ui();
    if (port && !con.isOpen) openConsole();   // after a failed flash too: the old firmware may still answer
  }
}

// ---------- auto-flash: new image + a port this browser already granted (getPorts, no click) ----------
const grantedPort = async () => (await navigator.serial.getPorts()).find((p) => FILTERS.some((f) => p.getInfo().usbVendorId === f.usbVendorId));
async function tryAuto() {   // on load, on the shell's 'emw-granted', on a granted board plugged in
  if (!hasSerial || busy) return;
  if (!port) {   // granted by the Lab shell's Connect board, or by Connect here on an earlier visit
    const p = await grantedPort();
    if (p) { port = p; setFlash('Board connected.', 'ok'); logLine('granted port found'); ui(); }
  }
  if (manifest && autoEnabled()) {
    let hash = null; try { hash = await imageHash((await fetchParts()).map((f) => f.data)); } catch {}
    if (hash) await autoFlash({ hash, kind: 'serial', device: async () => port, run: () => doFlash() });
  }
  if (port && !busy && !con.isOpen) await openConsole();
}
bindToggle($('auto-flash'));

// ---------- the port: one open port serves the scanner and the console ----------
async function openConsole() {
  if (!port || con.isOpen || busy) return;
  const baud = conBaud();
  try {
    await con.open(port, baud);
    setSerial(`Serial open at ${baud} baud.` + (baud === 74880 ? ' Reset the board to see the ROM messages; the scanner cannot be used at this rate.' : ''), 'ok');
    logLine(`serial: opened at ${baud}`);
    scanner.opened();
  } catch (e) { setSerial('Open failed: ' + e.message + ' (is another tab or program using the port?)', 'bad'); }
  ui();
}
$('con-baud').onchange = async () => { if (con.isOpen && !busy) { await con.close(); scanner.closed(); await openConsole(); } };
$('btn-reset').onclick = async () => {   // RST low through RTS, GPIO0 high (DTR off): a normal reboot
  try {
    await port.setSignals({ dataTerminalReady: false, requestToSend: true });
    await new Promise((r) => setTimeout(r, 120));
    await port.setSignals({ dataTerminalReady: false, requestToSend: false });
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
  if (ev.target === port && !busy) { port = null; scanner.closed(); setFlash('Board unplugged. Connect again.'); ui(); }
});
onGrant(tryAuto);
loadManifest().then(tryAuto);
ui();
