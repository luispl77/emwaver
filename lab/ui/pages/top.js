// The text pages' top bar matches Home's (gantt 52189): Sign in when signed out; the account chip and its menu when signed in.
(async () => {
  const slot = document.getElementById('pgAcct');
  if (!slot) return;
  let me = null;
  try { const r = await fetch('/api/me', { credentials: 'same-origin' }); if (r.ok) me = await r.json(); } catch (e) {}
  if (!me || !me.email) return;   // the "Sign in" link already there stays
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const name = me.name || me.email, agent = me.agent || 'EMWaver';
  const initial = (name.trim()[0] || '?').toUpperCase();
  slot.innerHTML = '<button type="button" class="acct" aria-haspopup="menu" aria-expanded="false"><span class="av">' + esc(initial) + '</span><span class="nm">' + esc(name.split(' ')[0]) + '</span>' +
    '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
    '<div class="amenu" role="menu" hidden><div class="ahead"><b>' + esc(name) + '</b><small>' + esc(me.email) + '</small></div>' +
    '<a href="/">Your ' + esc(agent) + '</a><a href="/#memory">What ' + esc(agent) + ' knows about you</a><a href="/pricing">Pricing</a>' +
    '<a href="mailto:support@emwaver.ai">Support</a><hr><a class="out" href="/logout">Sign out</a></div>';
  if (me.picture) {
    const i = new Image(); i.referrerPolicy = 'no-referrer'; i.alt = '';
    i.onload = () => { const av = slot.querySelector('.av'); av.textContent = ''; av.appendChild(i); }; i.src = me.picture;
  }
  const btn = slot.querySelector('.acct'), menu = slot.querySelector('.amenu');
  btn.onclick = e => { e.stopPropagation(); menu.hidden = !menu.hidden; btn.setAttribute('aria-expanded', String(!menu.hidden)); };
  document.addEventListener('click', e => { if (!slot.contains(e.target)) { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); } });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); } });
})();
