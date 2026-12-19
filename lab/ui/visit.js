/* First-party, cookie-free visit tracking for static pages (/device, /learn, /blog, /pricing, /terms, /privacy).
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
  if (!vid) return;

  const send = (step, extra) => {
    if (step === 'landed') {
      try {
        if (sessionStorage.getItem('emw.v.landed')) return;
        sessionStorage.setItem('emw.v.landed', '1');
      } catch (e) {}
    }
    const body = JSON.stringify({ step, vid, src: src || now, page: location.pathname, ...(extra || {}) });
    try {
      if (navigator.sendBeacon && navigator.sendBeacon('/api/visit', new Blob([body], { type: 'application/json' }))) return;
    } catch (e) {}
    fetch('/api/visit', { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true }).catch(() => {});
  };

  send('landed');
  document.addEventListener('click', e => {
    const el = e.target && e.target.closest && e.target.closest('button,a,[role=button],summary');
    if (!el) return;
    const what = el.id || el.getAttribute('aria-label') || (el.textContent || '').replace(/\s+/g, ' ').trim() || el.getAttribute('title') || el.getAttribute('href') || el.tagName;
    send('click', { what: String(what).slice(0, 80) });
  }, true);
})();
