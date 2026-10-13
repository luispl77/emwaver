import * as dfu from './dfu.js';
import { stream, ts } from './log.js';
import { Demux, link } from './link.js';

const $ = (id) => document.getElementById(id);
const FW_URL = 'fw/blackpill.bin';
const SERIAL_FILTER = { usbVendorId: 0x0483, usbProductId: 0x5740 };

// ---------- support ----------
const hasUsb = dfu.webusbAvailable(), hasSerial = 'serial' in navigator;
$('support').textContent = hasUsb && hasSerial ? '' :
  `This browser lacks ${[!hasUsb && 'WebUSB', !hasSerial && 'Web Serial'].filter(Boolean).join(' and ')}. Use Chrome or Edge.`;
if (!hasUsb) $('btn-dfu-select').disabled = true;
if (!hasSerial) $('btn-serial-open').disabled = true;

// ---------- DFU ----------
let dfuDev = null, flashing = false;
function setDfuStatus(msg, cls = '') { const e = $('dfu-status'); e.textContent = msg; e.className = 'status ' + cls; }
function flog(msg) { const l = $('flash-log'); l.textContent += msg + '\n'; l.scrollTop = l.scrollHeight; stream(`[${ts()}] dfu: ${msg}\n`); }

function pickDfu(dev) {
  dfuDev = dev;
  $('btn-flash').disabled = !dev || flashing;
  if (dev) setDfuStatus(`DFU device ready (${dev.productName || 'STM32 BOOTLOADER'}). Press Flash firmware.`, 'ok');
  else setDfuStatus('No DFU device selected.');
}

async function refreshDfu() {
  if (!hasUsb) return;
  const list = await dfu.grantedDfuDevices();
  if (list.length) pickDfu(list[0]); else if (!flashing) pickDfu(null);
}

$('btn-dfu-select').onclick = async () => {
  try { pickDfu(await dfu.requestDfuDevice()); }
  catch (e) { if (e.name !== 'NotFoundError') setDfuStatus('Select failed: ' + e.message, 'bad'); }
};

$('btn-flash').onclick = async () => {
  if (!dfuDev || flashing) return;
  flashing = true; $('btn-flash').disabled = true; $('btn-dfu-select').disabled = true;
  const bar = $('bar'); bar.hidden = false; bar.value = 0; $('flash-log').textContent = '';
  try {
    setDfuStatus('Downloading firmware…');
    const res = await fetch(FW_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error(`could not fetch ${FW_URL} (${res.status})`);
    const fw = new Uint8Array(await res.arrayBuffer());
    flog(`firmware ${fw.length} bytes`);
    const weights = { erase: [0, 20], write: [20, 80], verify: [80, 100] };
    const out = await dfu.flash(dfuDev, fw, (p) => {
      const [a, b] = weights[p.phase]; setDfuStatus({ erase: 'Erasing…', write: 'Writing…', verify: 'Verifying…' }[p.phase]);
      bar.value = a + (b - a) * (p.done / p.total);
    }, flog);
    bar.value = 100;
    setDfuStatus(`Flashed${out.verified ? ' and verified' : ' (not verified)'}. The board is restarting — open the serial port.`, 'ok');
    flog('done; board resets into the new firmware');
    dfuDev = null;
    autoOpenSerial(8000);
  } catch (e) {
    setDfuStatus('Flash failed: ' + e.message, 'bad'); flog('ERROR ' + e.message);
  } finally {
    flashing = false; $('btn-dfu-select').disabled = !hasUsb; $('btn-flash').disabled = !dfuDev;
    setTimeout(refreshDfu, 1500);
  }
};

if (hasUsb) {
  navigator.usb.addEventListener('connect', (ev) => { if (ev.device.vendorId === dfu.DFU_VID && ev.device.productId === dfu.DFU_PID && !flashing) pickDfu(ev.device); });
  navigator.usb.addEventListener('disconnect', (ev) => { if (ev.device === dfuDev && !flashing) pickDfu(null); });
  refreshDfu();
}

// ---------- Serial ----------
let port = null, reader = null, writer = null, closing = false, opening = false;
const term = $('term');
function setSerialStatus(msg, cls = '') { const e = $('serial-status'); e.textContent = msg; e.className = 'status ' + cls; }
function setSerialUi(open) {
  $('btn-serial-open').disabled = open || !hasSerial; $('btn-serial-close').disabled = !open;
  $('btn-reboot-dfu').disabled = !open; $('send-input').disabled = !open; $('btn-send').disabled = !open;
}
function termAdd(text) {
  term.textContent += text;
  if (term.textContent.length > 60000) term.textContent = term.textContent.slice(-40000);
  term.scrollTop = term.scrollHeight;
}

async function openPort(p) {
  if (port || opening) return;
  opening = true;
  try {
    await p.open({ baudRate: 115200 });
    port = p; closing = false;
    setSerialUi(true); setSerialStatus('Connected at 115200 (CDC ignores the rate).', 'ok');
    stream(`[${ts()}] serial: opened\n`);
    link.setWriter(async (bytes) => { const w = port.writable.getWriter(); try { await w.write(bytes); } finally { w.releaseLock(); } });
    readLoop();
  } catch (e) {
    setSerialStatus('Open failed: ' + e.message, 'bad'); stream(`[${ts()}] serial: open failed ${e.message}\n`);
  } finally { opening = false; }
}

async function readLoop() {
  const demux = new Demux((t) => { termAdd(t); stream(t); }, (f) => link.frame(f));
  try {
    while (port && port.readable) {
      reader = port.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          demux.feed(value);
        }
      } finally { reader.releaseLock(); reader = null; }
      if (closing) break;
    }
  } catch (e) {
    if (!closing) { setSerialStatus('Port lost: ' + e.message, 'bad'); stream(`[${ts()}] serial: lost ${e.message}\n`); }
  }
  await closePort(true);
}

async function closePort(fromLoop = false) {
  const p = port; if (!p) return;
  closing = true; port = null; link.setWriter(null);
  try { if (reader) await reader.cancel(); } catch {}
  try { await p.close(); } catch {}
  setSerialUi(false);
  if (!$('serial-status').classList.contains('bad')) setSerialStatus('Port closed.');
  stream(`[${ts()}] serial: closed\n`);
}

$('btn-serial-open').onclick = async () => {
  try { await openPort(await navigator.serial.requestPort({ filters: [SERIAL_FILTER] })); }
  catch (e) { if (e.name !== 'NotFoundError') setSerialStatus('Select failed: ' + e.message, 'bad'); }
};
$('btn-serial-close').onclick = () => { setSerialStatus('Port closed.'); closePort(); };

async function sendLine(s) {
  if (!port || !port.writable) return;
  const w = port.writable.getWriter();
  try { await w.write(new TextEncoder().encode(s + '\n')); } finally { w.releaseLock(); }
  termAdd(`> ${s}\n`); stream(`[${ts()}] > ${s}\n`);
}
$('send-form').onsubmit = async (ev) => {
  ev.preventDefault();
  const v = $('send-input').value.trim(); if (!v) return;
  $('send-input').value = '';
  try { await sendLine(v); } catch (e) { setSerialStatus('Send failed: ' + e.message, 'bad'); }
};
$('btn-clear').onclick = () => { term.textContent = ''; };
$('btn-reboot-dfu').onclick = async () => {
  try {
    await sendLine('dfu');
    setSerialStatus('Board is rebooting into the DFU bootloader…');
    setTimeout(async () => { await closePort(); setSerialStatus('Board should now be in DFU: it will appear in step 1.'); refreshDfu(); }, 700);
    setTimeout(refreshDfu, 2500);
  } catch (e) { setSerialStatus('Failed: ' + e.message, 'bad'); }
};

// Reuse a port the browser already granted (no click needed); retry while the board re-enumerates.
async function autoOpenSerial(ms = 0) {
  if (!hasSerial || port) return;
  const end = Date.now() + ms;
  do {
    const ports = (await navigator.serial.getPorts()).filter((p) => { const i = p.getInfo(); return i.usbVendorId === 0x0483 && i.usbProductId === 0x5740; });
    if (ports.length) { await openPort(ports[0]); if (port) return; }
    await new Promise((r) => setTimeout(r, 500));
  } while (Date.now() < end && !port);
  if (!port && ms) setSerialStatus('Press “Open serial port” and pick the Black Pill.');
}
if (hasSerial) {
  navigator.serial.addEventListener('connect', () => autoOpenSerial(3000));
  navigator.serial.addEventListener('disconnect', (ev) => { if (ev.target === port) { setSerialStatus('Board unplugged or reset.'); closePort(); } });
  autoOpenSerial();
}
