import { flashUf2, rebootToBootsel, findRunningPort, PICO_VID, PID_BOOTSEL } from './pico.js';
import { SerialConsole } from './serial.js';
import { stream, logLine } from './log.js';

const $ = (id) => document.getElementById(id);
const FW_URL = 'fw/blink.uf2';
const CONSOLE_BAUD = 115200;   // ignored by USB CDC, but the port wants a number

const hasSerial = 'serial' in navigator;
const hasFs = 'showDirectoryPicker' in window;
if (!hasSerial || !hasFs) $('support').textContent = 'Needs Chrome or Edge on a desktop (Web Serial' + (hasFs ? '' : ' and the drive picker') + '). You can still download the .uf2 and drag it onto the RPI-RP2 drive.';
if (!hasSerial) $('btn-connect').disabled = true;
if (!hasFs) $('btn-flash').disabled = true;

let port = null, busy = false;
const term = $('term');
const con = new SerialConsole({
  onText: (t) => { termAdd(t); stream(t); },
  onClose: (e) => { setSerial(e ? 'Port lost: ' + e.message : 'Board rebooted, unplugged or port closed.', e ? 'bad' : ''); ui(); logLine('serial: closed'); },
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
  $('btn-open').disabled = !port || open || busy;
  $('btn-close').disabled = !open || busy;
  $('send-input').disabled = !open; $('btn-send').disabled = !open;
}

$('btn-connect').onclick = async () => {
  let p;
  try { p = await navigator.serial.requestPort({ filters: [{ usbVendorId: PICO_VID }] }); }
  catch (e) { if (e.name !== 'NotFoundError') setConn('Select failed: ' + e.message, 'bad'); return; }
  if (port && port !== p) await con.close();
  port = p;
  setConn(`Port selected (${idOf(p)}).`, 'ok'); logLine(`port selected ${idOf(p)}`);
  await openConsole();
};

$('btn-bootsel').onclick = async () => {
  if (!port || busy) return;
  busy = true; ui();
  try {
    await con.close(); setSerial('Console closed.');
    await rebootToBootsel(port);
    setConn('Rebooting into BOOTSEL: the RPI-RP2 drive should appear in a second. Now press Flash firmware.', 'ok');
    logLine('1200-baud touch sent');
    port = null;
  } catch (e) { setConn('Reboot failed: ' + e.message + ' (hold BOOTSEL while plugging in instead)', 'bad'); }
  finally { busy = false; ui(); }
};

$('btn-flash').onclick = async () => {
  if (busy) return;
  busy = true; ui();
  const bar = $('bar'); bar.hidden = false; bar.value = 0; $('flash-log').textContent = '';
  try {
    const r = await fetch(FW_URL, { cache: 'no-store' });
    if (!r.ok) throw new Error(`could not fetch ${FW_URL} (HTTP ${r.status})`);
    const bytes = new Uint8Array(await r.arrayBuffer());
    flog(`${FW_URL}: ${bytes.length} bytes`);
    await con.close(); setSerial('Console closed while flashing.');
    setFlash('Choose the RPI-RP2 drive…');
    const out = await flashUf2(bytes, {
      log: flog,
      onProgress: ({ done, total }) => { bar.value = 100 * done / total; setFlash('Writing…'); },
    });
    bar.value = 100;
    setFlash(out.rebooted ? 'Written. The board rebooted into the new firmware.' : 'Written. If the drive is still there, unplug and replug the board.', 'ok');
    logLine('flash done');
    busy = false;
    port = null; setConn('Looking for the running board…');
    const p = await findRunningPort();
    if (p) { port = p; setConn(`Board is running (${idOf(p)}).`, 'ok'); await openConsole(); }
    else setConn('The board has not shown up as a serial port. Press Connect running board.', 'bad');
  } catch (e) {
    setFlash('Flash failed: ' + e.message, 'bad'); flog('ERROR ' + e.message);
  } finally { busy = false; ui(); }
};

async function openConsole() {
  if (!port || con.isOpen) return;
  try {
    if (port.getInfo().usbProductId === PID_BOOTSEL) throw new Error('the board is in BOOTSEL (no serial): flash it first');
    await con.open(port, CONSOLE_BAUD);
    setSerial('Console open.', 'ok'); logLine('serial: opened');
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
  if (ev.target === port && !busy) { port = null; setConn('Board unplugged or rebooted. Connect again.'); ui(); }
});
ui();
