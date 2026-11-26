// EMWaver (STM32F042) starter: connect over Web MIDI (emw.js), show the board, one live control (the CC1101's
// signal level), a log, and the firmware update over WebUSB ROM DFU (dfu.js). emw.js, dfu.js, timings.js and log.js
// are tested copies: use them as they are and build the app's own controls here.
import { Emw, EmwError, PRESET, BOARDS, versionCmp } from './emw.js';
import { logLine, restore, ts } from './log.js';
import { flash as dfuFlash, requestDfuDevice, grantedDfuDevices, checkImage } from './dfu.js';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const inFrame = window.parent !== window;
const native = !!window.emwNative;              // the EMWaver iPhone app: Web MIDI over Core MIDI, no WebUSB
const hasMidi = Emw.supported();
const canUpdate = 'usb' in navigator && !native; // ROM DFU needs WebUSB: Chrome/Edge on a computer, Android Chrome
const FW = 'fw/emwaver/';
const errText = (e) => (e instanceof EmwError ? e.message : (e && e.message) || String(e));
const setStatus = (id, msg, cls = '') => { const e = $(id); e.textContent = msg; e.className = 'status ' + cls; };

// ---------------------------------------------------------------- log (on the page + the Lab's stream)
const logEl = $('log');
function log(line) {
  logLine(line);
  logEl.textContent += `[${ts()}] ${line}\n`;
  if (logEl.textContent.length > 40000) logEl.textContent = logEl.textContent.slice(-30000);
  logEl.scrollTop = logEl.scrollHeight;
}
restore(logEl, 120);

const emw = new Emw();
emw.addEventListener('log', (e) => log(e.detail));
emw.addEventListener('text', (e) => log('board: ' + e.detail));
emw.addEventListener('change', () => { onState(); ui(); });

let busy = '';   // '' | 'live' | 'update'

// ---------------------------------------------------------------- the Lab shell
let needPosted = '';
function needDevice(kind, why) {   // the Lab shows its Connect prompt (once per reason)
  if (!inFrame || needPosted === kind + why) return;
  needPosted = kind + why;
  try { parent.postMessage({ type: 'emw-need-device', kind, why }, location.origin); } catch {}
}
function banner(text, allow = false) {
  $('banner').hidden = !text; $('banner-text').textContent = text || ''; $('btn-allow').hidden = !allow;
}

// ---------------------------------------------------------------- connection (Web MIDI)
async function startMidi() {
  try { await emw.start(); banner(''); }
  catch (e) {
    const denied = e && (e.name === 'SecurityError' || e.name === 'NotAllowedError');
    banner(denied ? 'MIDI access is blocked for this page. Allow MIDI (with SysEx) in the site settings, then reload.'
      : 'Could not open MIDI: ' + errText(e), !denied);
    needDevice('midi', 'Allow MIDI to reach your EMWaver');
    log('requestMIDIAccess failed: ' + errText(e));
  }
}

async function boot() {
  if (!hasMidi && !canUpdate) {
    banner('This browser has neither Web MIDI nor WebUSB, so it cannot reach an EMWaver board. Open this app in Chrome or Edge on a computer, or Chrome on Android, and plug the board in there.');
    ui(); return;
  }
  if (!hasMidi) {
    banner('This browser has no Web MIDI, which the board\'s controls need. Use Chrome or Edge on a computer, or Chrome on Android. Firmware update below still works here.');
    ui(); return;
  }
  let perm = 'granted';
  if (!native) {
    try { perm = (await navigator.permissions.query({ name: 'midi', sysex: true })).state; } catch { perm = 'granted'; }
  }
  if (perm === 'granted') await startMidi();
  else if (perm === 'denied') banner('MIDI access is blocked for this page. Allow MIDI (with SysEx) in the site settings, then reload.');
  else { banner('Plug in your EMWaver and connect it. Chrome asks once for MIDI access.', true); needDevice('midi', 'Connect your EMWaver'); }
  ui();
}
$('btn-allow').onclick = startMidi;
$('btn-reconnect').onclick = () => { if (!emw.access) startMidi(); else emw.retry(); };

// The Lab granted a device in the top page: MIDI -> (re)connect; USB -> a board waiting in update mode.
addEventListener('message', (ev) => {
  if (ev.origin !== location.origin || !ev.data || ev.data.type !== 'emw-granted') return;
  needPosted = '';
  if (ev.data.kind === 'usb') { log('the Lab granted a USB device'); checkDfu(true); return; }
  if (ev.data.kind && ev.data.kind !== 'midi') return;
  log('the Lab granted MIDI');
  if (!emw.access) startMidi(); else emw.retry();
});

let noBoardTimer = 0;
function onState() {
  const s = emw.state, c = $('chip');
  c.className = 'chip ' + (s === 'ready' ? 'ok' : s === 'connecting' ? 'wait' : s === 'silent' ? 'bad' : '');
  c.querySelector('span').textContent = s === 'ready' ? 'Connected · fw ' + emw.info.versionText
    : s === 'connecting' ? 'Connecting…' : s === 'silent' ? 'Not answering' : 'No board';
  $('b-status').textContent = s === 'ready' ? 'Connected' : s === 'connecting' ? 'Connecting…'
    : s === 'silent' ? 'Port found, firmware not answering' : 'No board';
  $('b-board').textContent = emw.info ? `${BOARDS[emw.info.board] || emw.info.board} (${emw.info.board})` : '—';
  $('b-fw').textContent = emw.info?.versionText || '—';
  $('b-name').textContent = emw.info?.name || '—';
  if (!emw.info) $('b-uid').textContent = '—';
  clearTimeout(noBoardTimer);
  if (s === 'ready') {
    needPosted = ''; banner('');
    emw.uid().then((u) => { $('b-uid').textContent = u; }).catch(() => {});
  }
  if ((s === 'none' || s === 'silent') && !dfuWaiting && busy !== 'update') {
    live = false;
    noBoardTimer = setTimeout(() => needDevice('midi', s === 'silent'
      ? 'Your EMWaver does not answer: unplug it and plug it in again' : 'Plug in your EMWaver'), 1500);
  }
  fwHint();
}

// ---------------------------------------------------------------- live: CC1101 signal level (receive only)
let live = false, liveDone = Promise.resolve();
async function liveLoop() {
  busy = 'live'; ui();
  try {
    await emw.preset(PRESET.OOK_RX);   // 433.92 MHz ASK/OOK, radio in RX (the firmware strobes SRX)
    log('live: listening at 433.92 MHz');
    while (live && emw.ready) {
      const d = await emw.rssi();
      $('rssi-now').textContent = d.toFixed(0);
      $('rssi-bar').style.width = Math.max(0, Math.min(100, ((d + 110) / 80) * 100)) + '%';   // -110 .. -30 dBm
      await sleep(150);
    }
  } catch (e) { log('live: ' + errText(e)); $('live-note').textContent = 'Stopped: ' + errText(e); }
  live = false;
  if (emw.ready) try { await emw.preset(PRESET.IDLE); } catch {}
  busy = ''; ui();
}
$('btn-live').onclick = () => {
  if (live) { live = false; return; }
  if (busy) return;
  live = true; liveDone = liveLoop();
};

// ---------------------------------------------------------------- firmware: WebUSB ROM DFU (0483:df11)
// EMW_OP_ENTER_DFU erases the first flash pages and resets into the ROM bootloader: the board stays in update mode
// until it is flashed. So it is sent only here, after the image is fetched and checked, and only where WebUSB exists.
let bundled = null, dfuWaiting = false, pending = null;

async function loadImage() {
  const m = await (await fetch(FW + 'manifest.json', { cache: 'no-store' })).json();
  const r = await fetch(FW + m.file, { cache: 'no-store' });
  if (!r.ok) throw new Error(`${FW}${m.file}: HTTP ${r.status}`);
  const fw = new Uint8Array(await r.arrayBuffer());
  if (fw.length !== m.size) throw new Error(`${m.file} is ${fw.length} bytes, the manifest says ${m.size}`);
  if (crypto.subtle && m.sha256) {
    const h = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', fw)), (b) => b.toString(16).padStart(2, '0')).join('');
    if (h !== m.sha256) throw new Error('The firmware file does not match its checksum.');
  }
  const bad = checkImage(fw); if (bad) throw new Error(bad);
  return { fw, m };
}

const differs = () => !!(emw.info && bundled && versionCmp(emw.info.version, bundled.version.split('.').map(Number)) !== 0);
function fwHint() {
  if (!canUpdate) return;
  $('u-running').textContent = emw.info?.versionText || (dfuWaiting ? 'in update mode (no firmware)' : '—');
  $('u-bundled').textContent = bundled ? bundled.version : '—';
  const h = $('u-hint');
  if (dfuWaiting) { h.hidden = false; h.className = 'hint warn'; h.textContent = 'A board is waiting in update mode. Write the firmware to bring it back.'; }
  else if (!emw.info || !bundled) h.hidden = true;
  else {
    const cmp = versionCmp(emw.info.version, bundled.version.split('.').map(Number));
    h.hidden = false; h.className = 'hint' + (cmp ? ' warn' : '');
    h.textContent = cmp === 0 ? `Up to date: the board runs ${bundled.version}, the firmware in this app.`
      : `The board runs ${emw.info.versionText}; this app carries ${bundled.version}${cmp > 0 ? ' (older)' : ''}. Update to use this app.`;
  }
  ui();
}
fetch(FW + 'manifest.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null))
  .then((m) => { bundled = m; fwHint(); }).catch(() => {});

async function writeTo(device) {
  const prog = $('u-prog'); prog.hidden = false; prog.value = 0;
  busy = 'update'; ui();
  try {
    if (!pending) pending = await loadImage();
    const { fw, m } = pending;
    const res = await dfuFlash(device, fw, ({ phase, done, total }) => {
      prog.value = phase === 'erase' ? 0.15 * done / total : phase === 'write' ? 0.15 + 0.6 * done / total : 0.75 + 0.25 * done / total;
      setStatus('u-status', phase === 'erase' ? 'Erasing…' : phase === 'write' ? 'Writing…' : 'Checking…', 'warn');
    }, (l) => log('dfu: ' + l));
    prog.value = 1; dfuWaiting = false; pending = null;
    setStatus('u-status', `Done: firmware ${m.version} written${res.verified ? ' and checked' : ' (not verified: no read-back)'}. The board restarts and reconnects by itself.`, 'ok');
    log('update done: ' + m.version);
  } catch (e) {
    setStatus('u-status', 'Update failed: ' + errText(e) + ' Leave it plugged in and press the button again.', 'bad');
    log('update failed: ' + errText(e));
  }
  busy = ''; $('btn-pick').hidden = true; fwHint();
}

// A granted df11 device, waiting up to `ms` for it to show up after the board reset.
async function waitDfu(ms) {
  const end = Date.now() + ms;
  for (;;) {
    const d = (await grantedDfuDevices())[0];
    if (d || Date.now() > end) return d || null;
    await sleep(250);
  }
}

async function pickAndWrite() {
  let dev = await waitDfu(0);
  if (!dev) {
    try { dev = await requestDfuDevice(); }
    catch (e) {
      // NotFoundError: the picker was closed. Otherwise the click's permission to open it ran out while the board reset.
      setStatus('u-status', e.name === 'NotFoundError' ? 'No bootloader picked. Press Select STM32 BOOTLOADER when it shows in the list.'
        : 'The board is in update mode. Tap Select STM32 BOOTLOADER.', 'warn');
      $('btn-pick').hidden = false; dfuWaiting = true; fwHint();
      needDevice('usb', 'Your EMWaver is in update mode: allow the STM32 BOOTLOADER');
      return;
    }
  }
  await writeTo(dev);
}

$('btn-update').onclick = async () => {
  if (busy) return;
  try { pending = await loadImage(); } catch (e) { setStatus('u-status', errText(e), 'bad'); return; }
  if (dfuWaiting || !emw.ready) { await pickAndWrite(); return; }
  if (!confirm(`The board restarts into update mode and its firmware ${emw.info.versionText} is replaced with ${pending.m.version}. Keep it plugged in until this page says done.\n\nContinue?`)) return;
  if (live) { live = false; await liveDone; }
  busy = 'update'; ui();
  setStatus('u-status', 'Restarting the board into update mode…', 'warn');
  log('enter DFU (the board erases its first pages and restarts as 0483:df11)');
  try { await emw.enterDfu(); } catch (e) { log('enter DFU: ' + errText(e) + ' (it may have restarted anyway)'); }
  dfuWaiting = true;
  const dev = await waitDfu(4000);   // an already granted bootloader reappears by itself
  busy = '';
  if (dev) await writeTo(dev); else await pickAndWrite();
};
$('btn-pick').onclick = () => pickAndWrite();
$('btn-find').onclick = () => { if (!busy) pickAndWrite(); };

async function checkDfu(write) {
  if (!canUpdate || busy) return;
  const d = await waitDfu(0);
  if (d && !dfuWaiting) { dfuWaiting = true; log('a board in update mode (0483:df11) is plugged in'); }
  if (!d && dfuWaiting && emw.ready) dfuWaiting = false;
  fwHint();
  if (d && write) await writeTo(d);
}
if (canUpdate) {
  $('fw-card').hidden = false;
  navigator.usb.addEventListener('connect', () => setTimeout(() => checkDfu(false), 300));
  navigator.usb.addEventListener('disconnect', () => setTimeout(() => checkDfu(false), 300));
  checkDfu(false);
}

// ---------------------------------------------------------------- buttons follow the state
function ui() {
  const r = emw.ready, radio = r && emw.hasRadio();
  const lb = $('btn-live');
  lb.textContent = live ? 'Stop' : 'Start';
  lb.classList.toggle('stop', live);
  lb.disabled = !radio || (!!busy && busy !== 'live');
  if (r && !radio) $('live-note').textContent = `This board (${emw.info.board}) has no Sub-GHz radio, so there is no signal level to show.`;
  else if (radio && !live) $('live-note').textContent = 'Shows how strong the 433.92 MHz signal around the board is. Nothing is transmitted.';
  if (canUpdate) {
    const show = dfuWaiting || differs();
    $('btn-update').hidden = !show;
    $('btn-update').textContent = dfuWaiting ? 'Write firmware' : bundled ? `Update to ${bundled.version}` : 'Update firmware';
    $('btn-update').disabled = !!busy || !bundled;
    $('btn-find').hidden = r || dfuWaiting || !!busy;
  }
  $('btn-reconnect').disabled = !emw.access || !!busy;
}

window.__emw = emw;   // for the console and the UI test
onState();
boot();
