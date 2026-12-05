// Settings: the Android app's SettingsActivity (res/xml/root_preferences.xml): the Sampler's invert-capture, refresh
// time and buffer limit, then Support & Information. Values live in ctx.settings (app.js) and reach the tabs by the
// 'settings' event.
const REFRESH = [10, 50, 100, 150, 200, 300, 400, 500];
const BUFFER = [[1048576, '1 MB (~80 seconds)'], [786432, '768 KB (~60 seconds)'], [524288, '512 KB (~40 seconds)'],
  [393216, '384 KB (~30 seconds)'], [262144, '256 KB (~20 seconds)'], [131072, '128 KB (~10 seconds)'], [0, 'No limit']];

export default {
  id: 'settings', title: 'Settings', icon: '⚙',
  mount(section, ctx) {
    const s = ctx.settings;
    section.innerHTML = `
      <header class="vh"><h1>Settings</h1><p>How the Sampler records, and where things are kept.</p></header>
      <div class="block">
        <h2>Sampler</h2>
        <div class="set">
          <div><b>Invert capture during recording</b><p>Only affects the Sampler while recording (0 ↔ 1).</p></div>
          <label class="switch"><input type="checkbox" id="st-invert" aria-label="Invert capture during recording"><span></span></label>
        </div>
        <div class="set">
          <div><b>Refresh time</b><p>How often the Sampler redraws while it records.</p></div>
          <select id="st-refresh" aria-label="Refresh time">${REFRESH.map((v) => `<option value="${v}">${v} ms</option>`).join('')}</select>
        </div>
        <div class="set">
          <div><b>Buffer size limit</b><p>Recording stops by itself at this size.</p></div>
          <select id="st-buffer" aria-label="Buffer size limit">${BUFFER.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
        </div>
        <div class="row"><button type="button" class="small" id="st-defaults">Reset to defaults</button></div>
      </div>
      <div class="block">
        <h2>Support &amp; information</h2>
        <div class="set"><div><b>Help &amp; documentation</b><p>Lessons and setup on emwaver.ai.</p></div><a href="/learn" target="_top"><button type="button" class="small">Open</button></a></div>
        <div class="set"><div><b>Privacy</b><p>Everything stays in this browser. Remotes, captured signals and device settings are kept on this device and never sent anywhere.</p></div></div>
        <div class="set"><div><b>Stored on this device</b><p id="st-size">—</p></div><button type="button" class="small danger" id="st-wipe">Erase app data</button></div>
      </div>`;
    const $ = (id) => section.querySelector('#' + id);
    function render() {
      $('st-invert').checked = !!s.invertCapture;
      $('st-refresh').value = String(s.refreshMs);
      $('st-buffer').value = String(s.bufferLimit);
      let n = 0;
      try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('emw.')) n += (localStorage.getItem(k) || '').length; } } catch {}
      $('st-size').textContent = n ? `About ${n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1000)) + ' KB'} of remotes, signals and settings.` : 'Nothing yet.';
    }
    $('st-invert').onchange = () => ctx.setSetting('invertCapture', $('st-invert').checked);
    $('st-refresh').onchange = () => ctx.setSetting('refreshMs', Number($('st-refresh').value));
    $('st-buffer').onchange = () => ctx.setSetting('bufferLimit', Number($('st-buffer').value));
    $('st-defaults').onclick = () => { ctx.setSetting('invertCapture', false); ctx.setSetting('refreshMs', 50); ctx.setSetting('bufferLimit', 393216); render(); };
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
