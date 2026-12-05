// Radio: the nRF24L01+ itself. Module (find it: INIT, how it sits on CN1), Channel and address (channel, data rate, power, address:
// both boards set the same), Send (one packet, acknowledged or not), Receive (Listen holds CE high and polls the RX
// FIFO), Registers (read every register, write one and read it back). All bytes are built in nrf24.js.
import { REGS, REG, RATES, POWERS, PAYLOAD_MAX, mhz, hex, parseHex } from '../nrf24.js';

const CN1 = [['GND', 1, 'GND'], ['VCC', 2, '3.3V'], ['CE', 3, 'PB6'], ['CSN', 4, 'PA14'], ['SCK', 5, 'SCK'], ['MOSI', 6, 'MOSI'],
  ['MISO', 7, 'MISO'], ['IRQ', 8, 'PB7']];
const LINK0 = { channel: 76, rate: '1M', power: 3, address: 'E7 E7 E7 E7 E7' };
const printable = (b) => Array.from(b, (x) => (x >= 0x20 && x < 0x7f ? String.fromCharCode(x) : '·')).join('');

export default {
  id: 'radio', title: 'Radio',
  mount(section, ctx) {
    const { nrf, emw, esc } = ctx;
    const link = { ...LINK0, ...ctx.saved('link', {}) };
    let rx = ctx.saved('rx', []);
    section.classList.add('ra');
    section.innerHTML = `
<header class="vh"><h1>Radio</h1></header>

<div class="block">
  <h2>Module <span class="chip" id="ra-chip">Not checked</span></h2>
  <p class="note">An nRF24L01+ module plugs straight onto CN1, pin 1 (GND) on pin 1. 3.3 V only.</p>
  <dl class="kv ra-pins">${CN1.map(([n, p, s]) => `<dt>${n}</dt><dd>CN1 pin ${p}${s !== n && s !== 'GND' ? ` · ${s}` : ''}${n === 'IRQ' ? ' <span class="dim">(not used: the firmware polls)</span>' : ''}</dd>`).join('')}</dl>
  <div class="row">
    <button type="button" class="primary" id="ra-init" title="Probes the nRF24 on CSN PA14 and CE PB6 (writes SETUP_AW and reads it back)">Find module</button>
  </div>
  <p class="status" id="ra-mstatus"></p>
</div>

<div class="block">
  <h2>Channel and address</h2>
  <p class="note">Two EMWavers talk when both use the same channel, data rate and address.</p>
  <div class="grid2">
    <label class="f" title="RF_CH: 2400 + n MHz">Channel <span class="unit"><input id="ra-ch" inputmode="numeric" autocomplete="off" aria-label="Channel"><em id="ra-mhz">MHz</em></span></label>
    <label class="f" title="RX_ADDR_P0 and TX_ADDR, 5 bytes">Address <input id="ra-addr" class="mono" autocomplete="off" spellcheck="false" aria-label="Address"></label>
    <label class="f" title="RF_SETUP data rate. 250 kbps reaches furthest.">Data rate <select id="ra-rate" aria-label="Data rate">${RATES.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>
    <label class="f" title="RF_SETUP output power">Power <select id="ra-pow" aria-label="Power">${POWERS.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>
  </div>
  <div class="row">
    <button type="button" class="primary" id="ra-apply" title="Writes CONFIG, RF_CH, RF_SETUP, the address, auto-acknowledge on pipe 0 and dynamic payloads">Set up the radio</button>
  </div>
  <p class="status" id="ra-lstatus"></p>
</div>

<div class="block">
  <h2>Send</h2>
  <div class="row">
    <input id="ra-msg" class="grow" autocomplete="off" spellcheck="false" maxlength="64" aria-label="Payload" placeholder="Hello">
    <label class="inline" title="Type the payload as hex bytes (01 02 AB …)"><input type="checkbox" id="ra-hex">Hex</label>
    <button type="button" class="primary" id="ra-send">Send</button>
  </div>
  <p class="hint" id="ra-shint"></p>
  <p class="status" id="ra-sstatus"></p>
</div>

<div class="block">
  <h2>Receive <span class="chip" id="ra-lchip">Off</span></h2>
  <div class="row">
    <button type="button" id="ra-listen" title="Holds CE high in receive mode and polls the RX FIFO">Listen</button>
    <button type="button" class="small" id="ra-rxclear">Clear</button>
  </div>
  <div class="ra-rx" id="ra-rx"></div>
  <p class="status" id="ra-rstatus"></p>
</div>

<div class="block">
  <h2>Registers</h2>
  <div class="row">
    <button type="button" id="ra-read">Read all</button>
  </div>
  <div class="ra-regs" id="ra-regs"></div>
  <div class="row ra-wr">
    <select id="ra-reg" aria-label="Register">${REGS.filter(([a]) => a !== REG.RPD && a !== REG.OBSERVE_TX && a !== REG.FIFO_STATUS).map(([a, n, w]) => `<option value="${a}" data-w="${w}">${n} (0x${a.toString(16).padStart(2, '0').toUpperCase()})</option>`).join('')}</select>
    <input id="ra-val" class="mono" autocomplete="off" spellcheck="false" aria-label="Value (hex)" placeholder="hex">
    <button type="button" id="ra-write">Write</button>
  </div>
  <p class="status" id="ra-gstatus"></p>
</div>`;

    const $ = (id) => section.querySelector('#' + id);
    const st = (id) => (m, c = '') => ctx.status($(id), m, c);
    const mstatus = st('ra-mstatus'), lstatus = st('ra-lstatus'), sstatus = st('ra-sstatus'), rstatus = st('ra-rstatus'), gstatus = st('ra-gstatus');
    let busy = false, regs = null, pollGen = 0, visible = false;

    // ---- link fields
    function linkUi() {
      $('ra-ch').value = String(link.channel); $('ra-addr').value = link.address; $('ra-rate').value = link.rate; $('ra-pow').value = String(link.power);
      $('ra-mhz').textContent = `${mhz(Number(link.channel) || 0)} MHz`;
    }
    function readLink() {
      const ch = Number($('ra-ch').value), addr = parseHex($('ra-addr').value);
      const okCh = Number.isInteger(ch) && ch >= 0 && ch <= 125, okAddr = !!addr && addr.length === 5;
      $('ra-ch').classList.toggle('err', !okCh); $('ra-addr').classList.toggle('err', !okAddr);
      if (okCh) $('ra-mhz').textContent = `${mhz(ch)} MHz`;
      if (!okCh || !okAddr) return null;
      return { channel: ch, rate: $('ra-rate').value, power: Number($('ra-pow').value), address: hex(addr), bytes: addr };
    }
    ['ra-ch', 'ra-addr', 'ra-rate', 'ra-pow'].forEach((id) => $(id).addEventListener('input', () => {
      const l = readLink(); if (l) { Object.assign(link, { channel: l.channel, rate: l.rate, power: l.power, address: l.address }); ctx.save('link', link); }
      ui();
    }));

    function payload() {
      const raw = $('ra-msg').value;
      if (!raw) return { bytes: null, why: '' };
      const b = $('ra-hex').checked ? parseHex(raw) : Array.from(new TextEncoder().encode(raw));
      if (!b) return { bytes: null, why: 'Hex bytes, two digits each (01 02 AB).' };
      if (b.length > PAYLOAD_MAX) return { bytes: null, why: `${b.length} bytes: at most ${PAYLOAD_MAX} per packet here.` };
      return { bytes: b, why: '' };
    }

    function ui() {
      const ok = ctx.nrfReady(), lk = ctx.locked(), other = lk && lk.owner !== 'radio' ? lk : null, idle = ok && !busy && !other;
      const f = nrf.found, chip = $('ra-chip');
      chip.textContent = f ? 'Found' : f === false ? 'No module found' : 'Not checked';
      chip.className = 'chip ' + (f ? 'ok' : f === false ? 'bad' : '');
      $('ra-init').textContent = f ? 'Find again' : 'Find module';
      $('ra-init').disabled = !idle || nrf.listening;
      const l = readLink(), p = payload();
      $('ra-apply').disabled = !idle || !l;
      $('ra-send').disabled = !idle || !p.bytes || nrf.listening;
      $('ra-shint').textContent = p.why || (nrf.listening ? 'Stop listening to send.' : `Up to ${PAYLOAD_MAX} bytes, to the address above. Send only to devices you own.`);
      $('ra-shint').className = 'hint' + (p.why ? ' warn' : '');
      $('ra-listen').textContent = nrf.listening ? 'Stop' : 'Listen';
      $('ra-listen').className = nrf.listening ? 'primary stop' : '';
      $('ra-listen').disabled = !ok || !!other || (busy && !nrf.listening);
      $('ra-lchip').textContent = nrf.listening ? `Listening on ${link.channel}` : 'Off';
      $('ra-lchip').className = 'chip ' + (nrf.listening ? 'ok' : '');
      $('ra-read').disabled = !idle || nrf.listening;
      $('ra-write').disabled = !idle || nrf.listening || !parseHex($('ra-val').value);
      if (other) mstatus(`The board is busy (${other.label}). Stop that first.`, 'warn');
    }

    async function job(fn) {
      busy = true; ui();
      try { await fn(); } finally { busy = false; ui(); }
    }

    // ---- module
    $('ra-init').onclick = () => job(async () => {
      mstatus('Looking for the nRF24…', 'warn');
      try {
        const s = await nrf.init();
        mstatus(`nRF24 found (STATUS 0x${hex([s])}). It is powered down until you set up the radio or scan.`, 'ok');
        ctx.log(`nrf24: init: status 0x${hex([s])}`);
      } catch (e) {
        mstatus(nrf.found === false ? 'No nRF24 module answered. Check that it sits fully on CN1, pin 1 (GND) to pin 1.' : 'Could not ask the board: ' + ctx.errText(e), 'bad');
        ctx.log('nrf24: init failed: ' + ctx.errText(e));
      }
    });

    // ---- link
    $('ra-apply').onclick = () => job(async () => {
      const l = readLink(); if (!l) return;
      try {
        await nrf.setup({ channel: l.channel, rate: l.rate, power: l.power, address: l.bytes });
        lstatus(`Set: channel ${l.channel} (${mhz(l.channel)} MHz), ${RATES.find((r) => r[0] === l.rate)[1]}, ${POWERS[l.power][1]}, address ${l.address}.`, 'ok');
        ctx.log(`nrf24: setup ch ${l.channel} ${l.rate} pwr ${l.power} addr ${l.address}`);
        if (regs) await readRegs();
      } catch (e) { lstatus('Could not set up the radio: ' + ctx.errText(e), 'bad'); }
    });

    // ---- send
    $('ra-msg').addEventListener('input', ui); $('ra-hex').addEventListener('change', ui);
    $('ra-msg').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !$('ra-send').disabled) { e.preventDefault(); $('ra-send').click(); } });
    $('ra-send').onclick = () => job(async () => {
      const p = payload(); if (!p.bytes) return;
      sstatus('Sending…', 'warn');
      try {
        const r = await nrf.send(p.bytes);
        if (r.acked) sstatus(`Sent ${p.bytes.length} bytes and acknowledged${r.retries ? ` after ${r.retries} ${r.retries === 1 ? 'retry' : 'retries'}` : ''}.`, 'ok');
        else sstatus(r.noAck ? 'Sent, but no board acknowledged it: is the other EMWaver listening on the same channel, data rate and address?'
          : 'The radio did not finish sending: set up the radio first.', 'bad');
        ctx.log(`nrf24: send ${hex(p.bytes)}: ${r.acked ? 'ack' : r.noAck ? 'no ack' : 'not sent'}`);
      } catch (e) { sstatus('Could not send: ' + ctx.errText(e), 'bad'); }
    });

    // ---- receive
    function rxUi() {
      $('ra-rx').innerHTML = rx.length ? rx.slice(-50).reverse().map((r) => `<div class="ra-pkt"><span class="t">${esc(r.t)}</span><code>${esc(r.hex)}</code><span class="as">${esc(r.text)}</span></div>`).join('')
        : '<p class="note">Nothing received yet.</p>';
    }
    async function pollLoop(gen) {
      while (gen === pollGen && nrf.listening && ctx.nrfReady()) {
        try {
          const got = await nrf.poll();
          for (const g of got) {
            rx.push({ t: new Date().toTimeString().slice(0, 8), hex: hex(g.bytes) + (g.width > g.bytes.length ? ` (+${g.width - g.bytes.length})` : ''), text: printable(g.bytes) });
            ctx.log(`nrf24: received ${hex(g.bytes)}`);
          }
          if (got.length) { if (rx.length > 200) rx = rx.slice(-100); ctx.save('rx', rx); rxUi(); rstatus(`${rx.length} packet${rx.length === 1 ? '' : 's'}.`, 'ok'); }
        } catch (e) { rstatus('Listening stopped: ' + ctx.errText(e), 'bad'); break; }
        await new Promise((r) => setTimeout(r, 150));
      }
    }
    async function stopListen() {
      pollGen++;
      try { await nrf.stopListening(); } catch {}
      ctx.unlock('radio'); ui();
    }
    $('ra-listen').onclick = async () => {
      if (nrf.listening) { await stopListen(); rstatus('Stopped listening.'); return; }
      if (!ctx.lock('radio', 'Listening on 2.4 GHz')) return;
      try {
        await nrf.listen();
        rstatus(`Listening on channel ${link.channel} (${mhz(link.channel)} MHz). Use Set up the radio first if you changed the link.`, 'ok');
        ctx.log('nrf24: listen');
        pollLoop(++pollGen);
      } catch (e) { ctx.unlock('radio'); rstatus('Could not listen: ' + ctx.errText(e), 'bad'); }
      ui();
    };
    $('ra-rxclear').onclick = () => { rx = []; ctx.save('rx', rx); rxUi(); rstatus(''); };
    // A page that goes away while listening: put CE low (one frame, no answer awaited).
    addEventListener('pagehide', () => { if (nrf.listening) { try { emw.sendFrame([0xa0, 0x02, 0x00], null); } catch {} } });

    // ---- registers
    function regsUi() {
      if (!regs) { $('ra-regs').innerHTML = ''; return; }
      $('ra-regs').innerHTML = `<table class="ra-tab"><thead><tr><th>Reg</th><th>Name</th><th>Value</th><th class="what">What it does</th></tr></thead><tbody>${
        regs.map((r) => { const d = REGS.find((x) => x[0] === r.addr); return `<tr data-a="${r.addr}"><td class="n">${hex([r.addr])}</td><td>${esc(r.name)}</td><td class="v">${hex(r.bytes)}</td><td class="what">${esc(d[3])}</td></tr>`; }).join('')
      }</tbody></table>`;
      $('ra-regs').querySelectorAll('tr[data-a]').forEach((tr) => { tr.onclick = () => {
        const a = Number(tr.dataset.a); if (![...$('ra-reg').options].some((o) => Number(o.value) === a)) return;
        $('ra-reg').value = String(a); $('ra-val').value = tr.querySelector('.v').textContent; ui();
      }; });
    }
    async function readRegs() { regs = await nrf.readAll(); ctx.save('regs', regs.map((r) => ({ ...r, bytes: Array.from(r.bytes) }))); regsUi(); }
    $('ra-read').onclick = () => job(async () => {
      gstatus('Reading…', 'warn');
      try { await readRegs(); gstatus(`Read ${regs.length} registers.`, 'ok'); ctx.log('nrf24: read registers'); }
      catch (e) { gstatus('Could not read: ' + ctx.errText(e), 'bad'); }
    });
    $('ra-val').addEventListener('input', ui);
    $('ra-write').onclick = () => job(async () => {
      const a = Number($('ra-reg').value), w = Number($('ra-reg').selectedOptions[0].dataset.w), v = parseHex($('ra-val').value);
      const name = REGS.find((x) => x[0] === a)[1];
      if (!v || v.length !== w) { gstatus(`${name} takes ${w} byte${w > 1 ? 's' : ''}.`, 'bad'); return; }
      try {
        await nrf.writeReg(a, v);
        const back = await nrf.readReg(a, w), same = hex(back) === hex(v);
        gstatus(same ? `Wrote ${name} = ${hex(v)}, read back the same.` : `Wrote ${name} = ${hex(v)}, read back ${hex(back)} (some bits are read-only or reserved).`, same ? 'ok' : 'warn');
        ctx.log(`nrf24: write ${name} ${hex(v)} -> ${hex(back)}`);
        if (regs) { const r = regs.find((x) => x.addr === a); if (r) r.bytes = back; regsUi(); }
      } catch (e) { gstatus('Could not write: ' + ctx.errText(e), 'bad'); }
    });

    const kept = ctx.saved('regs', null);
    if (Array.isArray(kept)) { regs = kept.map((r) => ({ ...r, bytes: Uint8Array.from(r.bytes) })); }
    nrf.addEventListener('change', ui);
    ctx.on('lock', ui);
    linkUi(); rxUi(); regsUi(); ui();
    return {
      show(arg) {
        visible = true;
        if (arg && Number.isInteger(arg.channel)) { link.channel = arg.channel; ctx.save('link', link); linkUi(); lstatus(`Channel ${arg.channel} from the scan: press Set up the radio to use it.`, ''); }
        ui();
      },
      hide() { visible = false; },
      conn() { ctx.needBoard(section); if (!emw.ready) { pollGen++; ctx.unlock('radio'); mstatus(''); } ui(); },
    };
  },
};
