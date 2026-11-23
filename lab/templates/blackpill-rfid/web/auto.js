// Auto-flash: the Lab reloads this page whenever EMWaver rebuilds the firmware (any change under web/). On load the
// page hashes the image it would flash; if this page has not flashed that image yet and a device the browser already
// granted is plugged in, it flashes with no click. Devices are granted by the Lab shell's "Connect board" (same
// origin, so its grants show up in getPorts()/getDevices() here) or by this page's own Connect button (fallback when
// the page is open in its own tab). Keep this file and the #auto-flash checkbox.
//
//   decide({ enabled, stored, current, attempted }) -> 'flash' or why not: pure, tested in lab/tests/flashers/auto.test.mjs
//   localStorage   emw.flashed.<path>    hash of the image last flashed from this page (manual or auto)
//                  emw.autoflash.<path>  '0' when the person unticked the checkbox (default on)
//   sessionStorage emw.attempted.<path>  hashes already tried automatically: one attempt per image, never a loop
//                  emw.asked.<path>      kind:hash already asked of the shell (once per image and kind)
// Shell protocol (postMessage, same origin only):
//   shell -> page  {type:'emw-granted', kind:'serial'|'usb'}   a device was just granted: check again now
//                  {type:'emw-granted', kind:'drive', dir}     a board's drive was picked (Pico RPI-RP2): flash onto dir
//   page -> shell  {type:'emw-need-device', kind, why}         new image, no granted device: please prompt
// Same file in every template (templates are self-contained): change one, change them all.

const path = () => (typeof location !== 'undefined' ? location.pathname : '/');
const KEY = {
  flashed: () => 'emw.flashed.' + path(), toggle: () => 'emw.autoflash.' + path(),
  attempted: () => 'emw.attempted.' + path(), asked: () => 'emw.asked.' + path(), waiting: () => 'emw.waiting.' + path(),
};
const ls = () => { try { return globalThis.localStorage || null; } catch { return null; } };
const ss = () => { try { return globalThis.sessionStorage || null; } catch { return null; } };
const list = (k) => { try { return JSON.parse(ss()?.getItem(k) || '[]'); } catch { return []; } };
const add = (k, h) => { try { ss()?.setItem(k, JSON.stringify([...list(k).filter((x) => x !== h), h].slice(-20))); } catch {} };

// Should the page flash by itself? Yes when the image is one this page has not flashed (a first visit included: the
// grant itself is the person's consent), auto-flash is on, and it was not already tried for this image this session.
export function decide({ enabled = true, stored = null, current = null, attempted = [] } = {}) {
  if (!current) return 'no-image';
  if (!enabled) return 'off';
  if (stored === current) return 'same';
  if (attempted.includes(current)) return 'attempted';
  return 'flash';
}

// SHA-256 (hex) of the image: one Uint8Array, or several parts (ESP32), each prefixed by its length.
export async function imageHash(parts) {
  const arr = parts instanceof Uint8Array ? [parts] : parts;
  const all = new Uint8Array(arr.reduce((a, p) => a + 4 + p.length, 0)), dv = new DataView(all.buffer);
  let o = 0;
  for (const p of arr) { dv.setUint32(o, p.length); all.set(p, o + 4); o += 4 + p.length; }
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', all));
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
}

export const lastFlashed = () => ls()?.getItem(KEY.flashed()) || null;
export function markFlashed(hash) { if (hash) try { ls()?.setItem(KEY.flashed(), hash); } catch {} banner(''); }
export const attempted = () => list(KEY.attempted());
export const markAttempted = (hash) => add(KEY.attempted(), hash);
export const autoEnabled = () => ls()?.getItem(KEY.toggle()) !== '0';

// The checkbox beside the Flash button.
export function bindToggle(el) {
  if (!el) return;
  el.checked = autoEnabled();
  el.onchange = () => { try { ls()?.setItem(KEY.toggle(), el.checked ? '1' : '0'); } catch {} };
}

// The banner (#auto-status) under the Flash row.
export function banner(msg, cls = '') {
  const e = typeof document !== 'undefined' && document.getElementById('auto-status'); if (!e) return;
  e.hidden = !msg; e.textContent = msg || ''; e.className = 'status auto ' + cls;
}

// Ask the Lab shell for a device, once per image hash. Harmless when the page is open in its own tab.
export function needDevice(kind, hash, why = 'New firmware is ready to flash') {
  const k = kind + ':' + hash;
  if (hash && list(KEY.asked()).includes(k)) return false;
  if (hash) add(KEY.asked(), k);
  try { if (window.parent && window.parent !== window) window.parent.postMessage({ type: 'emw-need-device', kind, why }, location.origin); } catch {}
  return true;
}

// Re-run the check when a device may have become available: the shell's grant message, or a granted device
// plugged in. A grant also allows one more try for an image whose attempt stopped for want of that grant.
export function onGrant(fn) {
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || !e.data || e.data.type !== 'emw-granted') return;
    const w = ss()?.getItem(KEY.waiting());
    if (w) { try { ss()?.setItem(KEY.attempted(), JSON.stringify(attempted().filter((h) => h !== w))); ss()?.removeItem(KEY.waiting()); } catch {} }
    fn(e.data.kind, e.data);
  });
  const later = () => setTimeout(() => fn('connect'), 500);
  if ('serial' in navigator) navigator.serial.addEventListener('connect', later);
  if ('usb' in navigator) navigator.usb.addEventListener('connect', later);
}

// One automatic attempt.
//   hash      the image's hash
//   kind      'serial' | 'usb': what to ask the shell for when no granted device is present
//   device()  resolves truthy when a granted device this flasher can use is present
//   run()     flashes; resolves { ok: true } | { ok: false, error } | { pending: message } (waits for a tap)
//             | { need: kind, message } (a device must be granted first: the shell is asked, one retry after the grant)
let running = false;
export async function autoFlash({ hash, kind = 'serial', device, run }) {
  const why = decide({ enabled: autoEnabled(), stored: lastFlashed(), current: hash, attempted: attempted() });
  if (why !== 'flash' || running) return why;
  running = true;
  try {
    if (!(await device())) {
      banner('New firmware from EMWaver is ready. Connect the board (Connect board in the Lab, or Connect here) and it flashes by itself.');
      needDevice(kind, hash);
      return 'no-device';
    }
    markAttempted(hash);
    banner('New firmware from EMWaver: flashing…');
    let r;
    try { r = await run(); } catch (e) { r = { ok: false, error: e.message }; }
    if (r?.need) { try { ss()?.setItem(KEY.waiting(), hash); } catch {} banner(r.message, 'bad'); needDevice(r.need, hash, r.message); return 'need-device'; }
    if (r?.pending) { banner(r.pending); return 'pending'; }
    if (r?.ok) { banner('Flashed ✓ New firmware from EMWaver is running.', 'ok'); return 'flashed'; }
    banner(`Automatic flash failed: ${r?.error || 'unknown error'}. Press Flash firmware to try again.`, 'bad');
    return 'failed';
  } finally { running = false; }
}
