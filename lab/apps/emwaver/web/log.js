// Everything the page does and the board prints goes to workspace/streams/<app>.log via /api/stream,
// <app> being this app's folder name (/app/<app>/).
// A reload loses nothing (Luís 31054: the Lab reloads the app whenever EMWaver changes it): restore() puts the last
// lines back in the console, save()/saved() keep the page's own state (results, settings, inputs) in this browser.
const NAME = location.pathname.split('/')[2] || 'app';
const HAS_STREAM = location.pathname.startsWith('/app/');
let outbox = [];
export const ts = () => new Date().toISOString().slice(11, 19);
export function stream(text) { if (HAS_STREAM) outbox.push(text); }
export function logLine(text) { stream(`[${ts()}] ${text}\n`); }
async function flush() {
  if (!HAS_STREAM || !outbox.length) return;
  const body = outbox.join(''); outbox = [];
  try { await fetch('/api/stream?name=' + encodeURIComponent(NAME), { method: 'POST', body, keepalive: true }); } catch { /* offline: drop */ }
}
if (HAS_STREAM) {
  setInterval(flush, 1000);
  addEventListener('pagehide', flush);   // the last second before a reload is kept too
}

// The console's last `lines` lines from before this load, written into `el` (a <pre>) with a marker after them.
export async function restore(el, lines = 300) {
  if (!HAS_STREAM) return '';
  try {
    const r = await fetch('/api/stream?name=' + encodeURIComponent(NAME) + '&tail=' + lines);
    if (!r.ok) return '';
    const { text } = await r.json();
    if (text && el) { el.textContent = text + (text.endsWith('\n') ? '' : '\n') + `— reloaded ${ts()} —\n` + el.textContent; el.scrollTop = el.scrollHeight; }
    return text || '';
  } catch { return ''; }
}

// The page's own state, per app, in this browser: save('scan', rows) … saved('scan', []) after a reload.
const KEY = (k) => `emw.${NAME}.${k}`;
export function save(key, value) { try { localStorage.setItem(KEY(key), JSON.stringify(value)); } catch { /* full or private mode */ } }
export function saved(key, fallback = null) { try { const v = localStorage.getItem(KEY(key)); return v == null ? fallback : JSON.parse(v); } catch { return fallback; } }
