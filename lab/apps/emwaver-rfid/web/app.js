// EMWaver RFID: an RC522 (MFRC522) reader module on the EMWaver board, in the browser. Find the reader,
// read MIFARE Classic cards (UID, a block, the whole 1K), write a block. One of the Library's EMWaver apps (#68535).
// The shell is the EMWaver GPIO app's (itself the EMWaver app's): the board connection (Web MIDI, emw.js), the tab
// router, the log, the settings, the modal, the board lock, the board picker; plus the firmware update of the EMWaver
// app's Home tab (update.js, dfu.js), because RFID needs firmware 1.0.4 (the RC522 on the side header or wired by
// jumpers) and an older board must be updatable from here.
import { Emw, EmwError, BOARDS } from './emw.js';
import { logLine, save, saved, ts } from './log.js';
import { icon } from './icons.js';
import { Rfid, RfidError, wiringOf, fwAtLeast } from './rfid.js';
import { makeUpdater, mountUpdate } from './update.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const uid = () => Math.random().toString(36).slice(2, 10);
const errText = (e) => (e instanceof EmwError || e instanceof RfidError ? e.message : (e && e.message) || String(e));
const inFrame = window.parent !== window;
const native = !!window.emwNative;   // the EMWaver iPhone app: Core MIDI behind a requestMIDIAccess polyfill

const TABS = [
  { id: 'reader', title: 'Reader' },
  { id: 'card', title: 'Card' },
  { id: 'write', title: 'Write' },
  { id: 'settings', title: 'Settings' },
];

// ---------------------------------------------------------------- events, log
const bus = new EventTarget();
const on = (ev, fn) => bus.addEventListener(ev, (e) => fn(e.detail));
const emit = (ev, detail) => bus.dispatchEvent(new CustomEvent(ev, { detail }));

const logLines = [];
function log(line) {
  logLine(line);
  logLines.push(`[${ts()}] ${line}`);
  if (logLines.length > 600) logLines.splice(0, logLines.length - 400);
  emit('log', `[${ts()}] ${line}`);
}

const emw = new Emw();
emw.addEventListener('log', (e) => log(e.detail));
emw.addEventListener('text', (e) => log('board: ' + e.detail));

// ---------------------------------------------------------------- settings
// wiring: 'side' (an RC522 in the side header U4: NSS PA13, RST PB6) or 'jumpers' (a module wired to CN1, NSS PB6, RST PB7).
// An older stored 'header' (the made-up module on CN1) is read as 'side'.
const DEFAULTS = { theme: 'system', pollMs: 400, wiring: 'side' };
const settings = { ...DEFAULTS, ...saved('settings', {}) };
if (settings.wiring === 'header') { settings.wiring = 'side'; save('settings', settings); }
const rfid = new Rfid(emw, () => settings.wiring);
function setSetting(k, v) {
  const was = settings[k];
  settings[k] = v; save('settings', settings);
  if (k === 'wiring' && was !== v) { rfid.forget(); log(`rfid: wiring ${v}`); }
  emit('settings', { ...settings });
}

// ---------------------------------------------------------------- theme: 'system' | 'time' (light 07:00–19:00) | 'light' | 'dark'
const lightScheme = matchMedia('(prefers-color-scheme: light)');
function themeNow() {
  const t = settings.theme;
  if (t === 'light' || t === 'dark') return t;
  if (t === 'time') { const h = new Date().getHours(); return h >= 7 && h < 19 ? 'light' : 'dark'; }
  return lightScheme.matches ? 'light' : 'dark';
}
function applyTheme() {
  const root = document.documentElement, t = themeNow(), changed = root.dataset.theme !== t;
  root.dataset.theme = t;
  const meta = document.querySelector('meta[name="theme-color"]'), panel = getComputedStyle(root).getPropertyValue('--panel').trim();
  if (meta && panel && meta.content !== panel) meta.content = panel;
  if (changed) window.dispatchEvent(new Event('emw-theme'));
}
lightScheme.addEventListener('change', applyTheme);
setInterval(applyTheme, 60000);
on('settings', applyTheme);
applyTheme();

// ---------------------------------------------------------------- the board lock: one job at a time (polling, a dump, a write, an update)
let lockHolder = null;
function lock(owner, label = '') {
  if (lockHolder && lockHolder.owner !== owner) return false;
  lockHolder = { owner, label }; emit('lock', lockHolder); navBusy(); boardUi(); return true;
}
function unlock(owner) { if (lockHolder && lockHolder.owner === owner) { lockHolder = null; emit('lock', null); navBusy(); boardUi(); } }
const locked = () => lockHolder;

// ---------------------------------------------------------------- modal
function ask({ title, text = '', input = false, value = '', placeholder = '', ok = 'OK', danger = false, maxlength = 60 }) {
  const dlg = $('ask');
  $('ask-title').textContent = title;
  $('ask-text').textContent = text; $('ask-text').hidden = !text;
  const inp = $('ask-input');
  inp.hidden = !input; inp.value = value; inp.placeholder = placeholder; inp.maxLength = maxlength;
  const okb = $('ask-ok'); okb.textContent = ok; okb.className = danger ? 'danger' : 'primary';
  return new Promise((resolve) => {
    let done = false;
    const end = (v) => { if (done) return; done = true; resolve(v); if (dlg.open) dlg.close(); };
    $('ask-cancel').onclick = () => end(null);
    dlg.querySelector('form').onsubmit = (e) => { e.preventDefault(); end(input ? (inp.value.trim() || null) : true); };
    dlg.addEventListener('close', () => end(null), { once: true });
    dlg.showModal();
    if (input) setTimeout(() => { inp.focus(); inp.select(); }, 50);
  });
}

function status(el, msg, cls = '') { if (typeof el === 'string') el = $(el); if (!el) return; el.textContent = msg || ''; el.className = 'status ' + (cls || ''); }

function download(name, data, type = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// ---------------------------------------------------------------- the "no board" strip a tab shows at its top
const NEED = { none: 'No EMWaver connected. Plug it into this phone or computer.', connecting: 'Connecting to the EMWaver…',
  silent: 'The EMWaver does not answer: unplug it and plug it in again.', off: 'Not connected to the EMWaver yet.' };
function needBoard(section) {
  let strip = section.querySelector(':scope > .needcon');
  if (!strip) {
    strip = document.createElement('div'); strip.className = 'needcon'; strip.hidden = true;
    strip.innerHTML = '<span></span><button type="button">Retry</button>';
    strip.querySelector('button').onclick = () => (emw.access ? emw.retry() : startMidi());
    const h = section.querySelector(':scope > header'); h ? h.after(strip) : section.prepend(strip);
  }
  const msg = emw.ready ? '' : (!Emw.supported() ? 'This browser has no Web MIDI: use Chrome on Android or desktop, or the EMWaver iPhone app.' : NEED[emw.state] || NEED.none);
  strip.hidden = !msg; strip.querySelector('span').textContent = msg;
  strip.querySelector('button').hidden = !(emw.state === 'silent' || (Emw.supported() && !emw.access));
  strip.querySelector('button').textContent = emw.access ? 'Retry' : 'Connect EMWaver';
  return !msg;
}

// RFID is usable: an EMWaver board on the firmware the chosen wiring needs (1.0.4 for both).
// Otherwise the shell's one line says why.
const fwNeeded = () => wiringOf(settings.wiring).fw;
const rfidReady = () => emw.ready && emw.info?.board === 'emwaver' && fwAtLeast(emw.info, fwNeeded());

const ctx = { emw, rfid, rfidReady, fwNeeded, log, save, saved, settings, setSetting, lock, unlock, locked, ask, status, go: (t, a) => go(t, a),
  on, emit, needBoard, esc, uid, errText, download, native, inFrame, logLines, startMidi: () => startMidi() };
ctx.updater = makeUpdater(ctx);
window.__emw = ctx;   // for tests and the console

// ---------------------------------------------------------------- tabs
const nav = $('nav'), main = $('main');
const mounted = new Map();   // id -> { section, api }
let currentTab = '';
for (const t of TABS) {
  const b = document.createElement('button');
  b.type = 'button'; b.dataset.view = t.id;
  b.innerHTML = `<i>${icon(t.id)}</i><span>${esc(t.title)}</span><em hidden></em>`;
  b.onclick = () => go(t.id);
  nav.appendChild(b);
  const s = document.createElement('section');
  s.className = 'view'; s.id = 'view-' + t.id; s.hidden = true;
  main.appendChild(s);
}
function navBusy() {
  nav.querySelectorAll('button').forEach((b) => {
    const em = b.querySelector('em'), mine = lockHolder && lockHolder.owner === b.dataset.view;
    em.hidden = !mine; em.className = mine ? 'busy' : ''; b.title = mine ? lockHolder.label : '';
  });
}

async function loadTabs() {
  await Promise.all(TABS.map(async (t) => {
    const section = $('view-' + t.id);
    try {
      const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = `tabs/${t.id}.css`;
      css.onerror = () => css.remove(); document.head.appendChild(css);
      const mod = (await import(`./tabs/${t.id}.js`)).default;
      const api = mod.mount(section, ctx) || {};
      mounted.set(t.id, { section, api });
    } catch (e) {
      section.innerHTML = `<header class="vh"><h1>${esc(t.title)}</h1></header><p class="status bad">This tab failed to load: ${esc(errText(e))}</p>`;
      mounted.set(t.id, { section, api: {} });
      log(`tab ${t.id} failed to load: ${errText(e)}`);
      console.error(e);
    }
  }));
}

function go(id, arg) {
  if (!TABS.some((t) => t.id === id)) id = TABS[0].id;
  if (currentTab && currentTab !== id) { try { mounted.get(currentTab)?.api.hide?.(); } catch (e) { console.error(e); } }
  const changed = currentTab !== id;
  currentTab = id;
  for (const t of TABS) $('view-' + t.id).hidden = t.id !== id;
  nav.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.view === id));
  save('tab', id);
  if (location.hash !== '#' + id) history.replaceState(null, '', '#' + id);
  const m = mounted.get(id);
  if (m) { needBoard(m.section); try { m.api.show?.(arg); } catch (e) { console.error(e); } }
  if (changed) scrollTo(0, 0);
}
addEventListener('hashchange', () => { const h = location.hash.slice(1); if (h && h !== currentTab) go(h); });
$('conn').onclick = () => { if (!Emw.supported()) return; if (!emw.access) startMidi(); else if (!emw.ready) emw.retry(); };

// ---------------------------------------------------------------- connection
let needPosted = '';
function needDevice(why) {   // ask the Lab shell (when the app runs in its frame) for its Connect prompt, once per reason
  if (!inFrame || needPosted === why) return;
  needPosted = why;
  try { parent.postMessage({ type: 'emw-need-device', kind: 'midi', why }, location.origin); } catch {}
}
function banner(text, allow = false) { $('banner').hidden = !text; $('banner-text').textContent = text || ''; $('btn-allow').hidden = !allow; }
async function startMidi() {
  try { await emw.start(); banner(''); }
  catch (e) {
    const denied = e && (e.name === 'SecurityError' || e.name === 'NotAllowedError');
    banner(denied ? 'MIDI access is blocked for this page. Allow MIDI (with SysEx) in the site settings, then reload.'
      : 'Could not open MIDI: ' + errText(e), !denied);
    needDevice('Allow MIDI to reach your EMWaver');
    log('requestMIDIAccess failed: ' + errText(e));
  }
  connUi(); boardUi();
}
$('btn-allow').onclick = startMidi;
addEventListener('message', (ev) => {   // the Lab shell granted MIDI in the top page: (re)connect without a prompt
  if (ev.origin !== location.origin || !ev.data || ev.data.type !== 'emw-granted') return;
  if (ev.data.kind && ev.data.kind !== 'midi') return;
  log('the Lab granted MIDI'); needPosted = '';
  if (!emw.access) startMidi(); else emw.retry();
});

// The firmware line: one line when this board cannot do RFID, with the update right there when that is the reason.
mountUpdate($('fwline-upd'), ctx, ctx.updater, { primary: true });
function fwUi() {
  const info = emw.ready ? emw.info : null, up = ctx.updater.state;
  let text = '', offer = false;
  if (info && info.board !== 'emwaver') text = `This is ${BOARDS[info.board] ? 'a ' + BOARDS[info.board] : info.board || 'another board'}, not an EMWaver: this app drives an RC522 on the EMWaver's side header.`;
  else if (info && !fwAtLeast(info, fwNeeded())) {
    text = `Firmware ${info.versionText} on this board: the ${settings.wiring === 'jumpers' ? 'jumper wiring' : 'RC522 on the side header'} needs ${fwNeeded()} or newer. Update it here.`;
    offer = true;
  }
  if (!text && (up.busy || up.needPick || (up.msg && up.progress >= 0))) { text = 'Firmware update'; offer = true; }   // keep the job in view while the board is away
  $('fwline').hidden = !text; $('fwline-text').textContent = text; $('fwline-upd').hidden = !offer;
}
on('update', fwUi);
on('settings', fwUi);

function connUi() {
  const s = emw.state, fw = emw.info ? 'fw ' + emw.info.versionText : '';
  $('conn-dot').className = 'dot' + (s === 'ready' ? ' live' : s === 'connecting' ? ' port' : s === 'silent' ? ' bad' : '');
  $('conn-title').textContent = s === 'ready' ? (emw.info.name || 'EMWaver') + ' · ' + fw : s === 'connecting' ? 'Connecting…'
    : s === 'silent' ? 'Not answering' : 'No board';
  $('conn-sub').textContent = s === 'ready' ? 'Connected over USB' : s === 'silent' ? 'Unplug it and plug it in again'
    : !Emw.supported() ? 'This browser has no Web MIDI' : emw.access ? 'Plug in your EMWaver' : 'Press to connect';
  $('conn').title = $('conn-sub').textContent;
  fwUi();
}

// The board picker: only with two or more EMWavers plugged in (emw.pairs(): the k-th input of a name with its k-th output).
function boardUi() {
  const pick = $('board-pick'), n = emw.pairs ? emw.pairs().length : 0;
  pick.hidden = n < 2;
  if (n > 1 && pick.options.length !== n) pick.innerHTML = Array.from({ length: n }, (_, i) => `<option value="${i}">Board ${i + 1} of ${n}</option>`).join('');
  if (n > 1) pick.value = String(Math.min(emw.pick || 0, n - 1));
  pick.disabled = !!lockHolder;
  pick.title = lockHolder ? `Busy: ${lockHolder.label || lockHolder.owner}` : 'Which EMWaver to use';
}
$('board-pick').onchange = () => { const n = Number($('board-pick').value); log(`switching to board ${n + 1}`); emw.use(n); };
emw.addEventListener('ports', boardUi);

let lastState = '', noBoardTimer = 0;
function onState() {
  const s = emw.state;
  connUi(); boardUi();
  if (s === lastState) { emit('conn', s); return; }
  lastState = s;
  clearTimeout(noBoardTimer);
  if (s === 'ready') { needPosted = ''; banner(''); }
  if (s === 'none' || s === 'silent') {
    noBoardTimer = setTimeout(() => needDevice(s === 'silent' ? 'Your EMWaver does not answer: unplug it and plug it in again' : 'Plug in your EMWaver'), 1500);
    if (lockHolder) { log(`board gone while ${lockHolder.label || lockHolder.owner}`); }
  }
  for (const [, m] of mounted) { needBoard(m.section); try { m.api.conn?.(s); } catch (e) { console.error(e); } }
  emit('conn', s);
}
emw.addEventListener('change', onState);

async function boot() {
  if (!Emw.supported()) {
    banner('This browser cannot talk to the EMWaver. Use Chrome on Android or desktop, or the EMWaver iPhone app.');
    connUi(); return;
  }
  let perm = 'granted';
  if (!native) { try { perm = (await navigator.permissions.query({ name: 'midi', sysex: true })).state; } catch { perm = 'granted'; } }
  if (perm === 'granted') await startMidi();
  else if (perm === 'denied') banner('MIDI access is blocked for this page. Allow MIDI (with SysEx) in the site settings, then reload.');
  else { banner('Plug in your EMWaver and connect it. Chrome asks once for MIDI access.', true); needDevice('Connect your EMWaver'); }
  connUi();
}

// ---------------------------------------------------------------- start
await loadTabs();
const want = location.hash.slice(1);
go(TABS.some((t) => t.id === want) ? want : saved('tab', TABS[0].id));
connUi(); boardUi();
boot();
