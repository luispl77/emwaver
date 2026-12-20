// Settings: the Android app's SettingsActivity (res/xml/root_preferences.xml): the Sampler's invert-capture, refresh
// time and buffer limit, then Support & Information; above them the web app's own Appearance (theme). Values live in ctx.settings (app.js) and reach the tabs by the
// 'settings' event.
const REFRESH = [10, 50, 100, 150, 200, 300, 400, 500];
const THEME = [['system', 'Match system'], ['time', 'By time of day (light 07–19)'], ['light', 'Light'], ['dark', 'Dark']];
const BUFFER = [[1048576, '1 MB (~80 seconds)'], [786432, '768 KB (~60 seconds)'], [524288, '512 KB (~40 seconds)'],
  [393216, '384 KB (~30 seconds)'], [262144, '256 KB (~20 seconds)'], [131072, '128 KB (~10 seconds)'], [0, 'No limit']];

export default {
  id: 'settings', title: 'Settings', icon: '⚙',
  mount(section, ctx) {
    const s = ctx.settings;
    const native = !!ctx.native;
    section.innerHTML = `
      <header class="vh"><h1>Settings</h1></header>
      <div class="block" id="st-acct-block">
        <h2>Account</h2>
        <div class="set" id="st-acct-main">
          <div><b id="st-acct-title">Checking account…</b><p id="st-acct-sub">EMWaver works without an account. Sign in to sync with the web workbench.</p></div>
          <div class="row" id="st-acct-actions" style="margin:0;flex-wrap:nowrap"></div>
        </div>
        <div class="set" id="st-acct-del-row" hidden>
          <div><b>Delete account</b><p>Permanently deletes your EMWaver account, apps, and chats.</p></div>
          <button type="button" class="small danger" id="st-acct-delete">Delete account</button>
        </div>
      </div>
      <div class="block">
        <h2>Appearance</h2>
        <div class="set">
          <div><b>Theme</b></div>
          <select id="st-theme" aria-label="Theme">${THEME.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
        </div>
      </div>
      <div class="block">
        <h2>Sampler</h2>
        <div class="set">
          <div><b>Invert capture during recording</b><p>Swaps 0 and 1 while the Sampler records.</p></div>
          <label class="switch"><input type="checkbox" id="st-invert" aria-label="Invert capture during recording"><span></span></label>
        </div>
        <div class="set">
          <div title="How often the Sampler redraws while it records."><b>Refresh time</b></div>
          <select id="st-refresh" aria-label="Refresh time">${REFRESH.map((v) => `<option value="${v}">${v} ms</option>`).join('')}</select>
        </div>
        <div class="set">
          <div><b>Buffer size limit</b><p>Recording stops at this size.</p></div>
          <select id="st-buffer" aria-label="Buffer size limit">${BUFFER.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
        </div>
        <div class="row"><button type="button" class="small" id="st-defaults">Reset to defaults</button></div>
      </div>
      <div class="block">
        <h2>Support &amp; data</h2>
        <div class="set"><div><b>Help &amp; documentation</b><p>Lessons and setup on emwaver.ai</p></div><a href="/learn" target="_top"><button type="button" class="small">Open</button></a></div>
        <div class="set"><div><b>Privacy</b><p>Remotes, signals and settings stay on this device. Account deletion is available above anytime.</p></div></div>
        <div class="set"><div><b>Stored on this device</b><p id="st-size">—</p></div><button type="button" class="small danger" id="st-wipe">Erase app data</button></div>
      </div>`;
    const $ = (id) => section.querySelector('#' + id);
    function esc(v) { return ctx.esc ? ctx.esc(v) : String(v ?? ''); }
    let acctState = null;

    function triggerSignIn() {
      const next = '/lib/emwaver/#settings';
      if (native && window.emwNative && typeof window.emwNative.signIn === 'function') {
        window.emwNative.signIn(next);
      } else {
        location.href = '/signin?next=' + encodeURIComponent(next);
      }
    }

    function renderAccount(d) {
      acctState = d;
      const title = $('st-acct-title');
      const sub = $('st-acct-sub');
      const actions = $('st-acct-actions');
      const delRow = $('st-acct-del-row');
      actions.innerHTML = '';
      if (!d || !d.signed_in || d.guest) {
        title.textContent = 'Not signed in';
        sub.textContent = 'All board tools work without an account. Sign in to connect your EMWaver account.';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'small primary';
        btn.textContent = 'Sign in';
        btn.onclick = triggerSignIn;
        actions.appendChild(btn);
        delRow.hidden = true;
        return;
      }
      title.textContent = d.name || d.email;
      let planTxt = '';
      if (d.role === 'admin') planTxt = ' · Admin';
      else if (d.tier === 'unlimited') planTxt = ' · Unlimited';
      else if (typeof d.trial_remaining === 'number') planTxt = ` · ${d.trial_remaining} free AI messages left`;
      sub.textContent = (d.email || '') + planTxt;
      const outBtn = document.createElement('button');
      outBtn.type = 'button';
      outBtn.className = 'small';
      outBtn.textContent = 'Sign out';
      outBtn.onclick = async () => {
        outBtn.disabled = true;
        try { await fetch('/api/auth/logout', { method: 'POST' }); } catch {}
        ctx.log('signed out');
        renderAccount({ signed_in: false });
      };
      actions.appendChild(outBtn);
      delRow.hidden = d.role === 'admin';
    }

    async function loadAccount() {
      try {
        const r = await fetch('/api/account/status', { cache: 'no-store' });
        if (!r.ok) { renderAccount({ signed_in: false }); return; }
        renderAccount(await r.json());
      } catch {
        renderAccount({ signed_in: false });
      }
    }

    $('st-acct-delete').onclick = async () => {
      if (!acctState || !acctState.signed_in || acctState.guest || acctState.role === 'admin') return;
      const typed = await ctx.ask({
        title: 'Delete your EMWaver account?',
        text: 'This permanently deletes your account, apps, and chats and cancels any active subscription. Type DELETE to confirm.',
        input: true,
        placeholder: 'DELETE',
        ok: 'Delete account',
        danger: true,
      });
      if (!typed || typed.toUpperCase() !== 'DELETE') return;
      const btn = $('st-acct-delete');
      btn.disabled = true;
      try {
        const r = await fetch('/api/account/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirm: 'DELETE' }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) {
          await ctx.ask({ title: 'Could not delete account', text: j.error || 'Please try again or contact support@emwaver.ai.', ok: 'OK' });
          return;
        }
        ctx.log('account deleted');
        renderAccount({ signed_in: false });
        await ctx.ask({ title: 'Account deleted', text: 'Your EMWaver account has been deleted.', ok: 'OK' });
      } finally {
        btn.disabled = false;
      }
    };

    function render() {
      $('st-theme').value = THEME.some(([v]) => v === s.theme) ? s.theme : 'system';
      $('st-invert').checked = !!s.invertCapture;
      $('st-refresh').value = String(s.refreshMs);
      $('st-buffer').value = String(s.bufferLimit);
      let n = 0;
      try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('emw.')) n += (localStorage.getItem(k) || '').length; } } catch {}
      $('st-size').textContent = n ? `About ${n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1000)) + ' KB'} of remotes, signals and settings.` : 'Nothing yet.';
    }
    $('st-theme').onchange = () => ctx.setSetting('theme', $('st-theme').value);
    $('st-invert').onchange = () => ctx.setSetting('invertCapture', $('st-invert').checked);
    $('st-refresh').onchange = () => ctx.setSetting('refreshMs', Number($('st-refresh').value));
    $('st-buffer').onchange = () => ctx.setSetting('bufferLimit', Number($('st-buffer').value));
    $('st-defaults').onclick = () => { ctx.setSetting('invertCapture', false); ctx.setSetting('refreshMs', 50); ctx.setSetting('bufferLimit', 393216); ctx.setSetting('theme', 'system'); render(); };
    $('st-wipe').onclick = async () => {
      const ok = await ctx.ask({ title: 'Erase app data?', text: 'Deletes every saved remote, signal and setting of this app in this browser. Export what you want to keep first.', ok: 'Erase', danger: true });
      if (!ok) return;
      const app = location.pathname.split('/')[2] || 'app';
      try { for (const k of Object.keys(localStorage)) if (k.startsWith(`emw.${app}.`)) localStorage.removeItem(k); } catch {}
      const dbs = new Set([`emw.${app}`, `emw.${app}.sampler`, `emw.${app}.remotes`]);
      try { for (const d of (await indexedDB.databases?.()) || []) if (d.name === `emw.${app}` || d.name?.startsWith(`emw.${app}.`)) dbs.add(d.name); } catch {}
      for (const n of dbs) { try { indexedDB.deleteDatabase(n); } catch {} }
      ctx.log('app data erased'); location.reload();
    };
    ctx.on('settings', render);
    render();
    loadAccount();
    return { show: () => { render(); loadAccount(); } };
  },
};
