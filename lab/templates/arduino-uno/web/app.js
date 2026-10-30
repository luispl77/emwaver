import { parseIntelHex, flash } from './stk500.js';
import { SerialConsole } from './serial.js';
import { stream, logLine } from './log.js';

const $ = (id) => document.getElementById(id);
const FW_URL = 'fw/blink.ino.hex';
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
const con = new SerialConsole({
  onText: (t) => { termAdd(t); stream(t); },
  onClose: (e) => { setSerial(e ? 'Port lost: ' + e.message : 'Board unplugged or port closed.', e ? 'bad' : ''); ui(); logLine('serial: closed'); },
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
  $('btn-open').disabled = !port || open || busy;
  $('btn-close').disabled = !open || busy;
  $('send-input').disabled = !open; $('btn-send').disabled = !open;
}

$('btn-connect').onclick = async () => {
  let p;
  try { p = await navigator.serial.requestPort({ filters: FILTERS }); }
  catch (e) { if (e.name !== 'NotFoundError') setFlash('Select failed: ' + e.message, 'bad'); return; }
  if (port && port !== p) await con.close();
  port = p;
  const i = p.getInfo();
  const id = i.usbVendorId ? `${i.usbVendorId.toString(16).padStart(4, '0')}:${i.usbProductId.toString(16).padStart(4, '0')}` : 'serial port';
  setFlash(`Port selected (${id}). Press Flash firmware.`, 'ok');
  logLine(`port selected ${id}`);
  await openConsole();
};

$('btn-flash').onclick = async () => {
  if (!port || busy) return;
  busy = true; ui();
  const bar = $('bar'); bar.hidden = false; bar.value = 0; $('flash-log').textContent = '';
  const picked = $('boot').value, other = picked === 'uno' ? 'nano-old' : 'uno';
  try {
    const r = await fetch(FW_URL, { cache: 'no-store' });
    if (!r.ok) throw new Error(`could not fetch ${FW_URL} (HTTP ${r.status})`);
    const { data } = parseIntelHex(await r.text(), BOOT[picked].maxSize);
    flog(`${FW_URL}: ${data.length} bytes`);
    await con.close(); setSerial('Console closed while flashing.');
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
    setFlash(`Flashed and verified: ${out.bytes} bytes on the ${out.part}. The sketch is running.`, 'ok');
    logLine('flash ok');
    busy = false;
    await openConsole();
  } catch (e) {
    setFlash('Flash failed: ' + e.message, 'bad'); flog('ERROR ' + e.message);
  } finally { busy = false; ui(); }
};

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
ui();
