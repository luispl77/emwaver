// Packet: the Android app's Packet mode screen (ui/packetmode/PacketModeFragment.java + fragment_packet_mode.xml).
// The CC1101's own packet engine: Init RX / Init TX, modem (modulation, preamble, sync mode, sync word, data rate,
// deviation, Manchester), receive a payload, Copy → TX, send a payload, and the Tesla frame.
// Each modem control is applied when changed and read back, as the Android screen does.
// Payloads up to 14 bytes use the firmware's PKT_SEND / PKT_RECV; longer ones (the 37-byte Tesla frame) go through the
// FIFO register by register (TXFIFO/RXFIFO at 0x3F, up to 61 bytes), where the Android app cut them at 14.
import { PRESET, PKT_MAX, POWER_DBM, MOD, rssiDbm } from '../emw.js';

const R = { IOCFG0: 0x02, SYNC1: 0x04, SYNC0: 0x05, PKTLEN: 0x06, PKTCTRL1: 0x07, PKTCTRL0: 0x08, MDMCFG2: 0x12, MDMCFG1: 0x13,
  FIFO: 0x3f, LQI: 0x33, RSSI: 0x34, MARCSTATE: 0x35, TXBYTES: 0x3a, RXBYTES: 0x3b };
const S = { SIDLE: 0x36, SFTX: 0x3b, SFRX: 0x3a, SRX: 0x34, STX: 0x35 };
const FIFO_MAX = 61;
const TESLA_SYNC = 'CB8A';
const TESLA = ['32 CC CC CB 4D 2D 4A D3 4C AB 4B 15 96 65 99 99 96 9A 5A',
  '95 A6 99 56 96 2B 2C CB 33 33 2D 34 B5 2B 4D 32 AD 28'].join(' ').replace(/\s/g, '');   // 37 bytes, PacketModeFragment
const PREAMBLES = [2, 3, 4, 6, 8, 12, 16, 24];
const SYNC_MODES = ['No preamble/sync word', '15/16 bits', '16/16 bits', '30/32 bits', 'No preamble/sync + carrier sense above threshold',
  '15/16 + carrier sense above threshold', '16/16 + carrier sense above threshold', '30/32 + carrier sense above threshold'];
const MODS = [['ASK/OOK', MOD['ASK/OOK']], ['2-FSK', MOD['2-FSK']], ['GFSK', MOD.GFSK], ['4-FSK', MOD['4-FSK']], ['MSK', MOD.MSK]];
const MARC = { 0: 'SLEEP', 1: 'IDLE', 13: 'RX', 14: 'RX_END', 15: 'RX_RST', 17: 'RX overflow', 18: 'TX', 19: 'TX', 20: 'TX_END', 21: 'RXTX_SWITCH', 22: 'TX underflow' };
const DEFAULTS = { mhz: '433.92', mod: 3, preamble: 1, sync: 2, syncWord: TESLA_SYNC, drate: '2500', dev: '', manchester: false, tx: TESLA, power: 10 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cleanHex = (s) => String(s || '').replace(/[^0-9a-f]/gi, '').toUpperCase();
const toBytes = (s) => { const h = cleanHex(s); if (h.length % 2) return null; const out = []; for (let i = 0; i < h.length; i += 2) out.push(parseInt(h.slice(i, i + 2), 16)); return out; };
const spaced = (bytes) => Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');

export default {
  id: 'packet', title: 'Packet', icon: '▦',
  mount(section, ctx) {
    const { emw, esc } = ctx;
    const f = { ...DEFAULTS, ...ctx.saved('pk.form', {}) };
    const persist = () => ctx.save('pk.form', f);
    let rxList = ctx.saved('pk.rx', []);

    section.innerHTML = `
      <header class="vh"><h1>Packet</h1><p>Send and receive whole packets with the radio's packet engine: preamble, sync word, payload.</p></header>
      <div class="block">
        <h2>Mode</h2>
        <div class="grid2">
          <label class="f">Frequency<span class="unit"><input id="pk-mhz" inputmode="decimal" value="${esc(f.mhz)}"><em>MHz</em></span></label>
          <label class="f">TX power<select id="pk-power">${POWER_DBM.map((d) => `<option value="${d}"${d === f.power ? ' selected' : ''}>${d > 0 ? '+' : ''}${d} dBm</option>`).join('')}</select></label>
        </div>
        <div class="row">
          <button type="button" id="pk-initrx">Init RX</button>
          <button type="button" id="pk-inittx">Init TX</button>
          <span class="state" id="pk-marc"></span>
        </div>
        <div class="status" id="pk-mstatus"></div>
      </div>

      <div class="block">
        <h2>Modem</h2>
        <div class="grid2">
          <label class="f">Modulation<select id="pk-mod">${MODS.map(([n, v]) => `<option value="${v}">${n}</option>`).join('')}</select></label>
          <label class="f">Preamble<select id="pk-pre">${PREAMBLES.map((n, i) => `<option value="${i}">${n} bytes</option>`).join('')}</select></label>
          <label class="f">Sync mode<select id="pk-sync">${SYNC_MODES.map((n, i) => `<option value="${i}">${esc(n)}</option>`).join('')}</select></label>
          <label class="f">Sync word<span class="unit"><input id="pk-sw" maxlength="4" autocapitalize="characters" spellcheck="false" value="${esc(f.syncWord)}"><em>hex</em></span></label>
          <label class="f">Data rate<span class="unit"><input id="pk-drate" inputmode="numeric" value="${esc(f.drate)}"><em>bps</em></span></label>
          <label class="f">Deviation<span class="unit"><input id="pk-dev" inputmode="numeric" placeholder="unchanged" value="${esc(f.dev)}"><em>Hz</em></span></label>
        </div>
        <div class="set"><div><b>Manchester encoding</b><p>Each bit sent as a transition; halves the useful data rate.</p></div>
          <label class="switch"><input type="checkbox" id="pk-man" aria-label="Manchester encoding"><span></span></label></div>
        <div class="status" id="pk-dstatus"></div>
      </div>

      <div class="block">
        <h2>Receive</h2>
        <label class="f">RX payload · hex<textarea id="pk-rx" rows="2" spellcheck="false" placeholder="Nothing received yet"></textarea></label>
        <div class="row">
          <button type="button" id="pk-recv">Receive</button>
          <button type="button" class="primary" id="pk-listen">Listen</button>
          <button type="button" id="pk-copy">Copy → TX</button>
        </div>
        <div class="status" id="pk-rstatus"></div>
        <div id="pk-list" class="pk-list"></div>
        <div class="row" id="pk-listbar" hidden><button type="button" class="small" id="pk-clear">Clear list</button><button type="button" class="small" id="pk-export">Export</button></div>
      </div>

      <div class="block">
        <h2>Transmit</h2>
        <label class="f">TX payload · hex, no preamble or sync <small id="pk-len"></small><textarea id="pk-tx" rows="3" spellcheck="false" placeholder="A9 3C 00 1F …"></textarea></label>
        <div class="row">
          <button type="button" class="primary" id="pk-send">Send</button>
          <button type="button" id="pk-tesla">Send Tesla frame</button>
          <button type="button" class="small" id="pk-txreset">Tesla payload</button>
        </div>
        <p class="note">Send uses the modem settings above. Send Tesla frame first sets ASK, 3 preamble bytes, 16/16 sync and no Manchester, as the original app does. A pasted full capture (AA AA AA, sync word, payload) is split: its sync word is used and the rest is sent.</p>
        <div class="status" id="pk-tstatus"></div>
      </div>`;
    const $ = (id) => section.querySelector('#' + id);
    $('pk-mod').value = String(f.mod); $('pk-pre').value = String(f.preamble); $('pk-sync').value = String(f.sync); $('pk-man').checked = !!f.manchester;
    $('pk-tx').value = spaced(toBytes(f.tx) || []);
    const st = (id, m, c) => ctx.status($(id), m, c);

    // ---- radio access, refusing politely when it cannot happen now
    function cannot() {
      if (!emw.ready) return 'Plug in your EMWaver first.';
      const l = ctx.locked(); if (l && l.owner !== 'packet') return `The board is busy (${l.label}). Stop that first.`;
      return '';
    }
    async function rmw(addr, mask, value) {   // read-modify-write with read-back, as the Android helpers
      const cur = await emw.ccRead(addr), next = (cur & ~mask) | (value & mask);
      await emw.ccWrite(addr, next);
      return (await emw.ccRead(addr)) === next;
    }
    const setSyncMode = (i) => rmw(R.MDMCFG2, 0x07, i);
    const setManchester = (on) => rmw(R.MDMCFG2, 0x08, on ? 0x08 : 0);
    const setPreamble = (i) => rmw(R.MDMCFG1, 0x70, i << 4);
    async function setSyncWord(hex) {
      const b = toBytes(hex); if (!b || b.length !== 2) throw new Error('The sync word is 4 hex digits, e.g. CB8A.');
      await emw.ccWrite(R.SYNC1, b[0]); await emw.ccWrite(R.SYNC0, b[1]);
      return (await emw.ccRead(R.SYNC1)) === b[0] && (await emw.ccRead(R.SYNC0)) === b[1];
    }
    function readMhz() {
      const v = Number(String($('pk-mhz').value).replace(',', '.'));
      const ok = Number.isFinite(v) && ((v >= 300 && v <= 348) || (v >= 387 && v <= 464) || (v >= 779 && v <= 928));
      $('pk-mhz').classList.toggle('err', !ok);
      if (!ok) throw new Error('Frequency: 300–348, 387–464 or 779–928 MHz.');
      return v;
    }
    function readInt(id, lo, hi, what) {
      const t = $(id).value.trim(); if (!t) return null;
      const v = Number(t), ok = Number.isInteger(v) && v >= lo && v <= hi;
      $(id).classList.toggle('err', !ok);
      if (!ok) throw new Error(`${what}: a whole number from ${lo} to ${hi}.`);
      return v;
    }
    const readDrate = () => readInt('pk-drate', 600, 500000, 'Data rate');
    const readDev = () => readInt('pk-dev', 1587, 380859, 'Deviation');
    async function marc() {
      try { const m = (await emw.ccRead(R.MARCSTATE)) & 0x1f; $('pk-marc').innerHTML = `Radio: <b>${esc(MARC[m] || '0x' + m.toString(16))}</b>`; return m; }
      catch { $('pk-marc').textContent = ''; return -1; }
    }

    // The form -> the radio, after the packet preset (which sets 433.92 MHz, 100 kbps, ASK, +10 dBm and the packet
    // registers on the device; so every override comes after it, never before).
    async function init(rx) {
      const why = cannot(); if (why) { st('pk-mstatus', why, 'warn'); return false; }
      let mhz, drate, dev;
      try { mhz = readMhz(); drate = readDrate(); dev = readDev(); } catch (e) { st('pk-mstatus', e.message, 'bad'); return false; }
      const tx = toBytes($('pk-tx').value) || [];
      try {
        st('pk-mstatus', rx ? 'Setting up receive…' : 'Setting up transmit…', 'warn');
        await emw.preset(PRESET.PKT_TX);
        await emw.ccWrite(R.PKTCTRL0, 0x00);                         // fixed length, no CRC, no whitening
        await emw.ccWrite(R.PKTLEN, Math.min(FIFO_MAX, tx.length || 37));
        await emw.setFrequency(Math.round(mhz * 1e6));
        if (drate) await emw.setDataRate(drate);
        await emw.setModulation(Number($('pk-mod').value));
        await emw.setPowerIndex(POWER_DBM.indexOf(Number($('pk-power').value)));
        if (dev) await emw.setDeviation(dev);
        await setSyncWord($('pk-sw').value);
        await setPreamble(Number($('pk-pre').value));
        await setSyncMode(Number($('pk-sync').value));
        await setManchester($('pk-man').checked);
        await emw.ccStrobe(S.SIDLE); await emw.ccStrobe(S.SFTX);
        if (rx) { await emw.ccStrobe(S.SFRX); await emw.ccStrobe(S.SRX); }
        const m = await marc();
        ctx.log(`packet: init ${rx ? 'RX' : 'TX'} ${mhz} MHz ${drate || ''} bps sync ${cleanHex($('pk-sw').value)} len ${Math.min(FIFO_MAX, tx.length || 37)}`);
        st('pk-mstatus', rx ? (m === 13 ? `Listening on ${mhz} MHz.` : `Set up for receive on ${mhz} MHz (radio ${MARC[m] || m}).`) : `Ready to send on ${mhz} MHz.`, 'ok');
        return true;
      } catch (e) { st('pk-mstatus', 'Could not set up the radio: ' + ctx.errText(e), 'bad'); return false; }
    }
    $('pk-initrx').onclick = () => init(true);
    $('pk-inittx').onclick = () => init(false);

    // ---- modem controls: applied on change, read back
    async function apply(label, fn) {
      const why = cannot(); if (why) { st('pk-dstatus', why, 'warn'); return; }
      try { const ok = await fn(); st('pk-dstatus', ok === false ? `${label}: the radio did not keep the value.` : `${label} set.`, ok === false ? 'bad' : 'ok'); ctx.log('packet: ' + label); }
      catch (e) { st('pk-dstatus', `${label}: ${ctx.errText(e)}`, 'bad'); }
    }
    $('pk-mod').onchange = () => { f.mod = Number($('pk-mod').value); persist(); apply(`Modulation ${$('pk-mod').selectedOptions[0].text}`, () => emw.setModulation(f.mod)); };
    $('pk-power').onchange = () => { f.power = Number($('pk-power').value); persist(); apply(`TX power ${f.power} dBm`, () => emw.setPowerIndex(POWER_DBM.indexOf(f.power))); };
    $('pk-pre').onchange = () => { f.preamble = Number($('pk-pre').value); persist(); apply(`Preamble ${PREAMBLES[f.preamble]} bytes`, () => setPreamble(f.preamble)); };
    $('pk-sync').onchange = () => { f.sync = Number($('pk-sync').value); persist(); apply(`Sync mode “${SYNC_MODES[f.sync]}”`, () => setSyncMode(f.sync)); };
    $('pk-man').onchange = () => { f.manchester = $('pk-man').checked; persist(); apply(`Manchester ${f.manchester ? 'on' : 'off'}`, () => setManchester(f.manchester)); };
    const onCommit = (id, fn) => { const el = $(id); el.addEventListener('change', fn); el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); el.blur(); } }); };
    onCommit('pk-sw', () => {
      const h = cleanHex($('pk-sw').value); $('pk-sw').value = h; const ok = h.length === 4; $('pk-sw').classList.toggle('err', !ok);
      if (!ok) { st('pk-dstatus', 'The sync word is 4 hex digits, e.g. CB8A.', 'bad'); return; }
      f.syncWord = h; persist(); apply(`Sync word ${h}`, () => setSyncWord(h));
    });
    onCommit('pk-drate', () => { let v; try { v = readDrate(); } catch (e) { st('pk-dstatus', e.message, 'bad'); return; } f.drate = $('pk-drate').value.trim(); persist(); if (v) apply(`Data rate ${v} bps`, () => emw.setDataRate(v)); });
    onCommit('pk-dev', () => { let v; try { v = readDev(); } catch (e) { st('pk-dstatus', e.message, 'bad'); return; } f.dev = $('pk-dev').value.trim(); persist(); if (v) apply(`Deviation ${v} Hz`, () => emw.setDeviation(v)); });
    onCommit('pk-mhz', () => { let v; try { v = readMhz(); } catch (e) { st('pk-mstatus', e.message, 'bad'); return; } f.mhz = String(v); persist(); apply(`Frequency ${v} MHz`, () => emw.setFrequency(Math.round(v * 1e6))); });

    // ---- receive
    async function receiveOnce() {
      const len = await emw.ccRead(R.PKTLEN);
      if (len <= PKT_MAX) return emw.packetReceive();
      // Longer than the firmware's 14 bytes: wait for the whole packet in the FIFO, read it byte by byte.
      const rxb = await emw.ccRead(R.RXBYTES);
      if (rxb & 0x80) { await emw.ccStrobe(S.SIDLE); await emw.ccStrobe(S.SFRX); await emw.ccStrobe(S.SRX); return null; }
      if ((rxb & 0x7f) < len) return null;
      const data = [];
      for (let i = 0; i < len; i++) data.push(await emw.ccRead(R.FIFO));
      const rssi = rssiDbm(await emw.ccRead(R.RSSI)), lqi = await emw.ccRead(R.LQI);
      await emw.ccStrobe(S.SFRX); await emw.ccStrobe(S.SRX);
      return { data, rssi, lqi: lqi & 0x7f, crcOk: !!(lqi & 0x80) };
    }
    function got(p) {
      $('pk-rx').value = spaced(p.data);
      rxList.unshift({ t: Date.now(), hex: cleanHex(spaced(p.data)), rssi: p.rssi, lqi: p.lqi });
      if (rxList.length > 100) rxList.length = 100;
      ctx.save('pk.rx', rxList); renderList();
      ctx.log(`packet: received ${p.data.length} bytes, RSSI ${p.rssi} dBm: ${spaced(p.data)}`);
    }
    $('pk-recv').onclick = async () => {
      const why = cannot(); if (why) { st('pk-rstatus', why, 'warn'); return; }
      try {
        const p = await receiveOnce();
        if (!p) { st('pk-rstatus', 'No data in the FIFO. Press Init RX, let the transmitter send, then Receive (or Listen).', 'warn'); return; }
        got(p); st('pk-rstatus', `Received ${p.data.length} bytes · RSSI ${p.rssi} dBm · LQI ${p.lqi}.`, 'ok');
      } catch (e) { st('pk-rstatus', 'Receive failed: ' + ctx.errText(e), 'bad'); }
    };
    let listening = false;
    async function listen() {
      if (listening) { listening = false; return; }
      const why = cannot(); if (why) { st('pk-rstatus', why, 'warn'); return; }
      if (!ctx.lock('packet', 'Listening for packets')) { st('pk-rstatus', `The board is busy (${ctx.locked().label}).`, 'warn'); return; }
      listening = true; ui();
      if (await marc() !== 13 && !(await init(true))) { listening = false; ctx.unlock('packet'); ui(); return; }
      st('pk-rstatus', 'Listening… packets show up below as they arrive.', 'ok');
      let n = 0;
      try {
        while (listening && emw.ready) {
          const p = await receiveOnce();
          if (p) { n++; got(p); st('pk-rstatus', `Listening… ${n} packet${n === 1 ? '' : 's'} so far; last ${p.data.length} bytes at ${p.rssi} dBm.`, 'ok'); }
          await sleep(Math.max(50, ctx.settings.refreshMs || 100));
        }
      } catch (e) { st('pk-rstatus', 'Listening stopped: ' + ctx.errText(e), 'bad'); }
      listening = false; ctx.unlock('packet'); ui();
      if (!emw.ready) st('pk-rstatus', 'Listening stopped: the board went away.', 'warn');
      else if ($('pk-rstatus').className.indexOf('bad') < 0) st('pk-rstatus', `Stopped. ${n} packet${n === 1 ? '' : 's'} received.`, '');
    }
    $('pk-listen').onclick = listen;
    $('pk-copy').onclick = () => { const b = toBytes($('pk-rx').value); if (!b || !b.length) { st('pk-rstatus', 'Nothing to copy yet.', 'warn'); return; } $('pk-tx').value = spaced(b); txChanged(); st('pk-tstatus', `Copied ${b.length} bytes to TX.`, 'ok'); };
    function renderList() {
      $('pk-listbar').hidden = !rxList.length;
      $('pk-list').innerHTML = rxList.map((p, i) => `<button type="button" class="pk-item" data-i="${i}">
        <span class="pk-t">${new Date(p.t).toLocaleTimeString()}</span><code>${esc(spaced(toBytes(p.hex) || []))}</code>
        <span class="pk-m">${(p.hex.length / 2)} B · ${p.rssi} dBm · LQI ${p.lqi}</span></button>`).join('');
    }
    $('pk-list').onclick = (e) => { const b = e.target.closest('.pk-item'); if (!b) return; const p = rxList[Number(b.dataset.i)]; $('pk-rx').value = spaced(toBytes(p.hex)); };
    $('pk-clear').onclick = () => { rxList = []; ctx.save('pk.rx', rxList); renderList(); };
    $('pk-export').onclick = () => ctx.download('emwaver-packets.csv', 'time,hex,rssi_dbm,lqi\n' + rxList.map((p) => `${new Date(p.t).toISOString()},${p.hex},${p.rssi},${p.lqi}`).join('\n') + '\n');

    // ---- transmit
    function txChanged() {
      const h = cleanHex($('pk-tx').value), b = toBytes($('pk-tx').value);
      $('pk-tx').classList.toggle('err', h.length % 2 === 1 || (b && b.length > FIFO_MAX));
      $('pk-len').textContent = h ? (b ? `${b.length} byte${b.length === 1 ? '' : 's'}${b.length > FIFO_MAX ? ` (at most ${FIFO_MAX})` : ''}` : 'odd number of hex digits') : '';
      f.tx = h; persist();
    }
    $('pk-tx').addEventListener('input', txChanged);
    $('pk-tx').addEventListener('blur', () => { const b = toBytes($('pk-tx').value); if (b) $('pk-tx').value = spaced(b); });
    $('pk-txreset').onclick = () => { $('pk-tx').value = spaced(toBytes(TESLA)); txChanged(); };

    async function sendBytes(bytes) {
      if (bytes.length <= PKT_MAX) { await emw.packetSend(bytes); return; }
      // Longer than PKT_SEND takes: fill the TX FIFO ourselves (fixed length = the payload), then STX and wait for IDLE.
      await emw.ccStrobe(S.SIDLE); await emw.ccStrobe(S.SFTX);
      await emw.ccWrite(R.PKTCTRL0, 0x00);
      await emw.ccWrite(R.PKTLEN, bytes.length);
      for (const b of bytes) await emw.ccWrite(R.FIFO, b);
      await emw.ccStrobe(S.STX);
      const t0 = performance.now();
      while (performance.now() - t0 < 4000) {
        if (((await emw.ccRead(R.MARCSTATE)) & 0x1f) === 1) return;
        await sleep(10);
      }
      await emw.ccStrobe(S.SIDLE); await emw.ccStrobe(S.SFTX);
      throw new Error('The radio did not finish sending (still busy after 4 s).');
    }
    async function send({ tesla = false } = {}) {
      const why = cannot(); if (why) { st('pk-tstatus', why, 'warn'); return; }
      let bytes = toBytes($('pk-tx').value);
      if (bytes === null) { st('pk-tstatus', 'TX payload: an even number of hex digits.', 'bad'); return; }
      if (!bytes.length) { if (!tesla) { st('pk-tstatus', 'Type a payload to send.', 'warn'); return; } bytes = toBytes(TESLA); }
      let sync = cleanHex($('pk-sw').value);
      if (bytes.length >= 5 && bytes[0] === 0xaa && bytes[1] === 0xaa && bytes[2] === 0xaa) {   // a full capture: preamble + sync + payload
        sync = spaced(bytes.slice(3, 5)).replace(/ /g, ''); bytes = bytes.slice(5);
      }
      if (bytes.length > FIFO_MAX) { st('pk-tstatus', `At most ${FIFO_MAX} bytes per packet (this is ${bytes.length}).`, 'bad'); return; }
      if (!ctx.lock('packet', 'Sending a packet')) { st('pk-tstatus', `The board is busy (${ctx.locked().label}).`, 'warn'); return; }
      const wasListening = listening; listening = false;
      busyTx = true; ui();
      try {
        if (tesla) {
          // The original app's Tesla button: a known baseline, then the form's data rate and sync word.
          $('pk-mod').value = String(MOD['ASK/OOK']); $('pk-pre').value = '1'; $('pk-sync').value = '2'; $('pk-man').checked = false;
          Object.assign(f, { mod: MOD['ASK/OOK'], preamble: 1, sync: 2, manchester: false }); persist();
          if (!$('pk-drate').value.trim()) $('pk-drate').value = '2500';
          if (!(await init(false))) throw new Error('the radio could not be set up');
        } else if (await marc() !== 1 || !txReady) {
          if (!(await init(false))) throw new Error('the radio could not be set up');
        }
        txReady = true;
        if (sync !== cleanHex($('pk-sw').value)) { await setSyncWord(sync); $('pk-sw').value = sync; }
        st('pk-tstatus', `Sending ${bytes.length} bytes…`, 'warn');
        await sendBytes(bytes);
        await marc();
        st('pk-tstatus', `Sent ${bytes.length} bytes${tesla ? ' (Tesla frame)' : ''} on ${f.mhz} MHz.`, 'ok');
        ctx.log(`packet: sent ${bytes.length} bytes sync ${sync}: ${spaced(bytes)}`);
      } catch (e) { st('pk-tstatus', 'Send failed: ' + ctx.errText(e), 'bad'); ctx.log('packet: send failed: ' + ctx.errText(e)); }
      busyTx = false; ctx.unlock('packet'); ui();
      if (wasListening) { st('pk-rstatus', 'Listening stopped to send. Press Listen to go on.', 'warn'); }
    }
    let busyTx = false, txReady = false;
    $('pk-send').onclick = () => send();
    $('pk-tesla').onclick = () => send({ tesla: true });

    function ui() {
      const off = !emw.ready;
      for (const id of ['pk-initrx', 'pk-inittx', 'pk-recv', 'pk-send', 'pk-tesla']) $(id).disabled = off || busyTx || (listening && id !== 'pk-send');
      $('pk-listen').disabled = off && !listening;
      $('pk-listen').textContent = listening ? 'Stop' : 'Listen';
      $('pk-listen').classList.toggle('stop', listening);
    }
    txChanged(); renderList(); ui();
    return {
      conn(s) { if (s !== 'ready') { listening = false; txReady = false; $('pk-marc').textContent = ''; } ui(); },
      show() { ui(); if (emw.ready && !ctx.locked()) marc(); },
      hide() { /* listening goes on in the background; the nav shows its dot */ },
    };
  },
};
