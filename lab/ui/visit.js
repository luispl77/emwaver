/* First-party, cookie-free visit + telemetry beacon for static pages and /lib/ apps (including iOS, Android, Desktop).
   Shares localStorage keys (emw.vid, emw.src) and sessionStorage dedup (emw.v.landed) with index.html so a visitor
   landing on a subpage from Reddit keeps their first-touch source if they continue to /. */
(() => {
  if (window.__emwVisit) return;
  window.__emwVisit = true;
  let vid = null, src = null;
  const now = {}, q = new URLSearchParams(location.search);
  for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'rdt_cid']) {
    if (q.get(k)) now[k] = q.get(k).slice(0, 120);
  }
  try {
    const r = document.referrer && new URL(document.referrer).hostname;
    if (r && !/(^|\.)emwaver\.ai$|cloudflareaccess\.com$/.test(r)) now.ref = r;
  } catch (e) {}
  try {
    vid = localStorage.getItem('emw.vid');
    if (!vid) {
      vid = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');
      localStorage.setItem('emw.vid', vid);
    }
    src = JSON.parse(localStorage.getItem('emw.src') || 'null');
    if (!src && Object.keys(now).length) {
      src = now;
      localStorage.setItem('emw.src', JSON.stringify(now));
    }
  } catch (e) {}

  const post = (url, obj) => {
    const body = JSON.stringify(obj);
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }))) return;
    } catch (e) {}
    fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true }).catch(() => {});
  };

  const errCounts = {};
  const track = (kind, name, opts) => {
    try {
      const o = opts || {};
      const msg = o.msg ? String(o.msg).slice(0, 500) : '';
      if (kind === 'error' || kind === 'rejection') {
        const key = kind + ':' + name + ':' + msg.slice(0, 120);
        errCounts[key] = (errCounts[key] || 0) + 1;
        if (errCounts[key] > 3) return;
      }
      const payload = { kind, name, page: location.pathname };
      if (vid) payload.vid = vid;
      if (msg) payload.msg = msg;
      if (o.stack) payload.stack = String(o.stack).slice(0, 1500);
      if (o.meta && typeof o.meta === 'object') payload.meta = o.meta;
      post('/api/telemetry', payload);
    } catch (e) {}
  };
  window.emwTrack = track;

  window.addEventListener('error', e => {
    try {
      const t = e && e.target;
      if (t && t !== window && (t.tagName === 'SCRIPT' || t.tagName === 'LINK')) {
        const raw = t.src || t.href || '';
        const clean = raw ? raw.split('?')[0].slice(0, 200) : '';
        track('error', 'resource_error', { msg: t.tagName.toLowerCase() + ' ' + clean });
        return;
      }
      const msg = (e && e.message) || 'Unknown error';
      const srcFile = e && e.filename ? e.filename.split('?')[0] : '';
      const loc = srcFile ? ` @ ${srcFile}:${e.lineno || 0}:${e.colno || 0}` : '';
      track('error', 'js_error', {
        msg: msg + loc,
        stack: (e && e.error && e.error.stack) || '',
      });
    } catch (err) {}
  }, true);

  window.addEventListener('unhandledrejection', e => {
    try {
      const r = e && e.reason;
      const msg = (r && (r.message || String(r))) || 'Unhandled rejection';
      track('rejection', 'promise_rejection', {
        msg,
        stack: (r && r.stack) || '',
      });
    } catch (err) {}
  });

  if (!vid) return;

  const send = (step, extra) => {
    if (step === 'landed') {
      try {
        if (sessionStorage.getItem('emw.v.landed')) return;
        sessionStorage.setItem('emw.v.landed', '1');
      } catch (e) {}
    }
    post('/api/visit', { step, vid, src: src || now, page: location.pathname, ...(extra || {}) });
  };

  send('landed');
  document.addEventListener('click', e => {
    const el = e.target && e.target.closest && e.target.closest('button,a,[role=button],summary');
    if (!el) return;
    const what = el.id || el.getAttribute('aria-label') || (el.textContent || '').replace(/\s+/g, ' ').trim() || el.getAttribute('title') || el.getAttribute('href') || el.tagName;
    send('click', { what: String(what).slice(0, 80) });
  }, true);
})();
