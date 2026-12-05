// The Wi-Fi scanner panel: parses the firmware's lines, sends its commands, draws the list and the channel chart.
// The same file in esp32-wifi and esp8266-wifi; app.js (one per board) owns the port and feeds this.
//
//   const sc = createScanner({ send: async (cmd) => …, chip: 'esp32', onChange: () => … });
//   sc.feed(text)    every chunk the board prints        sc.opened() / sc.closed()   the port opened / closed
//   sc.busy(bool)    the page is flashing (the port is the flasher's)
//
// Protocol (fw/wifi_scan/wifi_scan.ino): "scan" -> "scan start", "net <rssi> <ch> <enc> <bssid> <ssid…>"…,
// "scan done <n>" (or "scan busy" / "scan failed"); "?" -> "state idle|scanning"; at boot "hello wifi-scanner <v> <chip>".
import { save, saved, logLine } from './log.js';

const $ = (id) => document.getElementById(id);
const AUTO_MS = 10000, PROBE_MS = [300, 1500, 3000], NO_ANSWER_MS = 4500, SCAN_TIMEOUT_MS = 15000;
const NET_RE = /^net (-?\d+) (\d+) (\S+) ([0-9A-Fa-f]{2}(?::[0-9A-Fa-f]{2}){5})(?: (.*))?$/;

// <enc> from the firmware -> [short label, full name, weak?]
export const SECURITY = {
  open: ['Open', 'Open (no password)', true],
  wep: ['WEP', 'WEP (obsolete, easily broken)', true],
  wpa: ['WPA', 'WPA-Personal (TKIP, outdated)', true],
  wpa2: ['WPA2', 'WPA2-Personal', false],
  'wpa-wpa2': ['WPA/WPA2', 'WPA/WPA2-Personal (mixed)', false],
  'wpa2-ent': ['WPA2-E', 'WPA2-Enterprise (802.1X)', false],
  wpa3: ['WPA3', 'WPA3-Personal (SAE)', false],
  'wpa2-wpa3': ['WPA2/3', 'WPA2/WPA3-Personal (transition)', false],
  wapi: ['WAPI', 'WAPI-PSK', false],
  owe: ['OWE', 'Enhanced Open (OWE): no password, encrypted', false],
  'wpa3-ent192': ['WPA3-E', 'WPA3-Enterprise 192-bit', false],
  'wpa3-ent': ['WPA3-E', 'WPA3-Enterprise', false],
  'wpa2-wpa3-ent': ['WPA2/3-E', 'WPA2/WPA3-Enterprise', false],
  'wpa-ent': ['WPA-E', 'WPA-Enterprise', false],
  dpp: ['DPP', 'Wi-Fi Easy Connect (DPP)', false],
  unknown: ['?', 'Unknown', false],
};
const sec = (e) => SECURITY[e] || [e.toUpperCase(), e, false];

export const level = (rssi) => (rssi >= -60 ? 4 : rssi >= -70 ? 3 : rssi >= -80 ? 2 : 1);
const QUALITY = ['', 'Weak', 'Fair', 'Good', 'Excellent'];
export const mhz = (ch) => (ch === 14 ? 2484 : 2407 + 5 * ch);

export function parseNet(line) {
  const m = NET_RE.exec(line); if (!m) return null;
  return { rssi: Number(m[1]), ch: Number(m[2]), enc: m[3], bssid: m[4].toUpperCase(), ssid: m[5] || '' };
}

export function createScanner({ send, chip, onChange = () => {} }) {
  let open = false, ready = false, scanning = false, flashing = false, noAnswer = false;
  let fw = null, pending = [], buf = '', expanded = new Set(), error = '';
  let last = saved('scan', null);          // { at, rows } from the last scan, kept across reloads
  let fromBefore = !!last;
  let auto = saved('auto', false), nextAt = 0;
  let probeTimers = [], scanTimer = null;

  const autoEl = $('auto-scan');
  autoEl.checked = auto;
  autoEl.onchange = () => {
    auto = autoEl.checked; save('auto', auto); logLine(`auto scan ${auto ? 'on' : 'off'}`);
    if (auto && ready && !scanning) scan(); else { nextAt = 0; ui(); }
  };
  $('btn-scan').onclick = () => scan();

  setInterval(() => {   // the auto countdown
    if (!auto || !ready || scanning || !nextAt) return;
    if (Date.now() >= nextAt) scan(); else ui();
  }, 1000);

  async function tx(cmd) {
    try { await send(cmd); return true; }
    catch (e) { error = 'Could not send to the board: ' + e.message; ui(); return false; }
  }

  async function scan() {
    if (!ready || scanning || flashing) return;
    error = ''; nextAt = 0;
    scanning = true; pending = []; ui();   // optimistic: "scan start" confirms, "scan failed" undoes
    clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      if (!scanning) return;
      scanning = false; error = 'The scan did not finish. Press Scan to try again.'; schedule(); ui(); tx('?');
    }, SCAN_TIMEOUT_MS);
    if (!(await tx('scan'))) { scanning = false; clearTimeout(scanTimer); ui(); }
  }

  function schedule() { nextAt = auto ? Date.now() + AUTO_MS : 0; }

  function probe() {   // ask the board what it is doing, a few times while it may still be booting
    probeTimers.forEach(clearTimeout);
    noAnswer = false;
    // the first "?" always goes out (resync after a reload or a flash), the later ones only while nothing answered
    probeTimers = PROBE_MS.map((ms, i) => setTimeout(() => { if (open && !flashing && (!ready || i === 0)) tx('?'); }, ms));
    probeTimers.push(setTimeout(() => { if (open && !ready && !flashing) { noAnswer = true; ui(); } }, NO_ANSWER_MS));
  }

  function becomeReady() {
    if (!ready) { ready = true; noAnswer = false; if (auto && !scanning) schedule(); }   // pending probes check `ready`
  }

  function onLine(line) {
    if (line.startsWith('net ')) {
      const n = parseNet(line);
      if (n) { if (!scanning) { scanning = true; pending = []; } pending.push(n); becomeReady(); }
      return;
    }
    let m;
    if ((m = /^hello wifi-scanner (\S+) (\S+)/.exec(line))) {
      fw = { version: m[1], chip: m[2] };
      if (scanning) { scanning = false; error = 'The board restarted during the scan.'; }
      becomeReady(); if (auto) schedule(); ui(); return;
    }
    if ((m = /^state (idle|scanning)$/.exec(line))) {
      becomeReady();
      if (m[1] === 'scanning' && !scanning) { scanning = true; pending = []; }
      if (m[1] === 'idle' && scanning && !pending.length) { scanning = false; schedule(); }
      ui(); return;
    }
    if (line === 'scan start') { becomeReady(); scanning = true; pending = []; ui(); return; }
    if ((m = /^scan done (\d+)$/.exec(line))) {
      clearTimeout(scanTimer);
      const count = Number(m[1]);
      const rows = pending.slice().sort((a, b) => b.rssi - a.rssi);
      last = { at: Date.now(), rows, lost: Math.max(0, count - rows.length) };
      fromBefore = false; save('scan', last);
      scanning = false; pending = []; error = '';
      logLine(`scan: ${rows.length} networks`);
      schedule(); ui(); render(); return;
    }
    if (line === 'scan failed') {
      clearTimeout(scanTimer);
      scanning = false; pending = []; error = 'The radio could not scan this time. Press Scan to try again.';
      schedule(); ui(); return;
    }
    if (line === 'scan busy') { becomeReady(); scanning = true; ui(); return; }
  }

  // ---------- drawing ----------
  function ui() {
    const can = open && ready && !flashing;
    $('app').classList.toggle('off', !can);
    $('btn-scan').disabled = !can || scanning;
    $('btn-scan').textContent = scanning ? 'Scanning…' : 'Scan';
    autoEl.disabled = !can;

    const hint = $('app-hint');
    let h = '', bad = false;
    if (!('serial' in navigator)) h = 'This browser has no Web Serial: open this page in Chrome or Edge on a computer.';
    else if (flashing) h = 'Flashing the board… the scanner comes back by itself when it is done.';
    else if (!open) h = 'Connect the board below to start scanning.';
    else if (!ready && noAnswer) { h = 'The board is not answering. Flash the Wi-Fi scanner firmware below; the scanner starts by itself after.'; bad = true; }
    else if (!ready) h = 'Talking to the board…';
    else if (error) { h = error; bad = true; }
    hint.hidden = !h; hint.textContent = h; hint.className = 'hint' + (bad ? ' bad' : '');

    const dot = $('state-dot'), st = $('state-text');
    dot.className = 'dot' + (scanning ? ' busy' : can ? ' ok' : '');
    st.textContent = scanning ? 'Scanning (~3 s)'
      : !can ? (open ? 'Waiting for the board' : 'Not connected')
      : auto && nextAt ? `Ready · next scan in ${Math.max(0, Math.ceil((nextAt - Date.now()) / 1000))} s`
      : 'Ready';

    const s = $('summary');
    if (!last) { s.textContent = 'No scan yet.'; }
    else {
      const n = last.rows.length, hidden = last.rows.filter((r) => !r.ssid).length;
      const t = new Date(last.at), when = t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const day = t.toDateString() === new Date().toDateString() ? '' : ' on ' + t.toLocaleDateString();
      s.innerHTML = '';
      const b = document.createElement('b'); b.textContent = `${n} network${n === 1 ? '' : 's'}`;
      s.append(b, `${hidden ? ` (${hidden} hidden)` : ''} · ${fromBefore ? 'last scan' : 'scanned'} ${when}${day}` +
        (last.lost ? ` · ${last.lost} line${last.lost === 1 ? '' : 's'} lost on the way` : '') +
        (fw ? ` · firmware ${fw.version} on ${fw.chip.toUpperCase()}` : ''));
    }
    onChange();
  }

  function render() {
    const rows = last ? last.rows : [];
    // channel chart, 1–13
    const counts = Array(14).fill(0);
    for (const r of rows) if (r.ch >= 1 && r.ch <= 13) counts[r.ch]++;
    const max = Math.max(1, ...counts);
    const chart = $('chart'); chart.innerHTML = '';
    for (let ch = 1; ch <= 13; ch++) {
      const col = document.createElement('div'); col.className = 'col' + ([1, 6, 11].includes(ch) ? ' main' : '');
      col.title = `Channel ${ch} (${mhz(ch)} MHz): ${counts[ch]} network${counts[ch] === 1 ? '' : 's'}`;
      const n = document.createElement('span'); n.className = 'n'; n.textContent = counts[ch] || '';
      const b = document.createElement('span'); b.className = 'b' + (counts[ch] ? '' : ' zero');
      b.style.height = counts[ch] ? `calc((100% - 34px) * ${counts[ch] / max})` : '3px';
      const c = document.createElement('span'); c.className = 'c'; c.textContent = ch;
      col.append(n, b, c); chart.append(col);
    }
    // the list, strongest first
    const ul = $('nets'); ul.innerHTML = '';
    if (!rows.length) {
      const li = document.createElement('li'); li.className = 'empty';
      li.textContent = last ? 'No networks heard. Move the board, or press Scan again.' : 'Press Scan to list the networks around the board.';
      ul.append(li); return;
    }
    for (const r of rows) ul.append(row(r));
  }

  function row(r) {
    const [short, full, weak] = sec(r.enc), lv = level(r.rssi);
    const li = document.createElement('li');
    const d = document.createElement('details'); d.open = expanded.has(r.bssid);
    d.ontoggle = () => { if (d.open) expanded.add(r.bssid); else expanded.delete(r.bssid); };
    const s = document.createElement('summary');
    const sig = document.createElement('span'); sig.className = `sig s${lv}`; sig.setAttribute('aria-label', `signal ${lv} of 4`);
    sig.innerHTML = '<i></i><i></i><i></i><i></i>';
    const name = document.createElement('span'); name.className = 'name' + (r.ssid ? '' : ' hidden');
    name.textContent = r.ssid || '(hidden)';
    const meta = document.createElement('span'); meta.className = 'meta';
    meta.textContent = `${r.rssi} dBm · ch ${r.ch}`;
    const pill = document.createElement('span'); pill.className = 'sec' + (weak ? ' weak' : ''); pill.textContent = short;
    s.append(sig, name, pill, meta);
    const dl = document.createElement('dl');
    const add = (k, v, code) => {
      const dt = document.createElement('dt'); dt.textContent = k;
      const dd = document.createElement('dd');
      if (code) { const c = document.createElement('code'); c.textContent = v; dd.append(c); } else dd.textContent = v;
      dl.append(dt, dd);
    };
    if (!r.ssid) add('Name', 'Not broadcast (hidden network)');
    add('BSSID', r.bssid, true);
    add('Signal', `${r.rssi} dBm · ${QUALITY[lv]}`);
    add('Channel', `${r.ch} · ${mhz(r.ch)} MHz`);
    add('Band', '2.4 GHz');
    add('Security', full);
    d.append(s, dl); li.append(d);
    return li;
  }

  render(); queueMicrotask(ui);   // after createScanner() has returned: onChange may read the caller's handle

  return {
    feed(text) {
      buf += text;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1);
        onLine(line);
      }
      if (buf.length > 4096) buf = buf.slice(-512);   // garbage with no newline (e.g. the ESP8266 ROM at 74880)
    },
    opened() { open = true; ready = false; buf = ''; ui(); probe(); },
    closed() {
      open = false; ready = false; scanning = false; pending = [];
      probeTimers.forEach(clearTimeout); clearTimeout(scanTimer); ui();
    },
    busy(b) { flashing = b; ui(); },
    get state() { return { open, ready, scanning, auto, rows: last ? last.rows : [] }; },
  };
}
