// Everything the page does and the board prints goes to workspace/streams/<app>.log via /api/stream,
// <app> being this app's folder name (/app/<app>/).
const NAME = location.pathname.split('/')[2] || 'app';
let outbox = [];
export const ts = () => new Date().toISOString().slice(11, 19);
export function stream(text) { outbox.push(text); }
export function logLine(text) { stream(`[${ts()}] ${text}\n`); }
setInterval(async () => {
  if (!outbox.length) return;
  const body = outbox.join(''); outbox = [];
  try { await fetch('/api/stream?name=' + encodeURIComponent(NAME), { method: 'POST', body }); } catch { /* offline: drop */ }
}, 1000);
