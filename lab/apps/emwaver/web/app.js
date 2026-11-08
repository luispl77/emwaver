import { Emw, EmwError, PRESET, STROBE, REG, PIN, POWER_DBM, PKT_MAX, BOARDS, hex, versionCmp } from './emw.js';
import * as Timings from './timings.js';
import { logLine, restore, save, saved, ts } from './log.js';
import { flash as dfuFlash, requestDfuDevice, grantedDfuDevices, checkImage } from './dfu.js';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const inFrame = window.parent !== window;
const native = !!window.emwNative;   // the EMWaver iPhone app: Core MIDI behind a requestMIDIAccess polyfill

// ---------------------------------------------------------------- log (Board tab + the Lab's stream)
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

let busy = '';   // listen | capture | replay | send | ir | update | apply
const setStatus = (id, msg, cls = '') => { const e = $(id); e.textContent = msg; e.className = 'status ' + cls; };
const errText = (e) => (e instanceof EmwError ? e.message : (e && e.message) || String(e));

// ---------------------------------------------------------------- tabs
const tabs = [...document.querySelectorAll('.tabs button')];
function showTab(name) {
  for (const b of tabs) b.setAttribute('aria-selected', String(b.dataset.tab === name));
  for (const s of document.querySelectorAll('.tab')) s.hidden = s.id !== 'tab-' + name;
  save('tab', name);
  if (name === 'sampler') requestAnimationFrame(plot);
}
tabs.forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
showTab(saved('tab', 'subghz'));
$('chip').onclick = () => showTab('board');

// ---------------------------------------------------------------- connection
let bundled = null;   // fw/manifest.json
let needPosted = '';
function needDevice(why) {   // ask the Lab shell for its Connect prompt (once per reason)
  if (!inFrame || needPosted === why) return;
  needPosted = why;
  try { parent.postMessage({ type: 'emw-need-device', kind: 'midi', why }, location.origin); } catch {}
}
function banner(text, allow = false) {
  $('banner').hidden = !text; $('banner-text').textContent = text || ''; $('btn-allow').hidden = !allow;
}

async function startMidi() {
  try { await emw.start(); banner(''); }
  catch (e) {
    const denied = e && (e.name === 'SecurityError' || e.name === 'NotAllowedError');
    banner(denied ? 'MIDI access is blocked for this page. Allow MIDI (with SysEx) in the site settings, then reload.'
      : 'Could not open MIDI: ' + errText(e), !denied);
    needDevice('Allow MIDI to reach your EMWaver');
    log('requestMIDIAccess failed: ' + errText(e));
  }
}

async function boot() {
  if (!Emw.supported()) {
    banner('This browser cannot talk to the EMWaver. Use Chrome on Android or desktop, or the EMWaver iPhone app.');
    ui(); return;
  }
  let perm = 'granted';
  if (!native) {
    try { perm = (await navigator.permissions.query({ name: 'midi', sysex: true })).state; } catch { perm = 'granted'; }
  }
  if (perm === 'granted') await startMidi();
  else if (perm === 'denied') banner('MIDI access is blocked for this page. Allow MIDI (with SysEx) in the site settings, then reload.');
  else { banner('Plug in your EMWaver and connect it. Chrome asks once for MIDI access.', true); needDevice('Connect your EMWaver'); }
  ui();
}
$('btn-allow').onclick = startMidi;
// The Lab shell granted MIDI in the top page: (re)connect without a prompt.
addEventListener('message', (ev) => {
  if (ev.origin !== location.origin || !ev.data || ev.data.type !== 'emw-granted') return;
  if (ev.data.kind && ev.data.kind !== 'midi') return;
  log('the Lab granted MIDI');
  needPosted = '';
  if (!emw.access) startMidi(); else emw.retry();
});
$('btn-reconnect').onclick = () => { if (!emw.access) startMidi(); else emw.retry(); };

let noBoardTimer = 0;
function onState() {
  const s = emw.state, c = $('chip');
  c.className = 'chip ' + (s === 'ready' ? 'ok' : s === 'connecting' ? 'wait' : s === 'silent' ? 'bad' : '');
  const fw = emw.info ? 'Connected · fw ' + emw.info.versionText : '';
  c.querySelector('span').textContent = s === 'ready' ? fw : s === 'connecting' ? 'Connecting…' : s === 'silent' ? 'Not answering' : 'No board';
  $('b-status').textContent = s === 'ready' ? 'Connected' : s === 'connecting' ? 'Connecting…' : s === 'silent' ? 'Port found, firmware not answering' : 'No board';
  $('b-board').textContent = emw.info ? (BOARDS[emw.info.board] || emw.info.board) + ` (${emw.info.board})` : '—';
  $('b-name').textContent = emw.info?.name || '—';
  $('b-fw').textContent = emw.info?.versionText || '—';
  versionHint();
  clearTimeout(noBoardTimer);
  if (s === 'ready') { needPosted = ''; banner(''); syncRadioFromBoard(); }
  if (s === 'none' || s === 'silent') {
    if (listening) listening = false;
    noBoardTimer = setTimeout(() => needDevice(s === 'silent' ? 'Your EMWaver does not answer: unplug it and plug it in again' : 'Plug in your EMWaver'), 1500);
  }
}

function versionHint() {
  const h = $('b-hint');
  $('b-bundled').textContent = bundled ? bundled.version : '—';
  if (!emw.info || !bundled) { h.hidden = true; return; }
  const cmp = versionCmp(emw.info.version, bundled.version.split('.').map(Number));
  h.hidden = false;
  h.className = 'hint' + (cmp < 0 ? ' warn' : '');
  h.textContent = cmp < 0 ? `Firmware ${emw.info.versionText} is older than ${bundled.version} bundled here. Update it below.`
    : cmp === 0 ? `Same version number as the bundled firmware (${bundled.version}).`
      : `Firmware ${emw.info.versionText} is newer than the bundled ${bundled.version}.`;
}
fetch('fw/manifest.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((m) => { bundled = m; versionHint(); }).catch(() => {});

// ---------------------------------------------------------------- Sub-GHz: radio config
const BW = [58035, 67708, 81250, 101562, 116071, 135417, 162500, 203125, 232143, 270833, 325000, 406250, 464286, 541667, 650000, 812500];
$('r-bw').innerHTML = BW.map((hz) => `<option value="${hz}">${Math.round(hz / 1000)} kHz</option>`).join('');
$('r-pwr').innerHTML = POWER_DBM.map((d, i) => `<option value="${i}">${d > 0 ? '+' : ''}${d} dBm</option>`).join('');
const FIELDS = ['r-freq', 'r-mod', 'r-rate', 'r-bw', 'r-dev', 'r-pwr', 'r-len', 'r-sync', 'tx-data', 'tx-rep', 's-freq', 's-max', 's-rep', 'ir-data', 'ir-khz'];
const defaults = { 'r-bw': '203125', 'r-pwr': '7' };
const keep = saved('fields', {});
for (const id of FIELDS) { if (keep[id] != null) $(id).value = keep[id]; else if (defaults[id]) $(id).value = defaults[id]; }
for (const id of FIELDS) $(id).addEventListener('change', () => { const o = {}; for (const f of FIELDS) o[f] = $(f).value; save('fields', o); });
const pills = () => { for (const b of $('r-freq-pills').children) b.classList.toggle('on', Math.abs(+b.dataset.f - +$('r-freq').value) < 0.0005); };
$('r-freq-pills').onclick = (e) => { const f = e.target.dataset?.f; if (!f) return; $('r-freq').value = f; $('r-freq').dispatchEvent(new Event('change')); pills(); };
$('r-freq').addEventListener('input', pills); pills();

// CC1101 bands: 300-348, 387-464, 779-928 MHz.
const inBand = (mhz) => (mhz >= 300 && mhz <= 348) || (mhz >= 387 && mhz <= 464) || (mhz >= 779 && mhz <= 928);
function readNum(id, { min, max, what }) {
  const el = $(id), v = Number(String(el.value).replace(',', '.'));
  const ok = Number.isFinite(v) && v >= min && v <= max;
  el.classList.toggle('err', !ok);
  if (!ok) throw new EmwError(`${what} must be between ${min} and ${max}.`, 'input');
  return v;
}
function parseHex(text, max) {
  const t = text.replace(/0x/gi, '').replace(/[\s,:-]/g, '');
  if (!/^([0-9a-f]{2})*$/i.test(t)) throw new EmwError('Hex bytes only, like A5 5A 01.', 'input');
  const b = (t.match(/../g) || []).map((x) => parseInt(x, 16));
  if (b.length > max) throw new EmwError(`At most ${max} bytes.`, 'input');
  return b;
}
function radioConfig() {
  const mhz = readNum('r-freq', { min: 300, max: 928, what: 'Frequency' });
  if (!inBand(mhz)) { $('r-freq').classList.add('err'); throw new EmwError('The CC1101 tunes 300–348, 387–464 and 779–928 MHz.', 'input'); }
  const sync = parseHex($('r-sync').value, 2);
  if (sync.length === 1) throw new EmwError('The sync word is 2 bytes.', 'input');
  return {
    hz: Math.round(mhz * 1e6), mod: +$('r-mod').value,
    bps: Math.round(readNum('r-rate', { min: 600, max: 500000, what: 'Data rate' })),
    bw: +$('r-bw').value, dev: Math.round(readNum('r-dev', { min: 1.5, max: 381, what: 'Deviation' }) * 1000),
    pwr: +$('r-pwr').value, len: Math.round(readNum('r-len', { min: 1, max: PKT_MAX, what: 'Packet length' })), sync,
  };
}
// The presets reset the radio (SRES + 433.92 MHz, 100 kbps, ASK), so the person's settings always go on after one;
// modulation before power, because the PA table slot depends on it (CC1101Service.setModulationAndPower).
async function applyRadio(mode) {
  const c = radioConfig();
  await emw.preset(mode === 'rx' ? PRESET.PKT_RX : PRESET.PKT_TX);
  await emw.setFrequency(c.hz);
  await emw.setModulation(c.mod);
  await emw.setDataRate(c.bps);
  await emw.setBandwidth(c.bw);
  await emw.setDeviation(c.dev);
  await emw.setPowerIndex(c.pwr);
  await emw.ccWrite(REG.PKTLEN, c.len);
  if (c.sync.length === 2) { await emw.ccWrite(REG.SYNC1, c.sync[0]); await emw.ccWrite(REG.SYNC0, c.sync[1]); }
  if (mode === 'rx') { await emw.ccStrobe(STROBE.SIDLE); await emw.ccStrobe(STROBE.SFRX); await emw.ccStrobe(STROBE.SRX); }
  await showRadioState();
  return c;
}
const MODS = { 0: '2-FSK', 1: 'GFSK', 3: 'ASK/OOK', 4: '4-FSK', 7: 'MSK' };
const MARC = { 1: 'idle', 13: 'receiving', 14: 'receiving', 15: 'receiving', 19: 'transmitting', 20: 'transmitting', 17: 'RX overflow', 22: 'TX underflow' };
async function showRadioState() {
  try {
    const s = await emw.radioState();
    $('r-state').innerHTML = `On the board: <b>${(s.frequencyHz / 1e6).toFixed(3)} MHz</b> · ${MODS[s.modulation] || 'mod ' + s.modulation} · ${s.dataRateBps} bps · ${s.bandwidthKHz} kHz · ${s.powerDbm > 0 ? '+' : ''}${s.powerDbm} dBm · ${MARC[s.marcState] || 'state ' + s.marcState}`;
  } catch (e) { $('r-state').textContent = 'Could not read the radio: ' + errText(e); }
}
async function syncRadioFromBoard() {
  if (!emw.hasRadio()) { $('r-state').textContent = emw.info ? `This board (${emw.info.board}) has no Sub-GHz radio.` : 'Not read yet.'; return; }
  await showRadioState();
}

// ---------------------------------------------------------------- Sub-GHz: listen
let listening = false, loopDone = Promise.resolve();
const rssiPts = [];
let packets = saved('packets', []);
function drawRssi() {
  const c = $('rssi-plot'), k = devicePixelRatio || 1;
  const W = (c.width = Math.round(c.clientWidth * k) || 600), H = (c.height = Math.round(c.clientHeight * k) || 120), g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  const lo = -120, hi = -20, y = (d) => H - 6 - ((Math.max(lo, Math.min(hi, d)) - lo) / (hi - lo)) * (H - 12);
  g.strokeStyle = '#1d2430'; g.lineWidth = 1;
  for (let d = -110; d <= -30; d += 20) { g.beginPath(); g.moveTo(0, y(d)); g.lineTo(W, y(d)); g.stroke(); }
  g.fillStyle = '#5d6878'; g.font = `${11 * k}px system-ui`; g.fillText('-30 dBm', 4 * k, y(-30) - 4 * k); g.fillText('-110', 4 * k, y(-110) - 4 * k);
  if (!rssiPts.length) return;
  g.strokeStyle = '#5ad19a'; g.lineWidth = 1.5 * k; g.beginPath();
  const n = 200;
  rssiPts.forEach((d, i) => { const x = W - (rssiPts.length - 1 - i) * (W / n); i ? g.lineTo(x, y(d)) : g.moveTo(x, y(d)); });
  g.stroke();
}
function renderPackets() {
  const ol = $('pkt-log');
  ol.innerHTML = '';
  for (const p of packets.slice(-200).reverse()) {
    const li = document.createElement('li');
    li.innerHTML = '<div class="m"><span></span><span></span></div><div class="h"></div>';
    li.children[0].children[0].textContent = `${p.t} · ${p.data.length} bytes`;
    li.children[0].children[1].textContent = `${p.rssi} dBm · LQI ${p.lqi}${p.crcOk ? '' : ' · CRC?'}`;
    li.children[1].textContent = hex(p.data).toUpperCase();
    ol.append(li);
  }
  $('pkt-count').textContent = packets.length ? `${packets.length} packet${packets.length > 1 ? 's' : ''}` : 'No packets yet.';
}
renderPackets(); drawRssi();

async function listenLoop() {
  let errors = 0;
  while (listening && emw.ready) {
    try {
      const d = await emw.rssi();
      rssiPts.push(d); if (rssiPts.length > 200) rssiPts.shift();
      $('rssi-now').textContent = d.toFixed(0); drawRssi();
      const p = await emw.packetReceive();
      if (p) {
        packets.push({ t: new Date().toLocaleTimeString(), data: Array.from(p.data), rssi: p.rssi, lqi: p.lqi, crcOk: p.crcOk });
        if (packets.length > 500) packets = packets.slice(-500);
        save('packets', packets.slice(-100)); renderPackets();
        log(`rx ${hex(p.data)} rssi ${p.rssi} lqi ${p.lqi}`);
      }
      errors = 0;
    } catch (e) {
      if (++errors > 3) { setStatus('sg-status', 'Listening stopped: ' + errText(e), 'bad'); listening = false; break; }
    }
    await sleep(60);
  }
}
async function startListening() {
  busy = 'apply'; ui();
  try {
    const c = await applyRadio('rx');
    listening = true; busy = 'listen';
    setStatus('sg-status', `Listening on ${(c.hz / 1e6).toFixed(3)} MHz for ${c.len}-byte packets.`, 'ok');
    log(`listen ${(c.hz / 1e6).toFixed(3)} MHz, ${c.bps} bps, len ${c.len}`);
    loopDone = listenLoop().finally(() => { if (busy === 'listen') busy = ''; listening = false; ui(); });
  } catch (e) { busy = ''; setStatus('sg-status', errText(e), 'bad'); }
  ui();
}
async function stopListening() {
  listening = false; await loopDone;
  try { await emw.preset(PRESET.IDLE); } catch {}
  setStatus('sg-status', 'Stopped.');
}
$('btn-listen').onclick = () => (listening ? stopListening() : startListening());
$('btn-pkt-clear').onclick = () => { packets = []; save('packets', []); renderPackets(); };
$('btn-pkt-copy').onclick = () => navigator.clipboard?.writeText(packets.map((p) => `${p.t}\t${hex(p.data)}\t${p.rssi} dBm\tLQI ${p.lqi}`).join('\n'))
  .then(() => setStatus('sg-status', 'Packets copied.', 'ok'), () => {});

// ---------------------------------------------------------------- Sub-GHz: send
$('btn-send').onclick = async () => {
  let data;
  try { data = parseHex($('tx-data').value, PKT_MAX); if (!data.length) throw new EmwError('Type the bytes to send.', 'input'); $('tx-data').classList.remove('err'); }
  catch (e) { $('tx-data').classList.add('err'); setStatus('sg-status', errText(e), 'bad'); return; }
  const wasListening = listening;
  if (wasListening) { listening = false; await loopDone; }
  busy = 'send'; ui();
  try {
    const c = await applyRadio('tx');
    if (data.length !== c.len) log(`note: sending ${data.length} bytes; a receiver set for ${c.len}-byte packets will not match`);
    const n = +$('tx-rep').value;
    for (let i = 0; i < n; i++) { await emw.packetSend(data); if (n > 1) await sleep(30); }
    setStatus('sg-status', `Sent ${hex(data).toUpperCase()}${n > 1 ? ` ×${n}` : ''} on ${(c.hz / 1e6).toFixed(3)} MHz.`, 'ok');
    log(`tx ${hex(data)} x${n} @ ${(c.hz / 1e6).toFixed(3)} MHz`);
  } catch (e) { setStatus('sg-status', 'Send failed: ' + errText(e), 'bad'); }
  busy = ''; ui();
  if (wasListening) startListening();
};

// ---------------------------------------------------------------- Sampler
const TICK = 5;
let capture = null;          // Uint8Array, 1 bit per 5 us
let pulses = [];
let v0 = 0, v1 = 0;          // visible window, us
let replayAbort = null;
function setCapture(bytes, why) {
  capture = bytes && bytes.length ? bytes : null;
  pulses = capture ? Timings.fromBytes(capture, TICK) : [];
  v0 = 0; v1 = total();
  plot(); summary();
  if (capture && capture.length <= 400000) save('capture', { b64: b64(capture), why, at: Date.now() });
  ui();
}
const total = () => pulses.reduce((a, p) => a + Math.abs(p), 0);
function b64(u) { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); }
function unb64(s) { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
// Trim the silence around the signal, keeping a margin; a replay then starts with the signal, not seconds of nothing.
function trim(bytes, marginBytes = 200) {
  let a = 0, b = bytes.length;
  while (a < b && !bytes[a]) a++;
  while (b > a && !bytes[b - 1]) b--;
  if (a >= b) return new Uint8Array(0);
  return bytes.slice(Math.max(0, a - marginBytes), Math.min(bytes.length, b + marginBytes));
}
function summary() {
  if (!pulses.length) { $('s-info').textContent = 'No capture yet.'; return; }
  const hi = pulses.filter((p) => p > 0).sort((a, b) => a - b), lo = pulses.filter((p) => p < 0).map((p) => -p).sort((a, b) => a - b);
  const med = (a) => (a.length ? a[a.length >> 1] : 0);
  let bursts = 0; for (const p of pulses) if (p < -4000) bursts++;
  $('s-info').textContent = `${pulses.length} pulses over ${(total() / 1000).toFixed(1)} ms (${capture.length.toLocaleString()} bytes). `
    + `Typical on ${med(hi)} µs, off ${med(lo)} µs, ${Math.max(1, bursts)} burst${bursts > 1 ? 's' : ''}.`;
}
function clampView() {
  const T = total(); let w = Math.max(200, Math.min(T, v1 - v0));
  if (v0 < 0) v0 = 0; if (v0 + w > T) v0 = Math.max(0, T - w); v1 = v0 + w;
}
function plot() {
  const c = $('s-plot');
  const W = (c.width = Math.round(c.clientWidth * (devicePixelRatio || 1)) || 1000), H = (c.height = Math.round(c.clientHeight * (devicePixelRatio || 1)) || 200);
  const g = c.getContext('2d'), k = devicePixelRatio || 1;
  g.clearRect(0, 0, W, H);
  if (!pulses.length) {
    g.fillStyle = '#5d6878'; g.font = `${14 * k}px system-ui`; g.textAlign = 'center';
    g.fillText(emw.sampling ? 'Recording…' : 'Nothing captured yet', W / 2, H / 2); g.textAlign = 'left'; return;
  }
  if (v1 <= v0) { v0 = 0; v1 = total(); }
  const top = 16 * k, bot = H - 26 * k, span = v1 - v0, X = (t) => ((t - v0) / span) * W;
  g.strokeStyle = '#ffd479'; g.lineWidth = 1.5 * k; g.beginPath();
  let t = 0, started = false;
  const labels = [];
  for (const p of pulses) {
    const w = Math.abs(p), t1 = t + w;
    if (t1 >= v0 && t <= v1) {
      const yy = p > 0 ? top : bot, x0 = X(t), x1 = X(t1);
      if (!started) { g.moveTo(Math.max(0, x0), yy); started = true; } else g.lineTo(x0, yy);
      g.lineTo(Math.min(W, x1), yy);
      if (x1 - x0 > 46 * k) labels.push([(x0 + x1) / 2, yy, w, p > 0]);
    }
    if (t > v1) break;
    t = t1;
  }
  g.stroke();
  g.fillStyle = '#8c97a8'; g.font = `${11 * k}px system-ui`; g.textAlign = 'center';
  for (const [x, yy, w, up] of labels) g.fillText(w < 1000 ? w + ' µs' : (w / 1000).toFixed(w < 1e4 ? 2 : 1) + ' ms', x, up ? yy + 14 * k : yy - 6 * k);
  g.textAlign = 'left'; g.fillText((v0 / 1000).toFixed(2) + ' ms', 4 * k, H - 6 * k);
  g.textAlign = 'right'; g.fillText((v1 / 1000).toFixed(2) + ' ms', W - 4 * k, H - 6 * k); g.textAlign = 'left';
}
function zoom(f, cx = 0.5) { const w = v1 - v0, at = v0 + w * cx, nw = w * f; v0 = at - nw * cx; v1 = v0 + nw; clampView(); plot(); }
(() => {
  const c = $('s-plot'); let drag = null;
  const frac = (e) => { const r = c.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
  c.addEventListener('wheel', (e) => { if (!pulses.length) return; e.preventDefault(); zoom(e.deltaY < 0 ? 0.8 : 1.25, frac(e)); }, { passive: false });
  c.addEventListener('pointerdown', (e) => { if (!pulses.length) return; drag = { x: e.clientX, v0 }; c.setPointerCapture(e.pointerId); });
  c.addEventListener('pointermove', (e) => { if (!drag) return; const r = c.getBoundingClientRect(), w = v1 - v0; v0 = drag.v0 - ((e.clientX - drag.x) / r.width) * w; v1 = v0 + w; clampView(); plot(); });
  const end = () => { drag = null; };
  c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
  c.addEventListener('dblclick', () => { v0 = 0; v1 = total(); plot(); });
  $('s-zin').onclick = () => zoom(0.5); $('s-zout').onclick = () => zoom(2);
  $('s-zreset').onclick = () => { v0 = 0; v1 = total(); plot(); };
  addEventListener('resize', () => plot());
})();

function samplerFreq() {
  const mhz = readNum('s-freq', { min: 300, max: 928, what: 'Frequency' });
  if (!inBand(mhz)) { $('s-freq').classList.add('err'); throw new EmwError('The CC1101 tunes 300–348, 387–464 and 779–928 MHz.', 'input'); }
  return mhz;
}
// The OOK presets are 433.92 MHz ASK, async serial on GDO0 (emw_cc1101.c apply_ook_43392). Retuning parks the radio
// in IDLE (SET_FREQ strobes SIDLE + SCAL), so the RX/TX strobe goes again after it.
async function ookPreset(tx, mhz) {
  await emw.preset(tx ? PRESET.OOK_TX : PRESET.OOK_RX);
  if (Math.abs(mhz - 433.92) > 0.0005) { await emw.setFrequency(Math.round(mhz * 1e6)); await emw.ccStrobe(tx ? STROBE.STX : STROBE.SRX); }
}
let capTimer = 0;
async function startCapture() {
  let mhz; try { mhz = samplerFreq(); } catch (e) { setStatus('s-status', errText(e), 'bad'); return; }
  busy = 'capture'; ui();
  try {
    await ookPreset(false, mhz);
    await emw.sampleStart({ pin: PIN.GDO0, tickUs: TICK });
    log(`capture start ${mhz.toFixed(3)} MHz`);
    const max = +$('s-max').value * 1000, t0 = performance.now();
    pulses = []; plot();
    capTimer = setInterval(() => {
      const ms = performance.now() - t0;
      setStatus('s-status', `Recording… ${(ms / 1000).toFixed(1)} s, ${(emw.sampledBytes / 1024).toFixed(0)} KB. Press the remote now.`, 'warn');
      if (ms >= max || !emw.ready) stopCapture();
    }, 200);
  } catch (e) { busy = ''; setStatus('s-status', 'Could not start: ' + errText(e), 'bad'); }
  ui();
}
async function stopCapture() {
  clearInterval(capTimer); capTimer = 0;
  if (busy !== 'capture') return;
  busy = 'stopping'; ui();
  let raw = null;
  try { raw = await emw.sampleStop(); } catch (e) { setStatus('s-status', 'Stop failed: ' + errText(e), 'bad'); }
  try { await emw.preset(PRESET.IDLE); } catch {}
  busy = '';
  if (raw) {
    const t = trim(raw);
    log(`capture ${raw.length} bytes, ${t.length} after trimming silence`);
    if (!t.length) { setStatus('s-status', 'Nothing but silence. Check the frequency and hold the remote closer.', 'bad'); ui(); return; }
    setCapture(t, 'capture');
    setStatus('s-status', `Captured ${(t.length * 8 * TICK / 1000).toFixed(0)} ms of signal (silence around it trimmed).`, 'ok');
  }
  ui();
}
$('btn-capture').onclick = () => (busy === 'capture' ? stopCapture() : startCapture());

$('btn-replay').onclick = async () => {
  if (busy === 'replay') { replayAbort?.abort(); return; }
  if (!capture) return;
  let mhz; try { mhz = samplerFreq(); } catch (e) { setStatus('s-status', errText(e), 'bad'); return; }
  busy = 'replay'; replayAbort = new AbortController(); ui();
  const prog = $('s-prog'); prog.hidden = false; prog.value = 0;
  const n = +$('s-rep').value;
  try {
    await ookPreset(true, mhz);
    for (let i = 0; i < n && !replayAbort.signal.aborted; i++) {
      setStatus('s-status', `Replaying${n > 1 ? ` ${i + 1}/${n}` : ''} on ${mhz.toFixed(3)} MHz…`, 'warn');
      const r = await emw.replay(capture, { pin: PIN.GDO0, dutyPercent: 100, carrierHz: 0, tickUs: TICK, signal: replayAbort.signal,
        onProgress: (f) => { prog.value = (i + f) / n; } });
      log(`replay ${r.sent}/${r.lanes} lanes, ring ${r.ring}${r.legacy ? ', old firmware' : ''}${r.underrun ? ', UNDERRUN' : ''}${r.finished ? '' : ', no end OK'}`);
      if (r.underrun) throw new EmwError('The board ran out of data mid-replay (the page could not keep up). Keep this tab in front and try again.', 'underrun');
      if (n > 1) await sleep(40);
    }
    prog.value = 1;
    setStatus('s-status', replayAbort.signal.aborted ? 'Replay stopped.' : 'Replayed.', 'ok');
  } catch (e) { setStatus('s-status', 'Replay failed: ' + errText(e), 'bad'); }
  try { await emw.preset(PRESET.IDLE); } catch {}
  busy = ''; replayAbort = null; ui();
  setTimeout(() => { if (!busy) prog.hidden = true; }, 1500);
};

function download(name, text) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
$('s-txt').onclick = () => download(`emwaver-${(+$('s-freq').value).toFixed(3)}.txt`, Timings.format(pulses) + '\n');
$('s-sub').onclick = () => {
  const lines = []; for (let i = 0; i < pulses.length; i += 512) lines.push('RAW_Data: ' + pulses.slice(i, i + 512).join(' '));
  download(`emwaver-${(+$('s-freq').value).toFixed(3)}.sub`, `Filetype: Flipper SubGhz RAW File\nVersion: 1\nFrequency: ${Math.round(+$('s-freq').value * 1e6)}\nPreset: FuriHalSubGhzPresetOok650Async\nProtocol: RAW\n${lines.join('\n')}\n`);
};
$('s-load').onclick = () => $('s-file').click();
$('s-file').onchange = async (ev) => {
  const f = ev.target.files[0]; if (!f) return;
  const t = await f.text();
  const body = /RAW_Data:/.test(t) ? t.split('\n').filter((l) => l.startsWith('RAW_Data:')).map((l) => l.slice(9)).join(' ') : t;
  const p = Timings.parse(body);
  const fm = /Frequency:\s*(\d+)/.exec(t);
  if (p.length < 2) { setStatus('s-status', 'No pulse timings in ' + f.name, 'bad'); return; }
  if (fm) { $('s-freq').value = (+fm[1] / 1e6).toFixed(3); $('s-freq').dispatchEvent(new Event('change')); }
  setCapture(Timings.toBytes(p, TICK, 512 * 1024), 'file');
  setStatus('s-status', `Opened ${f.name}.`, 'ok'); ev.target.value = '';
};
{ const k = saved('capture'); if (k && k.b64) try { setCapture(unb64(k.b64), k.why); setStatus('s-status', 'Showing your last capture (kept in this browser).'); } catch {} }

// ---------------------------------------------------------------- IR
$('ir-sample').onclick = () => {   // NEC address 0x00, command 0x45
  const bits = [0x00, 0xff, 0x45, 0xba].flatMap((b) => Array.from({ length: 8 }, (_, i) => (b >> i) & 1));
  $('ir-data').value = [9000, -4500, ...bits.flatMap((b) => [560, b ? -1690 : -560]), 560, -40000].join(' ');
  $('ir-khz').value = '38'; $('ir-data').dispatchEvent(new Event('change'));
};
$('btn-ir').onclick = async () => {
  const p = Timings.parse($('ir-data').value);
  if (p.length < 2) { setStatus('ir-status', 'Type the timings first (or fill the example).', 'bad'); return; }
  let khz; try { khz = readNum('ir-khz', { min: 20, max: 60, what: 'Carrier' }); } catch (e) { setStatus('ir-status', errText(e), 'bad'); return; }
  busy = 'ir'; ui();
  try {
    const r = await emw.sendPulses(p, { pin: emw.irTxPin(), carrierHz: Math.round(khz * 1000), dutyPercent: 50, tickUs: TICK, toBytes: Timings.toBytes });
    log(`ir ${p.length} pulses @ ${khz} kHz, ${r.lanes} lanes${r.underrun ? ', UNDERRUN' : ''}`);
    setStatus('ir-status', r.underrun ? 'Sent, but the board ran out of data midway.' : `Sent ${p.length} pulses at ${khz} kHz.`, r.underrun ? 'warn' : 'ok');
  } catch (e) { setStatus('ir-status', 'IR failed: ' + errText(e), 'bad'); }
  busy = ''; ui();
};

// ---------------------------------------------------------------- firmware update (Chrome with WebUSB; not in the iPhone app)
const canUpdate = 'usb' in navigator && !native;
$('upd-card').hidden = !canUpdate;
async function loadImage() {
  const m = bundled || await (await fetch('fw/manifest.json', { cache: 'no-store' })).json();
  const r = await fetch('fw/' + m.file, { cache: 'no-store' });
  if (!r.ok) throw new Error(`fw/${m.file}: HTTP ${r.status}`);
  const fw = new Uint8Array(await r.arrayBuffer());
  if (fw.length !== m.size) throw new Error(`fw/${m.file} is ${fw.length} bytes, the manifest says ${m.size}`);
  if (crypto.subtle && m.sha256) {
    const h = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', fw)), (b) => b.toString(16).padStart(2, '0')).join('');
    if (h !== m.sha256) throw new Error('The firmware file does not match its checksum.');
  }
  const bad = checkImage(fw); if (bad) throw new Error(bad);
  return { fw, m };
}
async function writeTo(device, fw, m) {
  const prog = $('u-prog'); prog.hidden = false; prog.value = 0;
  busy = 'update'; ui();
  try {
    const res = await dfuFlash(device, fw, ({ phase, done, total }) => {
      prog.value = (phase === 'erase' ? 0.15 * done / total : phase === 'write' ? 0.15 + 0.6 * done / total : 0.75 + 0.25 * done / total);
      setStatus('u-status', phase === 'erase' ? 'Erasing…' : phase === 'write' ? 'Writing…' : 'Checking…', 'warn');
    }, (l) => log('dfu: ' + l));
    prog.value = 1;
    setStatus('u-status', `Done: firmware ${m.version} written${res.verified ? ' and checked' : ' (read-back not available)'}. The board restarts and reconnects by itself.`, 'ok');
    log('update done');
  } catch (e) { setStatus('u-status', 'Update failed: ' + errText(e) + ' Leave it plugged in and press Update firmware again.', 'bad'); log('update failed: ' + errText(e)); }
  busy = ''; $('btn-pick').hidden = true; ui();
}
let pendingImage = null;
async function pickAndWrite() {
  let dev = (await grantedDfuDevices())[0];
  if (!dev) {
    try { dev = await requestDfuDevice(); }
    catch (e) {
      if (e.name === 'NotFoundError') { setStatus('u-status', 'No bootloader picked. Press Select STM32 BOOTLOADER when it shows in the list.', 'warn'); $('btn-pick').hidden = false; ui(); return; }
      // The click's permission to open the picker ran out while the board restarted: one more tap.
      setStatus('u-status', 'The board is in update mode. Tap Select STM32 BOOTLOADER.', 'warn'); $('btn-pick').hidden = false; ui(); return;
    }
  }
  await writeTo(dev, pendingImage.fw, pendingImage.m);
}
$('btn-update').onclick = async () => {
  if (busy) return;
  try { pendingImage = await loadImage(); } catch (e) { setStatus('u-status', errText(e), 'bad'); return; }
  const was = emw.info?.versionText;
  if (!confirm(`The board restarts into update mode; this replaces its firmware${was ? ` (${was})` : ''} with ${pendingImage.m.version}. Keep it plugged in until it says done.\n\nContinue?`)) return;
  if (emw.ready) {
    if (listening) { listening = false; await loopDone; }
    setStatus('u-status', 'Restarting the board into update mode…', 'warn');
    log('enter DFU');
    try { await emw.enterDfu(); } catch (e) { log('enter DFU: ' + errText(e) + ' (it may have restarted anyway)'); }
    await sleep(1200);
  } else {
    setStatus('u-status', 'No board on MIDI: looking for one already in update mode…', 'warn');
  }
  await pickAndWrite();
};
$('btn-pick').onclick = () => pickAndWrite();

// ---------------------------------------------------------------- buttons follow the state
function ui() {
  const r = emw.ready, radio = r && emw.hasRadio();
  const idle = !busy;
  const lb = $('btn-listen');
  lb.textContent = listening ? 'Stop listening' : busy === 'apply' ? 'Tuning…' : 'Start listening';
  lb.classList.toggle('stop', listening);
  lb.disabled = !radio || (!!busy && busy !== 'listen');
  $('btn-send').disabled = !radio || (!!busy && busy !== 'listen');
  const cb = $('btn-capture');
  cb.textContent = busy === 'capture' ? 'Stop' : busy === 'stopping' ? 'Stopping…' : 'Capture';
  cb.classList.toggle('stop', busy === 'capture');
  cb.disabled = !radio || (!idle && busy !== 'capture');
  const rb = $('btn-replay');
  rb.textContent = busy === 'replay' ? 'Stop replay' : 'Replay';
  rb.classList.toggle('stop', busy === 'replay');
  rb.disabled = !capture || !radio || (!idle && busy !== 'replay');
  for (const id of ['s-sub', 's-txt']) $(id).disabled = !capture;
  const irPin = r ? emw.irTxPin() : -1;
  $('btn-ir').disabled = !r || irPin < 0 || !idle;
  $('ir-note').textContent = r && irPin < 0
    ? `This board (${emw.info.board}) has no IR transmitter: on an ISM Waver the IR pin is the radio's GDO0.`
    : 'Signed microseconds: positive = carrier on, negative = off. Remotes with saved buttons come later.';
  $('btn-update').disabled = !idle && busy !== '';
  $('btn-reconnect').disabled = !emw.access || !idle;
  if (r && !radio) { $('s-status').textContent = 'This board has no Sub-GHz radio.'; }
}

window.__emw = emw;   // for the console and the UI test
onState();
boot();
