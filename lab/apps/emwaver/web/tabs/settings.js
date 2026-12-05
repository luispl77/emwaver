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
    section.innerHTML = `
      <header class="vh"><h1>Settings</h1></header>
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
        <div class="set"><div><b>Privacy</b><p>Remotes, signals and settings stay in this browser and are never sent anywhere.</p></div></div>
        <div class="set"><div><b>Stored on this device</b><p id="st-size">—</p></div><button type="button" class="small danger" id="st-wipe">Erase app data</button></div>
      </div>`;
    const $ = (id) => section.querySelector('#' + id);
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
    return { show: render };
  },
};
