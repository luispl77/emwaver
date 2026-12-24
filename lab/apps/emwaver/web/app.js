// EMWaver: the web version of the original EMWaver phone app (android/app/src/main/java/com/emwaver/emwaverandroidapp/).
// This file is the shell: the board connection (Web MIDI, emw.js), the tab router, the log, the app settings, the modal,
// the board lock. Each tab is a module in tabs/ (contract in ../AGENTS.md).
import { Emw, EmwError } from './emw.js';
import { logLine, save, saved, ts } from './log.js';
import { icon } from './icons.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const uid = () => Math.random().toString(36).slice(2, 10);
const errText = (e) => (e instanceof EmwError ? e.message : (e && e.message) || String(e));
const inFrame = window.parent !== window;
const native = !!window.emwNative;   // the EMWaver iPhone app: Core MIDI behind a requestMIDIAccess polyfill

const TABS = [
  { id: 'home', title: 'Home' },
  { id: 'remotes', title: 'Remotes' },
  { id: 'sampler', title: 'Sampler' },
  { id: 'subghz', title: 'Sub-GHz' },
  { id: 'packet', title: 'Packet' },
  { id: 'settings', title: 'Settings', css: false },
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

// ---------------------------------------------------------------- settings (the Android app's Settings screen)
const DEFAULTS = { invertCapture: false, refreshMs: 50, bufferLimit: 393216, theme: 'system' };
const settings = { ...DEFAULTS, ...saved('settings', {}) };
function setSetting(k, v) { settings[k] = v; save('settings', settings); emit('settings', { ...settings }); }

// ---------------------------------------------------------------- theme: 'system' | 'time' (light 07:00–19:00) | 'light' | 'dark'
// html[data-theme] picks the palette in style.css (index.html's head script sets it before the first paint, by the same
// rule); the canvases re-read the palette on the window's 'emw-theme' event.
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
setInterval(applyTheme, 60000);   // 'time' turns at 07:00 and 19:00
on('settings', applyTheme);
applyTheme();

// ---------------------------------------------------------------- the board lock: one streaming job at a time
let lockHolder = null;
function lock(owner, label = '') {
  if (lockHolder && lockHolder.owner !== owner) return false;
  lockHolder = { owner, label }; emit('lock', lockHolder); navBusy(); return true;
}
function unlock(owner) { if (lockHolder && lockHolder.owner === owner) { lockHolder = null; emit('lock', null); navBusy(); } }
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

function download(name, data) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: 'application/octet-stream' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function pickFile(accept = '') {
  return new Promise((resolve) => {
    const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.style.display = 'none';
    i.onchange = () => { resolve(i.files[0] || null); i.remove(); };
    addEventListener('focus', () => setTimeout(() => { if (!i.files.length) { resolve(null); i.remove(); } }, 800), { once: true });
    document.body.appendChild(i); i.click();
  });
}

// ---------------------------------------------------------------- the "no board" strip a tab shows at its top
const NEED = { none: 'No EMWaver connected. Plug it into this phone or computer.', connecting: 'Connecting to the EMWaver…',
  silent: 'The EMWaver does not answer: unplug it and plug it in again.', off: 'Not connected to the EMWaver yet.' };
function needBoard(section) {
  let strip = section.querySelector(':scope > .needcon');
  if (!strip) {
    strip = document.createElement('div'); strip.className = 'needcon'; strip.hidden = true;
    strip.innerHTML = '<span></span><button type="button">Open Home</button>';
    strip.querySelector('button').onclick = () => go('home');
    const h = section.querySelector(':scope > header'); h ? h.after(strip) : section.prepend(strip);
  }
  const msg = emw.ready ? '' : (!Emw.supported() ? 'This browser has no Web MIDI: use a Chromium browser, the Desktop app, or the EMWaver iPhone/Android app.' : NEED[emw.state] || NEED.none);
  strip.hidden = !msg; strip.querySelector('span').textContent = msg;
  strip.querySelector('button').hidden = currentTab === 'home';
  return !msg;
}

const ctx = { emw, log, save, saved, settings, setSetting, lock, unlock, locked, ask, status, go: (t, a) => go(t, a),
  on, emit, needBoard, esc, uid, errText, download, pickFile, native, inFrame, logLines, startMidi: () => startMidi() };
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
      if (t.css !== false) {
        const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = `tabs/${t.id}.css`;
        css.onerror = () => css.remove(); document.head.appendChild(css);
      }
      const mod = (await import(`./tabs/${t.id}.js`)).default;
      const api = mod.mount(section, ctx) || {};
      mounted.set(t.id, { section, api });
    } catch (e) {
      section.innerHTML = `<header class="vh"><h1>${esc(t.title)}</h1></header><p class="status bad">This tab failed to load: ${esc(errText(e))}</p>`;
      mounted.set(t.id, { section, api: {} });
      log(`tab ${t.id} failed to load: ${errText(e)}`);
      window.emwTrack?.('error', 'tab_load_fail', { msg: `${t.id}: ${errText(e)}`, stack: e && e.stack || '' });
      console.error(e);
    }
  }));
}

function go(id, arg) {
  if (!TABS.some((t) => t.id === id)) id = 'home';
  if (currentTab && currentTab !== id) { try { mounted.get(currentTab)?.api.hide?.(); } catch (e) { console.error(e); } }
  const changed = currentTab !== id;
  currentTab = id;
  for (const t of TABS) $('view-' + t.id).hidden = t.id !== id;
  nav.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.view === id));
  save('tab', id);
  if (location.hash !== '#' + id) history.replaceState(null, '', '#' + id);
  const m = mounted.get(id);
  if (m) { needBoard(m.section); try { m.api.show?.(arg); } catch (e) { console.error(e); window.emwTrack?.('error', 'tab_show_fail', { msg: `${id}: ${errText(e)}` }); } }
  if (changed) { scrollTo(0, 0); window.emwTrack?.('tab', 'tab_open', { meta: { tab: id } }); }
}
addEventListener('hashchange', () => { const h = location.hash.slice(1); if (h && h !== currentTab) go(h); });
$('conn').onclick = () => go('home');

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
    window.emwTrack?.('board', 'midi_fail', { msg: errText(e), meta: { denied: !!denied } });
  }
  connUi();
}
$('btn-allow').onclick = startMidi;
addEventListener('message', (ev) => {   // the Lab shell granted MIDI in the top page: (re)connect without a prompt
  if (ev.origin !== location.origin || !ev.data || ev.data.type !== 'emw-granted') return;
  if (ev.data.kind && ev.data.kind !== 'midi') return;
  log('the Lab granted MIDI'); needPosted = '';
  if (!emw.access) startMidi(); else emw.retry();
});

function connUi() {
  const s = emw.state, fw = emw.info ? 'fw ' + emw.info.versionText : '';
  $('conn-dot').className = 'dot' + (s === 'ready' ? ' live' : s === 'connecting' ? ' port' : s === 'silent' ? ' bad' : '');
  $('conn-title').textContent = s === 'ready' ? (emw.info.name || 'EMWaver') + ' · ' + fw : s === 'connecting' ? 'Connecting…'
    : s === 'silent' ? 'Not answering' : 'No board';
  $('conn-sub').textContent = s === 'ready' ? 'Connected over USB' : s === 'silent' ? 'Unplug it and plug it in again'
    : !Emw.supported() ? 'This browser has no Web MIDI' : emw.access ? 'Plug in your EMWaver' : 'Connect it on Home';
  $('conn').title = $('conn-sub').textContent;
}

let lastState = '', noBoardTimer = 0;
function onState() {
  const s = emw.state;
  connUi();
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
    banner('This browser cannot talk to the EMWaver. Use a Chromium browser, the Desktop app, or the EMWaver iPhone/Android app.');
    connUi(); return;
  }
  let perm = 'granted';
  if (!native) { try { perm = (await navigator.permissions.query({ name: 'midi', sysex: true })).state; } catch { perm = 'granted'; } }
  if (perm === 'granted') await startMidi();
  else if (perm === 'denied') banner('MIDI access is blocked for this page. Allow MIDI (with SysEx) in the site settings, then reload.');
  else { banner(native ? 'Plug in your EMWaver and connect it.' : 'Plug in your EMWaver and connect it. Your browser asks once for MIDI access.', true); needDevice('Connect your EMWaver'); }
  connUi();
}

function initAppPromo() {
  const ua = navigator.userAgent || '';
  if (native || inFrame || /EMWaverApp\/|EMWaverAndroidApp\//.test(ua)) return;
  try { if (localStorage.getItem('emw.app-banner.dismissed') === '1') return; } catch {}
  const isAndroid = /Android/i.test(ua);
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!isAndroid && !isIOS) return;
  const bar = $('app-promo');
  if (!bar) return;
  if (isAndroid) {
    $('app-promo-text').textContent = 'Get the EMWaver Android app (Google Play beta)';
    $('app-promo-link').href = '/mobile#android';
    $('app-promo-link').textContent = 'Join beta';
    $('app-promo-alt').hidden = true;
  } else {
    $('app-promo-text').textContent = 'Get EMWaver for iPhone & iPad';
    $('app-promo-link').href = 'https://apps.apple.com/app/id6747035939';
    $('app-promo-link').textContent = 'App Store';
    $('app-promo-alt').href = '/mobile#ios';
    $('app-promo-alt').textContent = 'Beta';
    $('app-promo-alt').hidden = false;
  }
  bar.hidden = false;
  $('app-promo-close').onclick = () => {
    bar.hidden = true;
    try { localStorage.setItem('emw.app-banner.dismissed', '1'); } catch {}
  };
}

// ---------------------------------------------------------------- start
initAppPromo();
await loadTabs();
const want = location.hash.slice(1);
go(TABS.some((t) => t.id === want) ? want : saved('tab', 'home'));
connUi();
boot();
