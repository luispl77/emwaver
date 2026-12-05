// Reader: how the RC522 is wired to the EMWaver (the drawing, then the same as a list), and the reader itself: Find
// reader (RFID INIT on the pins of the chosen wiring, Settings > Reader wiring: rfid.js WIRING), its chip version, the
// antenna field on/off. Default `side`: a stock RC522 plugs straight into U4, the 1x8 header on the board's side edge
// (NSS PA13, RST PB6). `jumpers`: a loose module wired to the 2x4 header CN1 (drawn as wires).
import { chipName, wiringOf } from '../rfid.js';

// U4 pins 1-8 (the side header) and CN1 pins 1-8 (odd on top); the RC522's 8 pins are in ORDER, as printed on the module.
const U4 = [
  { n: 1, name: '3.3V' }, { n: 2, name: 'PB6' }, { n: 3, name: 'GND' }, { n: 4, name: 'PB7' },
  { n: 5, name: 'MISO' }, { n: 6, name: 'MOSI' }, { n: 7, name: 'SCK' }, { n: 8, name: 'PA13' },
];
const CN1 = [
  { n: 1, name: 'GND' }, { n: 2, name: '3.3V' }, { n: 3, name: 'PB6' }, { n: 4, name: 'PA14' },
  { n: 5, name: 'SCK' }, { n: 6, name: 'MOSI' }, { n: 7, name: 'MISO' }, { n: 8, name: 'PB7' },
];
const WHAT = { SDA: 'chip select (NSS)', SCK: 'SPI clock, shared with the radio', MOSI: 'SPI data in, shared with the radio',
  MISO: 'SPI data out, shared with the radio', IRQ: 'interrupt out, not used (the firmware polls)', GND: 'ground',
  RST: 'reset (low = power-down)', '3.3V': '3.3 V supply, never 5 V' };
const ORDER = ['SDA', 'SCK', 'MOSI', 'MISO', 'IRQ', 'GND', 'RST', '3.3V'];
// RC522 pin -> header pin (0 = not connected), per wiring: U4 for `side`, CN1 for `jumpers`.
const TO = {
  side: { SDA: 8, SCK: 7, MOSI: 6, MISO: 5, IRQ: 4, GND: 3, RST: 2, '3.3V': 1 },
  jumpers: { SDA: 3, SCK: 5, MOSI: 6, MISO: 7, IRQ: 0, GND: 1, RST: 8, '3.3V': 2 },
};
const rc522 = (wiring) => ORDER.map((name) => ({ name, to: (TO[wiring] || TO.side)[name], what: WHAT[name] }));
const LANE = { SDA: 124, SCK: 134, MISO: 144, MOSI: 154, RST: 164, IRQ: 174, GND: 184, '3.3V': 194 };
const POWER = new Set(['GND', '3.3V']);
const HDR = { side: { id: 'U4', pins: U4 }, jumpers: { id: 'CN1', pins: CN1 } };
const wireClass = (name) => (POWER.has(name) ? 'pwr' : name === 'IRQ' ? 'aux' : 'sig');

// side: the module's 8 pins go straight into U4's 8 sockets, so the module is drawn right below U4, turned so its
// 3.3V end is at pin 1 (its pins in U4 order), one short straight wire per pin.
function sideDrawing() {
  const RC522 = rc522('side').sort((a, b) => a.to - b.to);
  const x = (n) => 80 + (n - 1) * 52, SY = 62, MY = 132;
  const sockets = U4.map((p) => `<g class="cn"><title>U4-${p.n}: ${p.name}</title>
      ${p.n === 1 ? `<rect x="${x(p.n) - 7}" y="${SY - 7}" width="14" height="14" rx="2"/>` : `<circle cx="${x(p.n)}" cy="${SY}" r="7"/>`}
      <text x="${x(p.n)}" y="22" text-anchor="middle">U4-${p.n}</text><text x="${x(p.n)}" y="36" text-anchor="middle">${p.name}</text></g>`).join('');
  const wires = RC522.map((r) => {
    const d = `M${x(r.to)} ${SY}L${x(r.to)} ${MY}`;
    return `<g class="wire ${wireClass(r.name)}"><title>RC522 ${r.name} → U4-${r.to} (${U4[r.to - 1].name})</title>
      <path class="halo" d="${d}"/><path d="${d}"/></g>`;
  }).join('');
  const pins = RC522.map((r) => `<g class="rc${r.name === 'IRQ' ? ' idle' : ''}"><title>RC522 ${r.name}: ${r.what}</title>
      <circle cx="${x(r.to)}" cy="${MY}" r="7"/><text x="${x(r.to)}" y="${MY + 36}" text-anchor="middle">${r.name}</text></g>`).join('');
  return `<svg class="rd-wiring" viewBox="0 0 520 190" role="img" aria-label="RC522 plugged straight into the EMWaver's side header U4">
    <rect class="body" x="56" y="42" width="416" height="40" rx="4"/>
    <text class="tag" x="48" y="66" text-anchor="end">U4</text>
    <rect class="body" x="56" y="112" width="416" height="40" rx="4"/>
    <text class="tag" x="48" y="136" text-anchor="end">RC522</text>
    ${wires}${sockets}${pins}
  </svg>`;
}

function drawing(wiring) {
  if (wiring === 'side') return sideDrawing();
  const RC522 = rc522(wiring);
  const hx = (n) => 140 + Math.floor((n - 1) / 2) * 80, hy = (n) => (n % 2 ? 50 : 92);
  const mx = (j) => 80 + j * 60, MY = 232;
  const holes = CN1.map((p) => {
    const x = hx(p.n), y = hy(p.n), used = RC522.some((r) => r.to === p.n);
    const label = p.n % 2
      ? `<text x="${x}" y="24" text-anchor="middle">${p.n} ${p.name}</text>`
      : `<text x="${x + 12}" y="${y + 4}">${p.n} ${p.name}</text>`;
    return `<g class="cn${used ? '' : ' idle'}"><title>CN1 pin ${p.n}: ${p.name}${used ? '' : ' (not used here)'}</title>
      ${p.n === 1 ? `<rect x="${x - 7}" y="${y - 7}" width="14" height="14" rx="2"/>` : `<circle cx="${x}" cy="${y}" r="7"/>`}${label}</g>`;
  }).join('');
  const wires = RC522.map((r, j) => {
    if (!r.to) return '';
    const x = hx(r.to), y = hy(r.to), x2 = mx(j), lane = LANE[r.name];
    const d = r.to % 2 ? `M${x} ${y}L${x - 22} ${y + 22}L${x - 22} ${lane}L${x2} ${lane}L${x2} ${MY}` : `M${x} ${y}L${x} ${lane}L${x2} ${lane}L${x2} ${MY}`;
    return `<g class="wire ${wireClass(r.name)}"><title>RC522 ${r.name} → CN1 pin ${r.to} (${CN1[r.to - 1].name})</title>
      <path class="halo" d="${d}"/><path d="${d}"/></g>`;
  }).join('');
  const strip = RC522.map((r, j) => `<g class="rc${r.to ? '' : ' idle'}"><title>RC522 ${r.name}: ${r.what}</title>
      <circle cx="${mx(j)}" cy="${MY}" r="7"/><text x="${mx(j)}" y="266" text-anchor="middle">${r.name}</text></g>`).join('');
  return `<svg class="rd-wiring" viewBox="0 0 520 280" role="img" aria-label="RC522 wired by jumpers to the EMWaver's CN1 header">
    <rect class="body" x="108" y="34" width="344" height="76" rx="4"/>
    <text class="tag" x="96" y="76" text-anchor="end">CN1</text>
    <rect class="body" x="56" y="214" width="458" height="36" rx="4"/>
    <text class="tag" x="48" y="236" text-anchor="end">RC522</text>
    ${wires}${holes}${strip}
  </svg>`;
}

export default {
  id: 'reader', title: 'Reader',

  mount(section, ctx) {
    const { rfid, emw } = ctx;
    section.classList.add('rd');
    section.innerHTML = `
<header class="vh"><h1>Reader</h1></header>

<div class="block">
  <h2>Wiring <span class="chip" id="rd-wchip"></span></h2>
  <p class="note" id="rd-wnote"></p>
  <div id="rd-draw"></div>
  <dl class="kv rd-list" id="rd-list"></dl>
</div>

<div class="block">
  <h2>RC522 <span class="chip" id="rd-chip">Not checked</span></h2>
  <dl class="fields rd-fields">
    <div><dt>Chip</dt><dd id="rd-ver">—</dd></div>
    <div title="13.56 MHz carrier from the reader's antenna. Off: no card can answer."><dt>Field</dt><dd id="rd-field">—</dd></div>
  </dl>
  <div class="row">
    <button type="button" class="primary" id="rd-init" title="Probes the RC522 on the pins of the wiring above, resets it and switches the field on">Find reader</button>
    <label class="inline rd-sw" title="Switch the antenna field off when no card is being read"><span class="switch"><input type="checkbox" id="rd-fieldsw" aria-label="Antenna field"><span></span></span>Antenna field</label>
  </div>
  <p class="status" id="rd-status"></p>
</div>`;

    const $ = (id) => section.querySelector('#' + id);
    const status = (m, c = '') => ctx.status($('rd-status'), m, c);
    let busy = false, drawn = '';

    function wiringUi() {
      const id = ctx.settings.wiring === 'jumpers' ? 'jumpers' : 'side', w = wiringOf(id), H = HDR[id];
      if (drawn === id) return;
      drawn = id;
      $('rd-wchip').textContent = id === 'side' ? 'Side header' : 'Jumpers';
      $('rd-wnote').textContent = id === 'side'
        ? 'A standard RC522 module plugs straight into the 1x8 header on the side of the EMWaver: 3.3V to pin 1, SDA to pin 8. Never 5 V.'
        : `A loose RC522 module on jumper wires to CN1: ${w.pins}, IRQ not connected. Never 5 V.`;
      $('rd-draw').innerHTML = drawing(id);
      $('rd-list').innerHTML = rc522(id).map((r) => `<dt>${r.name}</dt><dd title="${r.what}">${r.to ? `${H.id}-${r.to} · ${H.pins[r.to - 1].name}${r.name === 'IRQ' ? ' <span class="dim">(not used)</span>' : ''}` : '<span class="dim">not connected</span>'}</dd>`).join('');
    }

    function render() {
      wiringUi();
      const ok = ctx.rfidReady(), v = rfid.version, lk = ctx.locked();
      const chip = $('rd-chip');
      chip.textContent = v ? 'Found' : v === 0 ? 'No reader found' : 'Not checked';
      chip.className = 'chip ' + (v ? 'ok' : v === 0 ? 'bad' : '');
      $('rd-ver').textContent = v ? `${chipName(v)} · 0x${v.toString(16).toUpperCase()}` : v === 0 ? 'No reader found' : '—';
      $('rd-field').textContent = v ? (rfid.field ? 'On' : 'Off') : '—';
      $('rd-init').disabled = !ok || busy || !!lk;
      $('rd-init').textContent = v ? 'Find again' : 'Find reader';
      $('rd-fieldsw').disabled = !ok || busy || !v || !!lk;
      $('rd-fieldsw').checked = !!(v && rfid.field);
    }

    $('rd-init').onclick = async () => {
      busy = true; render(); status('Looking for the RC522…', 'warn');
      try {
        const v = await rfid.init();
        status(`Reader found: ${chipName(v)} (VersionReg 0x${v.toString(16).toUpperCase()}). The field is on.`, 'ok');
        const w = wiringOf(ctx.settings.wiring);
        ctx.log(`rfid: init on cs ${w.cs} rst ${w.rst}: version 0x${v.toString(16)}`);
      } catch (e) {
        status(rfid.version === 0 ? (ctx.settings.wiring === 'jumpers' ? 'No reader found. Check the seven wires above, and that the module runs on 3.3 V.'
          : 'No reader found. Check that the module sits fully in the side header, its 3.3V end at pin 1, or pick the jumper wiring in Settings.') : 'Could not ask the board: ' + ctx.errText(e), 'bad');
        ctx.log('rfid: init failed: ' + ctx.errText(e));
      }
      busy = false; render();
    };
    $('rd-fieldsw').onchange = async () => {
      const want = $('rd-fieldsw').checked;
      busy = true; render();
      try { await rfid.setField(want); status(want ? 'Field on.' : 'Field off: no card can be read until it is on again.', want ? 'ok' : ''); ctx.log('rfid: field ' + (want ? 'on' : 'off')); }
      catch (e) { status('Could not switch the field: ' + ctx.errText(e), 'bad'); }
      busy = false; render();
    };

    rfid.addEventListener('change', render);
    ctx.on('lock', render);
    ctx.on('settings', render);
    render();
    return {
      show: render,
      conn() { ctx.needBoard(section); if (!emw.ready) status(''); render(); },
    };
  },
};
