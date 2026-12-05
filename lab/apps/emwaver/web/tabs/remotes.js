// Remotes: the original app's Remotes screen (android/.../ui/remotes/RemotesFragment.java + RemoteKeyAdapter.java,
// remotes/{Remote,RemoteStore,RemoteTransmitter,KeyColor}.java) and its catalogue browser (ir/IrBrowseActivity.java,
// ir/IrLibrary.java), on the web.
//   - a list of saved remotes (open, new, rename, delete), the open remote's keys as a square grid coloured by
//     KeyColor (docs/ir-key-colors.md), or as the Infrared remote app's pad;
//   - tap sends; long-press / right-click (or Edit mode) edits a key: name, colour, code; Reorder mode drags keys;
//   - learn a key through the board's IR receiver (learn.js, PA1), add a key by code;
//   - the offline catalogue (web/ir/: index.json + keys-N.json, read as IrLibrary reads them), fetched only when opened;
//   - JSON export/import, the Infrared remote app's format (its exports import here, ours import there).
// The send path is the Infrared remote app's fire(): IR.transmission -> emw.sendPulses on emw.irTxPin(), carrier gated,
// duty 50 %, 5 µs tick, padded to MIN_TX_US, RC5/RC6 toggle flipping per press. All of it under ctx.lock('remotes').
import * as IR from '../ir.js';
import * as Timings from '../timings.js';
import { Learner } from '../learn.js';
import { BUILTIN } from '../builtin.js';

const TX_TICK_US = 10;           // Android used 5 µs; on the real board that glitches the marks, 10 µs decodes clean (emw.js TX_TICK_US)
const TX_DUTY = 50;              // carrier duty (RemoteTransmitter.DEFAULT_DUTY_PERCENT)
const MIN_TX_US = 15000;         // below ~250 bytes the firmware waits 2 s for its prefill (main.c TRANSMIT_START)
const IR_BOARDS = ['emwaver', 'infrared-waver'];
const CAT = new URL('../ir/', import.meta.url);
const SEARCH_LIMIT = 300;        // IrBrowseActivity.SEARCH_LIMIT
const OWNER = 'remotes';

// ---------------------------------------------------------------- key colour (KeyColor.java + RemoteKeyAdapter.paint)
// The hues are style.css tokens (one per role, a light and a dark value); the key's CSS mixes its wash and hairline from them.
const HUE = {
  POWER: 'var(--key-power)', RECORD: 'var(--key-record)', MUTE: 'var(--key-mute)', VOLUME: 'var(--key-volume)', CHANNEL: 'var(--key-channel)',
  CONFIRM: 'var(--key-confirm)', TELETEXT_RED: 'var(--key-tt-red)', TELETEXT_GREEN: 'var(--key-tt-green)', TELETEXT_YELLOW: 'var(--key-tt-yellow)',
  TELETEXT_BLUE: 'var(--key-tt-blue)',
};
const EXPLICIT = { red: 'var(--key-power)', green: 'var(--key-confirm)' };   // keyPower / keyConfirm: the two the key dialog sets
const isAny = (n, ...o) => o.includes(n);
const startsAny = (n, ...o) => o.some((p) => n.startsWith(p));
export function keyToken(name) {
  const n = String(name ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
  if (!n) return 'NEUTRAL';
  if (isAny(n, 'POWER', 'PWR', 'ON', 'OFF', 'ON/OFF', 'POWER ON', 'POWER OFF', 'STANDBY', 'ВКЛ', 'ВЫКЛ', 'ВКЛ ВЫКЛ')) return 'POWER';
  if (isAny(n, 'RED', 'КРАСНЫЙ')) return 'TELETEXT_RED';
  if (isAny(n, 'GREEN', 'ЗЕЛЁНЫЙ', 'ЗЕЛЕНЫЙ')) return 'TELETEXT_GREEN';
  if (isAny(n, 'YELLOW', 'ЖЁЛТЫЙ', 'ЖЕЛТЫЙ')) return 'TELETEXT_YELLOW';
  if (isAny(n, 'BLUE', 'СИНИЙ')) return 'TELETEXT_BLUE';
  if (isAny(n, 'MUTE', 'МУТЕ', 'БЕЗ ЗВУКА')) return 'MUTE';
  if (isAny(n, 'REC', 'RECORD', 'ЗАПИСЬ')) return 'RECORD';
  if (startsAny(n, 'VOL', 'VOLUME', 'ГРОМКОСТЬ')) return 'VOLUME';
  if (isAny(n, 'CH', 'CH+', 'CH-', 'CH UP', 'CH DOWN') || startsAny(n, 'CHANNEL', 'PR+', 'PR-', 'КАНАЛ')) return 'CHANNEL';
  if (isAny(n, 'OK', 'ENTER', 'SELECT', 'ВВОД')) return 'CONFIRM';
  if (isAny(n, 'UP', 'DOWN', 'LEFT', 'RIGHT', 'ВВЕРХ', 'ВНИЗ', 'ВЛЕВО', 'ВПРАВО')) return 'NAVIGATION';
  if (isAny(n, 'PLAY', 'PAUSE', 'STOP', 'PLAY/PAUSE', 'FF', 'REW', 'NEXT', 'PREV')) return 'TRANSPORT';
  if (/^\p{Nd}+$/u.test(n)) return 'DIGIT';
  return 'NEUTRAL';
}
const hueOf = (k) => EXPLICIT[k.color] || HUE[keyToken(k.name)] || '';

// ---------------------------------------------------------------- the pad layout (the Infrared remote app's)
const SLOTS = [
  ['power', /^(power|power toggle|on\/?off|standby|pwr)$/], ['input', /^(input|source|tv\/av|av)$/], ['mute', /^mute$/],
  ['vol+', /^vol(ume)?\s*(\+|up)$/], ['vol-', /^vol(ume)?\s*([-−–]|down|dn)$/],
  ['ch+', /^(ch(annel)?|prog|p)\s*(\+|up)$/], ['ch-', /^(ch(annel)?|prog|p)\s*([-−–]|down|dn)$/],
  ['up', /^(up|arrow up|cursor up)$/], ['down', /^(down|arrow down|cursor down)$/], ['left', /^(left|arrow left)$/],
  ['right', /^(right|arrow right)$/], ['ok', /^(ok|enter|select)$/], ['menu', /^menu$/], ['back', /^(back|return|exit)$/],
  ...[...'0123456789'].map((d) => [d, new RegExp(`^${d}$`)]),
];
const slotOf = (name) => { const n = String(name || '').trim().toLowerCase(); for (const [s, rx] of SLOTS) if (rx.test(n)) return s; return null; };
const ICON = {
  power: '<svg viewBox="0 0 24 24"><path d="M12 3v9"/><path d="M6.3 6.6a8 8 0 1 0 11.4 0"/></svg>',
  mute: '<svg viewBox="0 0 24 24"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="m22 9-6 6M16 9l6 6"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="m6 15 6-6 6 6"/></svg>', down: '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>',
  left: '<svg viewBox="0 0 24 24"><path d="m15 6-6 6 6 6"/></svg>', right: '<svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>',
  chev: '<svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>', back: '<svg viewBox="0 0 24 24"><path d="m15 6-6 6 6 6"/></svg>',
  down2: '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>',
};
const LEARN_NAMES = ['Power', 'Vol +', 'Vol −', 'Ch +', 'Ch −', 'Mute', 'OK', 'Up', 'Down', 'Left', 'Right', 'Back', 'Menu', 'Input'];
const plural = (n, w) => `${n.toLocaleString('en')} ${w}${n === 1 ? '' : 's'}`;
const ci = (a, b) => { const x = a.toLowerCase(), y = b.toLowerCase(); return x < y ? -1 : x > y ? 1 : 0; };

// ---------------------------------------------------------------- the catalogue (IrLibrary.java)
let lib = null, libLoading = null;
const shards = new Map();   // shard -> parsed array; the last few kept
async function openLibrary() {
  if (lib) return lib;
  libLoading ||= (async () => {
    const r = await fetch(new URL('index.json', CAT));
    if (!r.ok) throw new Error(`the catalogue index answered HTTP ${r.status}`);
    const root = await r.json();
    // Versioned with the generator, as IrLibrary: guessing at an unknown layout ships a key that sends the wrong code.
    if (root.version !== 1) throw new Error(`the catalogue is version ${root.version}, this app reads version 1`);
    const { brands, names, protocols } = root;
    const remotes = root.remotes.map((row) => {
      const brand = row.b >= 0 && row.b < brands.length ? brands[row.b] : '';   // -1: one of the 8,041 unbranded
      const label = row.l || '';
      return { brand, label, n: row.n | 0, s: row.s ?? -1, i: row.i ?? -1, lc: label.toLowerCase(), title: brand ? `${brand} · ${label}` : label };
    });
    const byBrand = new Map();
    for (const e of remotes) if (e.brand) { if (!byBrand.has(e.brand)) byBrand.set(e.brand, []); byBrand.get(e.brand).push(e); }
    for (const g of byBrand.values()) g.sort((a, b) => ci(a.label, b.label));
    return { brands: [...brands].sort(ci), byBrand, remotes, names, protocols };
  })();
  try { lib = await libLoading; } catch (e) { libLoading = null; throw e; }
  return lib;
}
async function libKeys(entry) {
  if (entry.s < 0 || entry.i < 0) throw new Error(`“${entry.label}” has no shard coordinates`);
  let shard = shards.get(entry.s);
  if (!shard) {
    const r = await fetch(new URL(`keys-${entry.s}.json`, CAT));
    if (!r.ok) throw new Error(`keys-${entry.s}.json answered HTTP ${r.status}`);
    shard = await r.json();
    shards.set(entry.s, shard);
    if (shards.size > 4) shards.delete(shards.keys().next().value);
  }
  const rows = shard[entry.i];
  if (!Array.isArray(rows)) throw new Error(`“${entry.label}” has no keys in shard ${entry.s}`);
  // A key is [nameIdx, codeHex, protoIdx], resolved against the index's interned tables.
  return rows.filter((row) => Array.isArray(row) && row.length >= 3).map((row) => ({
    name: lib.names[row[0]] ?? 'key', code: String(row[1] || ''), protocol: lib.protocols[row[2]] ?? '',
  }));
}

// ---------------------------------------------------------------- keys in and out of JSON
// Our key: {id, name, protocol, code, color?} or {id, name, protocol:'RAW', pulses, carrierHz, color?}.
// Read too: the original app's Remote.Key ({name, kind:'code'|'raw'|'irdb', protocol, code, timingsUs, carrierHz, color}).
function cleanKey(k) {
  if (!k || typeof k !== 'object') return null;
  const name = String(k.name || '').trim().slice(0, 40) || 'Key';
  const color = k.color === 'red' || k.color === 'green' ? k.color : '';
  const timings = Array.isArray(k.pulses) ? k.pulses : Array.isArray(k.timingsUs) ? k.timingsUs : null;
  const raw = k.protocol === 'RAW' || k.kind === 'raw' || (!k.kind && !k.protocol && timings);
  if (raw) {
    const pulses = (timings || []).map(Number).filter((x) => Number.isFinite(x) && x !== 0).map(Math.round).slice(0, 4096);
    const hz = Number(k.carrierHz) || 38000;
    return pulses.length >= 2 ? { name, protocol: 'RAW', pulses, carrierHz: Math.min(60000, Math.max(20000, hz)), ...(color ? { color } : {}) } : null;
  }
  try { IR.render(k.protocol, k.code); } catch { return null; }
  return { name, protocol: String(k.protocol), code: String(k.code).toUpperCase(), ...(color ? { color } : {}) };
}
const sig = (k) => (k.protocol === 'RAW' ? 'RAW:' + k.pulses.join(',') : k.protocol + ':' + k.code) + ':' + k.name;
const exportKey = ({ id, ...k }) => k;

// ---------------------------------------------------------------- the tab
export default {
  id: 'remotes', title: 'Remotes', icon: '⊞',
  mount(section, ctx) {
    const { esc } = ctx;
    const $ = (id) => section.querySelector('#' + id);
    section.innerHTML = `
<header class="vh"><h1>Remotes</h1></header>

<div id="rm-main">
  <div class="block rm-top" id="rm-keys-block">
    <button type="button" id="rm-pick" class="rm-pick" aria-expanded="false" aria-controls="rm-list">
      <span class="rm-pick-t"><small id="rm-pick-count">Available remotes</small><b id="rm-pick-name">No remote selected</b></span>
      <span class="rm-chev">${ICON.down2}</span>
    </button>
    <div id="rm-list-wrap" class="rm-list" hidden>
      <div id="rm-list"></div>
      <div class="row rm-list-acts">
        <button type="button" class="primary" data-go="catalogue">Add from catalogue</button>
        <button type="button" data-go="new">New remote</button>
      </div>
    </div>
    <div class="rm-bar" id="rm-bar">
      <div class="rm-seg rm-modes" id="rm-modes" role="group" aria-label="What a tap does">
        <button type="button" data-m="send" aria-pressed="true">Send</button><button type="button" data-m="edit" aria-pressed="false">Edit</button><button type="button" data-m="reorder" aria-pressed="false">Reorder</button>
      </div>
      <div class="rm-seg" id="rm-layout" role="group" aria-label="Layout">
        <button type="button" data-l="grid" aria-pressed="true" title="Square keys, in your order">Grid</button><button type="button" data-l="pad" aria-pressed="false" title="Laid out like a TV remote">Pad</button>
      </div>
    </div>
    <p class="note" id="rm-mode-note" hidden></p>
    <div id="rm-grid" class="rm-grid" aria-live="off" title="Tap a key to send it from the board's IR LED; hold a key to edit it."></div>
    <div id="rm-empty" class="rm-empty" hidden>
      <h2 id="rm-empty-h">No keys on this remote yet</h2>
      <p class="note" id="rm-empty-p">Teach it from the remote you have, or type a code.</p>
      <div class="row" id="rm-empty-acts"></div>
    </div>
    <div class="row rm-acts" id="rm-key-acts">
      <button type="button" id="rm-learn">Learn a key</button>
      <button type="button" id="rm-addcode">Add a key by code</button>
    </div>
    <div class="rm-statusline"><div class="status" id="rm-status" aria-live="polite"></div><button type="button" id="rm-undo" class="small" hidden>Undo</button></div>
  </div>

  <div class="block">
    <h2>Add a remote</h2>
    <p class="note" id="rm-add-note">14,847 remotes in the catalogue, offline.</p>
    <div class="row rm-acts" id="rm-add-acts">
      <button type="button" id="rm-browse" class="primary">Browse the catalogue</button>
      <button type="button" id="rm-new">New remote</button>
    </div>
    <div class="rm-lbl" title="The most common code for each key across the brand's TV remotes in the catalogue.">Ready-made TV remotes</div>
    <div class="row rm-builtins" id="rm-builtins"></div>
  </div>

  <div class="block">
    <h2>Backup</h2>
    <div class="row" title="Remotes live in this browser. Export a JSON file to keep a copy or move them; the Infrared remote app reads the same file.">
      <button type="button" id="rm-export">Export all</button>
      <button type="button" id="rm-export1">Export this remote</button>
      <button type="button" id="rm-import">Import JSON…</button>
      <button type="button" id="rm-import-ir" hidden>Import from the Infrared remote app</button>
    </div>
    <div class="status" id="rm-bk-status" aria-live="polite"></div>
  </div>
</div>

<div id="rm-cat" class="rm-cat" hidden>
  <div class="rm-cathead">
    <button type="button" id="rm-cat-back" class="rm-back" aria-label="Back">${ICON.back}</button>
    <div class="rm-cat-t"><small id="rm-cat-crumb">Catalogue</small><h2 id="rm-cat-title">Add a remote</h2></div>
  </div>
  <input type="search" id="rm-cat-q" class="rm-cat-q" placeholder="Search brands and remotes" autocomplete="off" spellcheck="false" enterkeyhint="search" aria-label="Search">
  <p class="note" id="rm-cat-info"></p>
  <div id="rm-cat-load" class="rm-load" hidden><span class="rm-spin"></span><span id="rm-cat-load-t">Opening the catalogue…</span></div>
  <div id="rm-cat-list" class="rm-rows" role="list"></div>
  <div id="rm-cat-keys" class="rm-grid rm-preview" hidden></div>
  <p id="rm-cat-empty" class="rm-none" hidden>No results</p>
  <div class="status" id="rm-cat-status" aria-live="polite"></div>
  <div class="rm-cat-add" id="rm-cat-addbar" hidden><button type="button" id="rm-cat-add" class="primary">Add to my remotes</button></div>
</div>

<dialog id="rm-kd" class="sheet rm-sheet" aria-labelledby="rm-kd-title"><form id="rm-kd-form" autocomplete="off">
  <h2 id="rm-kd-title">Edit key</h2>
  <div class="rm-kd-top">
    <div id="rm-kd-prev" class="rm-key rm-kd-prev" aria-hidden="true"></div>
    <label class="f">Name <input id="rm-kd-name" maxlength="40" placeholder="Key name" enterkeyhint="done"></label>
  </div>
  <div class="rm-lbl">Colour</div>
  <div class="pills rm-pills" id="rm-kd-color" role="radiogroup" aria-label="Colour">
    <button type="button" data-c="" role="radio">By name</button><button type="button" data-c="red" role="radio"><i class="sw" style="--h:${EXPLICIT.red}"></i>Red</button><button type="button" data-c="green" role="radio"><i class="sw" style="--h:${EXPLICIT.green}"></i>Green</button>
  </div>
  <div class="rm-lbl">Code</div>
  <div class="rm-seg rm-kinds" id="rm-kd-kind" role="radiogroup" aria-label="Code as">
    <button type="button" data-k="form" role="radio">Address · cmd</button><button type="button" data-k="code" role="radio">Hex code</button><button type="button" data-k="raw" role="radio">Raw µs</button>
  </div>
  <div id="rm-kd-form-f">
    <label class="f">Protocol <select id="rm-kd-form-p"></select></label>
    <div id="rm-kd-fields" class="grid2"></div>
  </div>
  <div id="rm-kd-code-f" class="grid2">
    <label class="f">Protocol <select id="rm-kd-proto"></select></label>
    <label class="f">Code <span class="rm-hex"><em>0x</em><input id="rm-kd-hex" spellcheck="false" autocapitalize="characters" maxlength="24"></span></label>
  </div>
  <div id="rm-kd-raw-f">
    <label class="f">Carrier <span class="unit"><input id="rm-kd-khz" inputmode="decimal"><em>kHz</em></span></label>
    <label class="f">Timings in µs (+ mark, − space) <textarea id="rm-kd-pulses" rows="4" spellcheck="false" placeholder="9024 -4512 564 -564 564 -1692 …"></textarea></label>
  </div>
  <p class="state" id="rm-kd-detail"></p>
  <div class="status" id="rm-kd-status" aria-live="polite"></div>
  <div class="row"><button type="button" id="rm-kd-del" class="danger">Delete key</button><button type="button" id="rm-kd-test">Test send</button></div>
  <div class="row"><button type="button" id="rm-kd-cancel">Cancel</button><button type="submit" class="primary" id="rm-kd-save">Save</button></div>
</form></dialog>

<dialog id="rm-ld" class="sheet rm-sheet" aria-labelledby="rm-ld-h"><form id="rm-ld-form" autocomplete="off">
  <h2 id="rm-ld-h">Learn a key <small id="rm-ld-to"></small></h2>
  <div id="rm-ld-ask">
    <div class="rm-beam" id="rm-beam" aria-hidden="true">
      <svg class="rc" viewBox="0 0 40 72"><rect x="6" y="4" width="28" height="64" rx="9"/><circle cx="20" cy="18" r="4.5"/><path d="M14 34h12M14 42h12M14 50h12"/></svg>
      <span class="rays"><i></i><i></i><i></i></span>
      <svg class="bd" viewBox="0 0 64 44"><rect x="3" y="6" width="58" height="32" rx="5"/><circle cx="12" cy="22" r="4"/><path d="M28 16h22M28 22h22M28 28h14"/></svg>
    </div>
    <p class="rm-ld-title" id="rm-ld-title">Point the remote at the board and press a button</p>
    <p class="note" id="rm-ld-sub">Hold it a hand's width from the board's IR receiver. One short press is enough.</p>
    <div class="row"><button type="button" class="primary" id="rm-ld-go">Start listening</button></div>
  </div>
  <div id="rm-ld-res" hidden>
    <div class="rm-proto"><span class="rm-tag" id="rm-ld-kind">Decoded</span><b id="rm-ld-proto"></b></div>
    <dl class="rm-fields" id="rm-ld-fields"></dl>
    <p class="note" id="rm-ld-note"></p>
    <canvas id="rm-ld-wave" class="rm-wave" aria-label="Captured signal"></canvas>
    <label class="f">Name <input id="rm-ld-name" maxlength="40" placeholder="e.g. Power" enterkeyhint="done"></label>
    <div class="pills rm-pills" id="rm-ld-names"></div>
    <div class="row"><button type="button" id="rm-ld-test">Test send</button><button type="button" id="rm-ld-again">Learn again</button></div>
    <div class="row"><button type="submit" class="primary" id="rm-ld-save">Save key</button></div>
  </div>
  <div class="status" id="rm-ld-status" aria-live="polite"></div>
  <div class="row"><button type="button" id="rm-ld-close">Close</button></div>
</form></dialog>`;

    // ------------------------------------------------------------ state
    let store = ctx.saved('rm.store', null);
    if (!store || !Array.isArray(store.remotes)) store = { remotes: [], current: null };
    for (const r of store.remotes) { r.id ||= ctx.uid(); r.keys = (r.keys || []).map((k) => (k.id ? k : { ...k, id: ctx.uid() })); }
    const persist = () => ctx.save('rm.store', store);
    const current = () => store.remotes.find((r) => r.id === store.current) || null;
    const nameTaken = (n, except = null) => store.remotes.some((r) => r !== except && r.name.toLowerCase() === n.toLowerCase());
    const uniqueName = (base) => { let n = base, i = 2; while (nameTaken(n)) n = `${base} ${i++}`; return n; };
    let mode = 'send';                         // send | edit | reorder (RemotesFragment.reorderMode, plus an explicit edit)
    let layout = ctx.saved('rm.layout', 'grid');
    let listOpen = false;
    let busy = '';                             // '' | send | learn
    const toggles = new Map();                 // RC5/RC6 toggle bit per key

    const say = (el, msg, cls = '') => { if (typeof el === 'string') el = $(el); ctx.status(el, msg, cls); };
    const errText = (e) => ctx.errText(e);

    // ------------------------------------------------------------ remotes list (the collapsible "Available remotes")
    function renderList() {
      const r = current(), n = store.remotes.length;
      $('rm-pick-count').textContent = `Available remotes · ${n}`;
      $('rm-pick-name').textContent = r ? r.name : n ? 'No remote selected' : 'No remotes yet';
      $('rm-pick').setAttribute('aria-expanded', String(listOpen));
      $('rm-pick').classList.toggle('open', listOpen);
      $('rm-list-wrap').hidden = !listOpen;
      const sorted = [...store.remotes].sort((a, b) => ci(a.name, b.name));   // RemoteStore.names(): case-insensitive
      $('rm-list').innerHTML = sorted.length ? sorted.map((x) => `
        <div class="rm-lrow${x.id === store.current ? ' cur' : ''}" data-id="${esc(x.id)}">
          <button type="button" class="rm-lopen" data-act="open"><b>${esc(x.name)}</b><small>${plural(x.keys.length, 'key')}${x.source ? ' · ' + esc(x.source) : ''}</small></button>
          <button type="button" class="small" data-act="rename">Rename</button>
          <button type="button" class="small danger" data-act="delete">Delete</button>
        </div>`).join('') : '<p class="note rm-lnone">No remotes yet. Add one from the catalogue, start a new one, or import a backup.</p>';
    }
    $('rm-pick').onclick = () => { listOpen = !listOpen; renderList(); };
    // the actions under the list and in the empty state: data-go="catalogue|new|learn|code"
    section.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-go]'); if (!b || !section.contains(b)) return;
      const go = b.dataset.go;
      if (go === 'catalogue') openCatalogue(); else if (go === 'new') newRemote(); else if (go === 'learn') openLearn(); else if (go === 'code') openKeyEditor(null);
    });
    $('rm-list').onclick = (e) => {
      const b = e.target.closest('button[data-act]'); if (!b) return;
      const r = store.remotes.find((x) => x.id === b.closest('.rm-lrow').dataset.id); if (!r) return;
      if (b.dataset.act === 'open') { openRemote(r); listOpen = false; renderAll(); }
      else if (b.dataset.act === 'rename') renameRemote(r);
      else deleteRemote(r);
    };
    function openRemote(r) {
      store.current = r ? r.id : null; persist();
      if (mode !== 'send') setMode('send', false);
      clearUndo();
    }
    async function newRemote() {
      const n = await ctx.ask({ title: 'New remote', input: true, placeholder: 'e.g. Living room TV', ok: 'Create', maxlength: 40 });
      if (!n) return null;
      const r = { id: ctx.uid(), name: uniqueName(n.slice(0, 40)), keys: [] };
      store.remotes.push(r); openRemote(r); listOpen = false; renderAll();
      say('rm-status', `Made “${r.name}”. Learn its keys, or add them by code.`, 'ok');
      ctx.log(`remotes: new remote ${r.name}`);
      return r;
    }
    async function renameRemote(r) {
      const n = await ctx.ask({ title: 'Rename remote', input: true, value: r.name, ok: 'Rename', maxlength: 40 });
      if (!n || n === r.name) return;
      if (nameTaken(n, r)) { say('rm-status', `There is already a remote called “${n}”.`, 'warn'); return; }
      ctx.log(`remotes: renamed ${r.name} to ${n}`);
      r.name = n.slice(0, 40); persist(); renderAll();
    }
    async function deleteRemote(r) {
      const ok = await ctx.ask({ title: 'Delete remote', text: `Delete “${r.name}” and all of its ${plural(r.keys.length, 'key')}? Export it first if you may want it back.`, ok: 'Delete', danger: true });
      if (!ok) return;
      store.remotes = store.remotes.filter((x) => x !== r);
      if (store.current === r.id) store.current = null;
      persist(); renderAll();
      say('rm-status', `Deleted “${r.name}”.`, 'ok');
      ctx.log(`remotes: deleted ${r.name}`);
    }
    $('rm-new').onclick = newRemote;

    // ------------------------------------------------------------ the key grid
    const sizeOf = (name) => { const n = [...String(name)].length; return n <= 2 ? 's1' : n <= 4 ? 's2' : n <= 8 ? 's3' : n <= 14 ? 's4' : 's5'; };
    function keyCell(k, attr) {
      const hue = hueOf(k), raw = k.protocol === 'RAW';
      const title = raw ? `${k.name} · raw capture, ${k.pulses.length} pulses` : `${k.name} · ${k.protocol} ${k.code}`;
      return `<button type="button" class="rm-key ${sizeOf(k.name)}${hue ? ' tint' : ''}" ${attr}${hue ? ` style="--h:${hue}"` : ''} title="${esc(title)}"><span>${esc(k.name)}</span>${raw ? '<i class="rm-raw" title="Captured signal"></i>' : ''}</button>`;
    }
    function renderKeys() {
      const r = current(), grid = $('rm-grid');
      $('rm-layout').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.l === layout)));
      $('rm-modes').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.m === mode)));
      const has = !!(r && r.keys.length);
      $('rm-bar').hidden = !has;
      $('rm-key-acts').hidden = !has;
      $('rm-mode-note').hidden = !has || mode === 'send';
      $('rm-mode-note').textContent = mode === 'edit' ? 'Tap a key to rename it, colour it, change its code or delete it.'
        : 'Drag a key to move it (or focus it and use the arrow keys). The order is saved when you let go.';
      $('rm-empty').hidden = has;
      if (!r) {
        $('rm-empty-h').textContent = store.remotes.length ? 'No remote open' : 'No remotes yet';
        $('rm-empty-p').textContent = store.remotes.length ? 'Pick one from the list above.' : 'Add one from the catalogue of 14,847 remotes, or start a new one and learn its keys from the remote you have.';
        $('rm-empty-acts').innerHTML = '<button type="button" class="primary" data-go="catalogue">Browse the catalogue</button><button type="button" data-go="new">New remote</button>';
      } else {
        $('rm-empty-h').textContent = 'No keys on this remote yet';
        $('rm-empty-p').textContent = 'Learn them from the remote you have: point it at the board and press each button. Or add a key by its code.';
        $('rm-empty-acts').innerHTML = '<button type="button" class="primary" data-go="learn">Learn a key</button><button type="button" data-go="code">Add a key by code</button>';
      }
      grid.className = 'rm-grid' + (mode === 'reorder' ? ' reorder' : '') + (mode === 'edit' ? ' editing' : '');
      if (!has) { grid.innerHTML = ''; return; }
      if (layout === 'pad' && mode !== 'reorder') { grid.className = 'pad rm-pad' + (mode === 'edit' ? ' editing' : ''); grid.innerHTML = padHtml(r); return; }
      grid.innerHTML = r.keys.map((k) => keyCell(k, `data-id="${esc(k.id)}"`)).join('');
    }
    function padHtml(r) {
      const bySlot = {}, rest = [];
      for (const k of r.keys) { const s = slotOf(k.name); if (s && !bySlot[s]) bySlot[s] = k; else rest.push(k); }
      const ed = mode === 'edit' ? '<span class="ed"></span>' : '';
      const key = (s, cls = '', inner = null) => {
        const k = bySlot[s];
        if (!k) return '<span class="gap"></span>';
        return `<button type="button" class="k ${cls}" data-id="${esc(k.id)}" aria-label="${esc(k.name)}">${inner ?? esc(k.name)}${ed}</button>`;
      };
      const any = (...s) => s.some((x) => bySlot[x]);
      let html = '';
      if (any('power', 'input', 'mute')) html += `<div class="row3">${key('power', 'power', ICON.power + '<span>Power</span>')}${key('input', '', 'Input')}${key('mute', '', ICON.mute + '<span>Mute</span>')}</div>`;
      const rockers = any('vol+', 'vol-', 'ch+', 'ch-'), dpad = any('up', 'down', 'left', 'right', 'ok');
      if (rockers || dpad) {
        const half = (s, t) => (bySlot[s] ? key(s, 'rh', t) : '<span class="gap"></span>');
        const rocker = (p, m, lbl) => `<div class="rocker">${half(p, '+')}<span>${lbl}</span>${half(m, '−')}</div>`;
        const d = dpad ? `<div class="dpad">${['up', 'down', 'left', 'right'].map((s) => (bySlot[s] ? key(s, s, ICON[s]) : '')).join('')}${bySlot.ok ? key('ok', 'ok', 'OK') : ''}</div>` : '';
        html += `<div class="mid${dpad ? '' : ' nodpad'}">${rockers ? rocker('vol+', 'vol-', 'VOL') : '<span></span>'}${d}${rockers ? rocker('ch+', 'ch-', 'CH') : '<span></span>'}</div>`;
      }
      if (any('menu', 'back')) html += `<div class="row3">${key('menu', '', 'Menu')}<span></span>${key('back', '', 'Back')}</div>`;
      if (any(...'0123456789')) html += `<div class="row3">${[...'123456789'].map((d) => key(d, 'num')).join('')}<span></span>${key('0', 'num')}<span></span></div>`;
      if (rest.length) {
        if (html) html += '<p class="sec">More</p>';
        html += `<div class="row3">${rest.map((k) => `<button type="button" class="k" data-id="${esc(k.id)}">${esc(k.name)}${ed}</button>`).join('')}</div>`;
      }
      // the rocker halves and d-pad keys carry data-id for the handler but must not look like .k tiles
      return html.replace(/class="k (rh|up|down|left|right|ok)"/g, 'class="$1"');
    }
    function setMode(m, render = true) {
      if (m !== 'send' && !current()?.keys.length) { say('rm-status', 'Open a remote with keys first.', 'warn'); return; }
      if (drag) endDrag();
      const was = mode; mode = m;
      if (was === 'reorder' && m !== 'reorder') say('rm-status', 'Order saved.', 'ok');
      if (render) renderKeys();
    }
    $('rm-modes').onclick = (e) => { const b = e.target.closest('button[data-m]'); if (b) setMode(b.dataset.m); };
    $('rm-layout').onclick = (e) => { const b = e.target.closest('button[data-l]'); if (!b) return; layout = b.dataset.l; ctx.save('rm.layout', layout); renderKeys(); };

    // taps, long-press, right-click, drag
    const grid = $('rm-grid');
    const keyById = (id) => current()?.keys.find((k) => k.id === id);
    let press = null, suppressUntil = 0, drag = null;
    grid.addEventListener('click', (e) => {
      const b = e.target.closest('[data-id]'); if (!b) return;
      if (performance.now() < suppressUntil) return;
      const k = keyById(b.dataset.id); if (!k) return;
      if (mode === 'send') fire(k, { el: b });
      else if (mode === 'edit') openKeyEditor(k);
    });
    grid.addEventListener('contextmenu', (e) => {
      const b = e.target.closest('[data-id]'); if (!b || mode === 'reorder') return;
      e.preventDefault();
      if (performance.now() < suppressUntil) return;   // the long-press already opened it
      const k = keyById(b.dataset.id); if (k) { suppressUntil = performance.now() + 600; openKeyEditor(k); }
    });
    grid.addEventListener('pointerdown', (e) => {
      const b = e.target.closest('[data-id]'); if (!b || (e.pointerType === 'mouse' && e.button !== 0)) return;
      if (mode === 'reorder') { startDrag(e, b); return; }
      clearTimeout(press?.t);
      press = { pid: e.pointerId, x: e.clientX, y: e.clientY, t: setTimeout(() => {
        const k = keyById(b.dataset.id); press = null;
        if (!k) return;
        suppressUntil = performance.now() + 700;
        b.classList.add('held'); setTimeout(() => b.classList.remove('held'), 250);
        openKeyEditor(k);
      }, 520) };
    });
    grid.addEventListener('pointermove', (e) => {
      if (drag) { moveDrag(e); return; }
      if (press && e.pointerId === press.pid && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) { clearTimeout(press.t); press = null; }
    });
    const endPress = (e) => { if (press && (!e || e.pointerId === press.pid)) { clearTimeout(press.t); press = null; } };
    grid.addEventListener('pointerup', endPress);
    grid.addEventListener('pointercancel', endPress);
    // A drag ends wherever the pointer is let go: moving the key in the DOM drops its pointer capture, and the page may
    // have auto-scrolled so that the release lands outside the grid.
    const dragUp = (e) => { if (drag && e.pointerId === drag.pid) endDrag(); };
    const dragMove = (e) => { if (drag && !grid.contains(e.target)) moveDrag(e); };
    grid.addEventListener('pointerleave', endPress);

    // Reorder: the key moves in the grid as you drag over the others (ItemTouchHelper's move, as a DOM move);
    // the order is written once, when the drag ends (RemotesFragment.clearView -> saveCurrent).
    function startDrag(e, el) {
      e.preventDefault();
      drag = { el, pid: e.pointerId, y: e.clientY, raf: 0, moved: false };
      try { el.setPointerCapture(e.pointerId); } catch {}
      el.classList.add('lift');
      grid.classList.add('dragging');
      addEventListener('pointerup', dragUp, true); addEventListener('pointercancel', dragUp, true); addEventListener('pointermove', dragMove, true);
    }
    function moveDrag(e) {
      if (e.pointerId !== drag.pid) return;
      drag.x = e.clientX; drag.y = e.clientY;
      hover();
      if (!drag.raf) autoScroll();
    }
    function hover() {   // move the lifted key to the slot under the pointer
      const under = document.elementFromPoint(drag.x, drag.y)?.closest('#rm-grid [data-id]');
      if (under && under !== drag.el) {
        const kids = [...grid.children], from = kids.indexOf(drag.el), to = kids.indexOf(under);
        grid.insertBefore(drag.el, from < to ? under.nextSibling : under);
        try { drag.el.setPointerCapture(drag.pid); } catch {}
        drag.moved = true;
      }
    }
    function autoScroll() {
      if (!drag) return;
      const edge = 70, h = innerHeight;
      const v = drag.y < edge ? -Math.ceil((edge - drag.y) / 6) : drag.y > h - edge ? Math.ceil((drag.y - (h - edge)) / 6) : 0;
      if (v) { scrollBy(0, v); hover(); }
      drag.raf = v ? requestAnimationFrame(autoScroll) : 0;
    }
    function endDrag() {
      const d = drag; drag = null;
      if (!d) return;
      removeEventListener('pointerup', dragUp, true); removeEventListener('pointercancel', dragUp, true); removeEventListener('pointermove', dragMove, true);
      cancelAnimationFrame(d.raf);
      d.el.classList.remove('lift'); grid.classList.remove('dragging');
      if (d.moved) commitOrder();
      suppressUntil = performance.now() + 300;
    }
    function commitOrder() {
      const r = current(); if (!r) return;
      const ids = [...grid.querySelectorAll('[data-id]')].map((b) => b.dataset.id);
      const byId = new Map(r.keys.map((k) => [k.id, k]));
      const next = ids.map((id) => byId.get(id)).filter(Boolean);
      if (next.length !== r.keys.length) { renderKeys(); return; }
      r.keys = next; persist();
    }
    grid.addEventListener('keydown', (e) => {
      if (mode !== 'reorder') return;
      const b = e.target.closest('[data-id]'); if (!b) return;
      const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').length || 3;
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[e.key];
      if (!step) return;
      e.preventDefault();
      const r = current(), i = r.keys.findIndex((k) => k.id === b.dataset.id), j = Math.max(0, Math.min(r.keys.length - 1, i + step));
      if (i < 0 || i === j) return;
      const [k] = r.keys.splice(i, 1); r.keys.splice(j, 0, k); persist(); renderKeys();
      grid.querySelector(`[data-id="${CSS.escape(k.id)}"]`)?.focus();
    });

    // ------------------------------------------------------------ sending (the Infrared remote app's fire())
    function cannot(what) {
      const emw = ctx.emw;
      if (!emw.ready) return emw.state === 'silent' ? 'The board does not answer: unplug it and plug it in again.' : 'Plug in your EMWaver first.';
      const b = emw.info?.board;
      if (what === 'send' && emw.irTxPin() < 0) return `This board (${b}) has no IR transmitter.`;
      if (what === 'learn' && !IR_BOARDS.includes(b)) return `This board (${b}) has no IR receiver.`;
      return '';
    }
    function nextToggle(k) {   // RC5/RC6: the toggle bit flips on each fresh press
      if (k.protocol !== 'RC5' && k.protocol !== 'RC6') return undefined;
      const id = k.id || k.code, t = toggles.get(id) ?? 1;
      toggles.set(id, t ^ 1);
      return t ^ 1;
    }
    async function fire(key, { el = null, statusEl = 'rm-status' } = {}) {
      const why = cannot('send');
      if (why) { say(statusEl, why, 'warn'); return false; }
      if (busy) return false;   // one transmission at a time; a tap during one is dropped
      let tx;
      try { tx = IR.transmission(key, { toggle: nextToggle(key) }); }
      catch (e) { say(statusEl, `Could not send “${key.name || 'this key'}”: this code can't be transmitted (${errText(e)}).`, 'bad'); el?.classList.add('failed'); return false; }
      if (!ctx.lock(OWNER, 'Sending')) { const l = ctx.locked(); say(statusEl, `The board is busy${l?.label ? ' (' + l.label.toLowerCase() + ')' : ''}. Stop that first.`, 'warn'); return false; }
      let pulses = tx.pulsesUs;
      const total = pulses.reduce((s, x) => s + Math.abs(x), 0);
      if (total < MIN_TX_US) pulses = pulses[pulses.length - 1] < 0 ? [...pulses.slice(0, -1), pulses[pulses.length - 1] - (MIN_TX_US - total)] : [...pulses, -(MIN_TX_US - total)];
      const hz = tx.carrierHz, pin = ctx.emw.irTxPin();
      busy = 'send';
      el?.classList.add('firing'); el?.classList.remove('sent', 'failed');
      const label = key.name ? `“${key.name}”` : IR.describe(key).label;
      try {
        const r = await ctx.emw.sendPulses(pulses, { pin, carrierHz: hz, dutyPercent: TX_DUTY, tickUs: TX_TICK_US, toBytes: Timings.toBytes });
        ctx.log(`remotes: sent ${key.name || ''} ${key.protocol} ${key.code || `${pulses.length} pulses`} x${tx.frames} @ ${hz} Hz on pin ${pin}: ${r.lanes} lanes${r.underrun ? ', UNDERRUN' : ''}${r.finished ? '' : ', no end OK'}`);
        if (r.underrun) say(statusEl, `Sent ${label}, but the board ran out of data midway. Try again.`, 'warn');
        else say(statusEl, `Sent ${label} · ${IR.describe(key).text}${tx.frames > 1 ? ` · ${tx.frames} frames` : ''}`, 'ok');
        el?.classList.add('sent');
        return true;
      } catch (e) {
        say(statusEl, `Could not send ${label}: ${errText(e)}`, 'bad'); ctx.log('remotes: send failed: ' + errText(e));
        el?.classList.add('failed');
        return false;
      } finally {
        busy = ''; ctx.unlock(OWNER);
        el?.classList.remove('firing');
        setTimeout(() => el?.classList.remove('sent'), 600);
      }
    }

    // ------------------------------------------------------------ key editor (dialog_edit_key.xml, plus the code)
    const kd = $('rm-kd');
    const CODE_PROTOS = Object.keys(IR.PROTOCOLS).filter((p) => p !== 'RAW');
    const SEND_FORMS = IR.FORMS.filter((f) => f.id !== 'RAW');
    $('rm-kd-proto').innerHTML = CODE_PROTOS.map((p) => `<option value="${p}">${esc(p)}${IR.PROTOCOLS[p] !== p ? ' · ' + esc(IR.PROTOCOLS[p]) : ''}</option>`).join('');
    $('rm-kd-form-p').innerHTML = SEND_FORMS.map((f) => `<option value="${f.id}">${esc(f.label)}</option>`).join('');
    let ed = null;   // { key (null = new), color, kind, formVals }
    const hex2 = (v) => v.toString(16).toUpperCase();
    function openKeyEditor(k) {
      const r = current(); if (!r) return;
      if (kd.open) return;
      const d = k ? IR.describe(k) : null;
      ed = { key: k, color: k?.color || '', kind: !k ? 'form' : k.protocol === 'RAW' ? 'raw' : d.form ? 'form' : 'code', formVals: {} };
      $('rm-kd-title').textContent = k ? 'Edit key' : `New key on ${r.name}`;
      $('rm-kd-name').value = k?.name || '';
      $('rm-kd-del').hidden = !k;
      $('rm-kd-proto').value = k && k.protocol !== 'RAW' && CODE_PROTOS.includes(k.protocol) ? k.protocol : 'NEC';
      $('rm-kd-hex').value = k && k.protocol !== 'RAW' ? k.code : '';
      $('rm-kd-khz').value = String(((k?.protocol === 'RAW' && k.carrierHz) || 38000) / 1000);
      $('rm-kd-pulses').value = k?.protocol === 'RAW' ? k.pulses.join(' ') : '';
      const form = d?.form && d.form !== 'RAW' ? d.form : 'NEC';
      $('rm-kd-form-p').value = form;
      if (d?.form) ed.formVals[d.form] = Object.fromEntries(Object.entries(d.values).map(([n, v]) => [n, hex2(v)]));
      renderFormFields();
      say('rm-kd-status', '');
      edRefresh();
      kd.showModal();
      if (!k) setTimeout(() => $('rm-kd-name').focus(), 50);
    }
    function renderFormFields() {
      const f = IR.formById($('rm-kd-form-p').value), vals = ed.formVals[f.id] || {};
      $('rm-kd-fields').className = 'grid2' + (f.fields.length === 3 ? ' three' : '');
      $('rm-kd-fields').innerHTML = f.fields.map(([n, max]) => {
        const w = max.toString(16).length;
        return `<label class="f">${esc(n[0].toUpperCase() + n.slice(1))} <small>0–${hex2(max)}</small>
          <span class="rm-hex"><em>0x</em><input data-f="${n}" maxlength="${w}" autocapitalize="characters" spellcheck="false" value="${esc(vals[n] ?? '')}" placeholder="${'0'.repeat(w)}"></span></label>`;
      }).join('');
    }
    $('rm-kd-form-p').onchange = () => { renderFormFields(); edRefresh(); };
    $('rm-kd-fields').addEventListener('input', (e) => {
      const i = e.target.closest('input[data-f]'); if (!i) return;
      (ed.formVals[$('rm-kd-form-p').value] ||= {})[i.dataset.f] = i.value.trim(); edRefresh();
    });
    for (const id of ['rm-kd-name', 'rm-kd-hex', 'rm-kd-khz', 'rm-kd-pulses']) $(id).addEventListener('input', () => edRefresh());
    $('rm-kd-proto').onchange = () => edRefresh();
    $('rm-kd-color').onclick = (e) => { const b = e.target.closest('button[data-c]'); if (b) { ed.color = b.dataset.c; edRefresh(); } };
    $('rm-kd-kind').onclick = (e) => {
      const b = e.target.closest('button[data-k]'); if (!b || b.dataset.k === ed.kind) return;
      // carry the code across where it can be: fields -> protocol code, protocol code -> fields
      try {
        if (ed.kind === 'form' && b.dataset.k === 'code') { const k = draftCode(); $('rm-kd-proto').value = k.protocol; $('rm-kd-hex').value = k.code; }
        if (ed.kind === 'code' && b.dataset.k === 'form') {
          const d = IR.describe(draftCode());
          if (d.form) { $('rm-kd-form-p').value = d.form; ed.formVals[d.form] = Object.fromEntries(Object.entries(d.values).map(([n, v]) => [n, hex2(v)])); renderFormFields(); }
        }
      } catch { /* incomplete: start that view as it was */ }
      ed.kind = b.dataset.k; edRefresh();
    };
    // The editor's fields -> a key (without id/name/colour), or throws with what is wrong.
    function draftCode() {
      if (ed.kind === 'form') {
        const f = IR.formById($('rm-kd-form-p').value), values = {};
        for (const [n] of f.fields) {
          const el = $('rm-kd-fields').querySelector(`[data-f="${n}"]`), t = el.value.trim().replace(/^0x/i, '');
          const ok = /^[0-9a-f]+$/i.test(t);
          el.classList.toggle('err', !ok && t !== '');
          if (!ok) throw new IR.UnsupportedCode(`${n[0].toUpperCase() + n.slice(1)}: type a hex number.`);
          values[n] = parseInt(t, 16);
        }
        return IR.encodeForm(f.id, values);
      }
      if (ed.kind === 'code') {
        const hex = $('rm-kd-hex').value.trim().replace(/^0x/i, '').toUpperCase();
        if (!hex) throw new IR.UnsupportedCode('Type the code in hex, as the catalogue stores it.');
        const k = { protocol: $('rm-kd-proto').value, code: hex };
        IR.render(k.protocol, k.code);
        return k;
      }
      let p = Timings.parse($('rm-kd-pulses').value);
      while (p.length && p[0] < 0) p.shift();
      if (p.length < 2) throw new IR.UnsupportedCode('Type or paste the timings: marks positive, spaces negative, in µs.');
      const v = Number(String($('rm-kd-khz').value).replace(',', '.'));
      if (!(v >= 20 && v <= 60)) throw new IR.UnsupportedCode('Carrier must be 20–60 kHz (most remotes use 36–40).');
      return { protocol: 'RAW', pulses: p.slice(0, 4096), carrierHz: Math.round(v * 1000) };
    }
    function edRefresh() {
      if ($('rm-kd-status').classList.contains('bad')) say('rm-kd-status', '');   // an old complaint goes once you type
      $('rm-kd-color').querySelectorAll('button').forEach((b) => { const on = b.dataset.c === ed.color; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
      $('rm-kd-kind').querySelectorAll('button').forEach((b) => { const on = b.dataset.k === ed.kind; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
      $('rm-kd-form-f').hidden = ed.kind !== 'form'; $('rm-kd-code-f').hidden = ed.kind !== 'code'; $('rm-kd-raw-f').hidden = ed.kind !== 'raw';
      const name = $('rm-kd-name').value.trim() || 'Key';
      const prev = { name, color: ed.color };
      const hue = hueOf(prev), p = $('rm-kd-prev');
      p.className = `rm-key rm-kd-prev ${sizeOf(name)}${hue ? ' tint' : ''}`; p.style.cssText = hue ? `--h:${hue}` : '';
      p.innerHTML = `<span>${esc(name)}</span>`;
      const autoHue = HUE[keyToken(name)];
      $('rm-kd-color').querySelector('[data-c=""]').innerHTML = `${autoHue ? `<i class="sw" style="--h:${autoHue}"></i>` : '<i class="sw none"></i>'}By name`;
      let detail;
      try {
        const k = draftCode();
        $('rm-kd-hex').classList.remove('err');
        detail = k.protocol === 'RAW' ? `Raw capture, ${k.pulses.length} pulses · ${(k.pulses.reduce((s, x) => s + Math.abs(x), 0) / 1000).toFixed(1)} ms at ${k.carrierHz / 1000} kHz.`
          : `${k.protocol} ${k.code} · ${IR.describe(k).text}`;
        $('rm-kd-detail').className = 'state';
      } catch (e) {
        if (ed.kind === 'code' && $('rm-kd-hex').value.trim()) $('rm-kd-hex').classList.add('err');
        detail = errText(e); $('rm-kd-detail').className = 'state rm-bad';
      }
      $('rm-kd-detail').textContent = detail;
    }
    $('rm-kd-form').onsubmit = (e) => {
      e.preventDefault();
      const r = current(); if (!r) { kd.close(); return; }
      const name = $('rm-kd-name').value.trim();
      if (!name) { say('rm-kd-status', 'A key needs a name.', 'bad'); $('rm-kd-name').focus(); return; }
      let code;
      try { code = draftCode(); } catch (err) { say('rm-kd-status', errText(err), 'bad'); return; }
      const next = { id: ed.key?.id || ctx.uid(), name: name.slice(0, 40), ...code, ...(ed.color ? { color: ed.color } : {}) };
      if (ed.key) { const i = r.keys.indexOf(ed.key); if (i >= 0) r.keys[i] = next; else r.keys.push(next); toggles.delete(next.id); }
      else r.keys.push(next);
      persist(); kd.close(); renderAll();
      say('rm-status', ed.key ? `Saved “${next.name}”.` : `Added “${next.name}” to ${r.name}.`, 'ok');
    };
    $('rm-kd-cancel').onclick = () => kd.close();
    $('rm-kd-test').onclick = () => {
      let code;
      try { code = draftCode(); } catch (err) { say('rm-kd-status', errText(err), 'bad'); return; }
      fire({ id: ed.key?.id || 'draft', name: $('rm-kd-name').value.trim(), ...code }, { el: $('rm-kd-test'), statusEl: 'rm-kd-status' });
    };
    $('rm-kd-del').onclick = () => {
      const r = current(), k = ed.key; if (!r || !k) return;
      const i = r.keys.indexOf(k); if (i < 0) { kd.close(); return; }
      r.keys.splice(i, 1); persist(); kd.close();
      if (!r.keys.length) mode = 'send';
      renderAll();
      offerUndo(`Deleted “${k.name}”.`, () => { r.keys.splice(Math.min(i, r.keys.length), 0, k); persist(); renderAll(); say('rm-status', `Put “${k.name}” back.`, 'ok'); });
    };
    let undoFn = null;
    function offerUndo(msg, fn) { undoFn = fn; say('rm-status', msg, 'ok'); $('rm-undo').hidden = false; }
    function clearUndo() { undoFn = null; $('rm-undo').hidden = true; }
    $('rm-undo').onclick = () => { const f = undoFn; clearUndo(); f?.(); };
    for (const d of [kd, $('rm-ld')]) d.addEventListener('click', (e) => { if (e.target === d) d.close(); });   // tap outside closes

    $('rm-addcode').onclick = () => { if (current()) openKeyEditor(null); };

    // ------------------------------------------------------------ learn (the Infrared remote app's Learn, in a sheet)
    const ld = $('rm-ld');
    let learner = null, learnTimer = 0, learned = null, learnTo = null;
    async function openLearn() {
      let r = current();
      if (!r) { r = await newRemote(); if (!r) return; }
      learnTo = r.id;
      $('rm-ld-to').textContent = 'to ' + r.name;
      learned = null; learnView('ask'); say('rm-ld-status', '');
      ld.showModal();
      const why = cannot('learn');
      if (why) say('rm-ld-status', why, 'warn');
    }
    $('rm-learn').onclick = openLearn;
    function learnView(m) {   // ask | listening | result
      $('rm-ld-ask').hidden = m === 'result';
      $('rm-ld-res').hidden = m !== 'result';
      $('rm-beam').className = 'rm-beam' + (m === 'listening' ? ' on' : '');
      $('rm-ld-go').textContent = m === 'listening' ? 'Stop' : 'Start listening';
      $('rm-ld-go').classList.toggle('stop', m === 'listening');
      $('rm-ld-title').textContent = m === 'listening' ? 'Listening… press a button on the remote' : 'Point the remote at the board and press a button';
      if (m !== 'listening') $('rm-ld-sub').textContent = "Hold it a hand's width from the board's IR receiver. One short press is enough.";
    }
    $('rm-ld-go').onclick = async () => {
      if (busy === 'learn') { cancelLearn(''); return; }
      const why = cannot('learn');
      if (why) { say('rm-ld-status', why, 'warn'); return; }
      if (busy) return;
      if (!ctx.lock(OWNER, 'Learning')) { const l = ctx.locked(); say('rm-ld-status', `The board is busy${l?.label ? ' (' + l.label.toLowerCase() + ')' : ''}. Stop that first.`, 'warn'); return; }
      busy = 'learn'; say('rm-ld-status', '');
      learner = new Learner(ctx.emw);
      try { await learner.start(); }
      catch (e) { busy = ''; learner = null; ctx.unlock(OWNER); say('rm-ld-status', 'Could not start the receiver: ' + errText(e), 'bad'); return; }
      ctx.log(`remotes: learn, sampling IR_RX (PA${ctx.emw.irRxPin()}) at ${learner.tickUs} µs`);
      learnView('listening');
      learnTimer = setInterval(learnTick, 100);
    };
    function learnTick() {
      if (!learner) return;
      const st = learner.poll(), s = Math.floor(learner.elapsedMs / 1000);
      if (st === 'active') { $('rm-ld-sub').textContent = 'Got a signal…'; $('rm-beam').className = 'rm-beam hit'; }
      else if (st === 'listening') $('rm-ld-sub').textContent = `Waiting for a press · ${s} s`;
      if (st === 'done') finishLearn();
    }
    async function finishLearn() {
      clearInterval(learnTimer);
      const l = learner; learner = null;
      let r = null;
      try { r = await l.stop(); } catch (e) { ctx.log('remotes: learn stop: ' + errText(e)); }
      busy = ''; ctx.unlock(OWNER);
      if (!r) { learnView('ask'); say('rm-ld-status', "Nothing came in. Point the remote at the board's IR receiver and try again.", 'warn'); return; }
      ctx.log(`remotes: learned ${r.protocol} ${r.code || r.pulses.length + ' pulses'}${r.frames ? ` (${r.frames} frame(s))` : ''}`);
      showLearned(r, l.pulses);
    }
    function cancelLearn(msg) {
      clearInterval(learnTimer);
      const l = learner; learner = null;
      if (l) l.stop().catch(() => {});
      if (busy === 'learn') { busy = ''; ctx.unlock(OWNER); }
      learnView('ask');
      say('rm-ld-status', msg || '', msg ? 'warn' : '');
    }
    function showLearned(r, pulses) {
      learned = r.protocol === 'RAW' ? { protocol: 'RAW', pulses: r.pulses, carrierHz: r.carrierHz || 38000 } : { protocol: r.protocol, code: r.code };
      const d = IR.describe(learned);
      learnView('result');
      $('rm-ld-kind').textContent = r.protocol === 'RAW' ? 'Raw' : 'Decoded';
      $('rm-ld-kind').className = 'rm-tag' + (r.protocol === 'RAW' ? ' raw' : '');
      $('rm-ld-proto').textContent = r.protocol === 'RAW' ? 'Unknown protocol' : d.label;
      $('rm-ld-fields').innerHTML = (r.protocol === 'RAW' ? [['pulses', String(r.pulses.length)], ['carrier', (learned.carrierHz / 1000) + ' kHz']] : [...d.parts, ['code', learned.code]])
        .map(([n, v]) => `<div${String(v).length > 6 ? ' class="long"' : ''}><dt>${esc(n)}</dt><dd>${esc(v)}</dd></div>`).join('');
      const dup = store.remotes.flatMap((x) => x.keys.map((k) => [x, k])).find(([, k]) => k.code && k.code === learned.code && k.protocol === learned.protocol);
      $('rm-ld-note').textContent = r.protocol === 'RAW' ? 'Not a protocol this app knows; it will be replayed exactly as captured.'
        : [d.note, dup ? `Already saved as “${dup[1].name}” on ${dup[0].name}.` : ''].filter(Boolean).join(' ');
      $('rm-ld-note').hidden = !$('rm-ld-note').textContent;
      $('rm-ld-name').value = '';
      fillNameChips();
      say('rm-ld-status', '');
      requestAnimationFrame(() => drawWave($('rm-ld-wave'), r.protocol === 'RAW' ? r.pulses : (IR.splitFrames(pulses || [], 20000)[0] || IR.render(learned.protocol, learned.code).pulsesUs)));
    }
    function fillNameChips() {
      const r = store.remotes.find((x) => x.id === learnTo);
      const used = new Set((r ? r.keys : []).map((k) => slotOf(k.name)).filter(Boolean));
      const names = LEARN_NAMES.filter((n) => !used.has(slotOf(n)));
      const digit = [...'1234567890'].find((d) => !used.has(d));
      if (digit) names.push(digit);
      $('rm-ld-names').innerHTML = names.slice(0, 11).map((n) => `<button type="button">${esc(n)}</button>`).join('');
    }
    $('rm-ld-names').onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      $('rm-ld-name').value = b.textContent;
      $('rm-ld-names').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    };
    $('rm-ld-name').oninput = () => $('rm-ld-names').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.textContent === $('rm-ld-name').value));
    let lastWave = null;
    addEventListener('emw-theme', () => { if (ld.open && learned && lastWave) drawWave($('rm-ld-wave'), lastWave); });   // the palette, again
    function drawWave(cv, pulses) {
      lastWave = pulses;
      const dpr = devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
      if (!w || !h) return;
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      const g = cv.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, w, h);
      const total = pulses.reduce((s, x) => s + Math.abs(x), 0); if (!total) return;
      const pad = 10, hi = 14, lo = h - 14, sx = (w - 2 * pad) / total;
      const cs = getComputedStyle(document.documentElement);
      g.strokeStyle = cs.getPropertyValue('--acc').trim(); g.lineWidth = 1.5; g.lineJoin = 'round'; g.beginPath();
      let x = pad; g.moveTo(x, lo);
      for (const p of pulses) { const y = p > 0 ? hi : lo; g.lineTo(x, y); x += Math.abs(p) * sx; g.lineTo(x, y); }
      g.lineTo(x, lo); g.stroke();
      g.fillStyle = cs.getPropertyValue('--mut').trim(); g.font = '11px ui-monospace, "SF Mono", Menlo, Consolas, monospace'; g.textAlign = 'right';
      g.fillText(`${(total / 1000).toFixed(1)} ms`, w - pad, h - 2);
    }
    $('rm-ld-form').onsubmit = (e) => {
      e.preventDefault();
      if (!learned) return;
      const r = store.remotes.find((x) => x.id === learnTo);
      if (!r) { say('rm-ld-status', 'That remote is gone. Close this and open a remote first.', 'bad'); return; }
      const name = ($('rm-ld-name').value.trim() || `Key ${r.keys.length + 1}`).slice(0, 40);
      r.keys.push({ id: ctx.uid(), name, ...learned });
      persist(); renderAll();
      ctx.log(`remotes: saved learned key ${name} on ${r.name}`);
      learned = null; learnView('ask');
      say('rm-ld-status', `Saved “${name}” on ${r.name}. Start listening for the next button, or close.`, 'ok');
    };
    $('rm-ld-test').onclick = () => learned && fire({ id: 'learned', name: $('rm-ld-name').value.trim(), ...learned }, { el: $('rm-ld-test'), statusEl: 'rm-ld-status' });
    $('rm-ld-again').onclick = () => { learned = null; learnView('ask'); say('rm-ld-status', ''); $('rm-ld-go').click(); };
    $('rm-ld-close').onclick = () => ld.close();
    ld.addEventListener('close', () => { if (busy === 'learn') cancelLearn(''); learned = null; });

    // ------------------------------------------------------------ catalogue (IrBrowseActivity: brands -> remotes -> keys)
    const cat = { stage: 'brands', brand: null, entry: null, keys: [], rows: [], fromSearch: false, q: { brands: '', remotes: '' } };
    let qTimer = 0;
    async function openCatalogue() {
      $('rm-main').hidden = true; $('rm-cat').hidden = false;
      section.querySelector(':scope > header').hidden = true;
      scrollTo(0, 0);
      say('rm-cat-status', '');
      if (!lib) {
        catLoading(true, 'Opening the catalogue…');
        try { await openLibrary(); }
        catch (e) { catLoading(false); say('rm-cat-status', 'Could not read the catalogue: ' + errText(e), 'bad'); ctx.log('remotes: catalogue: ' + errText(e)); return; }
        catLoading(false);
      }
      showBrands();
      if (matchMedia('(pointer: fine)').matches) $('rm-cat-q').focus();
    }
    function closeCatalogue() {
      $('rm-cat').hidden = true; $('rm-main').hidden = false;
      section.querySelector(':scope > header').hidden = false;
      scrollTo(0, 0);
    }
    function catLoading(on, text = '') {
      $('rm-cat-load').hidden = !on; $('rm-cat-load-t').textContent = text;
      if (on) { $('rm-cat-list').hidden = true; $('rm-cat-keys').hidden = true; $('rm-cat-empty').hidden = true; $('rm-cat-addbar').hidden = true; }
    }
    function showBrands() {
      cat.stage = 'brands'; cat.brand = null; cat.entry = null;
      $('rm-cat-crumb').textContent = 'Catalogue · offline';
      $('rm-cat-title').textContent = 'Add a remote';
      setQuery(cat.q.brands); catRefresh();
    }
    function showRemotes(brand) {
      cat.stage = 'remotes'; cat.brand = brand; cat.entry = null; cat.fromSearch = false;
      $('rm-cat-crumb').textContent = 'Catalogue';
      $('rm-cat-title').textContent = brand;
      cat.q.remotes = ''; setQuery(''); catRefresh();
      scrollTo(0, 0);
    }
    async function showKeys(entry) {
      cat.stage = 'keys'; cat.entry = entry; cat.keys = [];
      $('rm-cat-crumb').textContent = entry.brand ? 'Catalogue · ' + entry.brand : 'Catalogue';
      $('rm-cat-title').textContent = entry.title;
      setQuery('');
      scrollTo(0, 0);
      catLoading(true, 'Reading its keys…');
      try { cat.keys = await libKeys(entry); }
      catch (e) { catLoading(false); say('rm-cat-status', 'Could not read that remote: ' + errText(e), 'bad'); cat.brand ? showRemotes(cat.brand) : showBrands(); return; }
      if (cat.entry !== entry) return;   // left while it loaded
      catLoading(false); catRefresh();
    }
    function setQuery(v) { $('rm-cat-q').value = v; }
    function catBack() {
      say('rm-cat-status', '');
      if (cat.stage === 'keys') { if (cat.brand && !cat.fromSearch) showRemotes(cat.brand); else showBrands(); }
      else if (cat.stage === 'remotes') showBrands();
      else closeCatalogue();
    }
    $('rm-cat-back').onclick = catBack;
    $('rm-cat-q').addEventListener('input', () => {
      if (cat.stage === 'brands') cat.q.brands = $('rm-cat-q').value; else if (cat.stage === 'remotes') cat.q.remotes = $('rm-cat-q').value;
      clearTimeout(qTimer); qTimer = setTimeout(catRefresh, 120);
    });
    $('rm-cat-q').addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('rm-cat-q').value) catBack(); });
    function catRefresh() {
      if (!lib) return;
      const q = $('rm-cat-q').value.trim().toLowerCase();
      const rows = []; let info = '';
      $('rm-cat-q').hidden = cat.stage === 'keys';
      if (cat.stage === 'brands') {
        if (!q) {
          for (const b of lib.brands) rows.push({ t: b, s: plural(lib.byBrand.get(b)?.length || 0, 'remote'), brand: b });
          info = `${plural(lib.brands.length, 'brand')} · ${plural(lib.remotes.length, 'remote')}, all on this device. Search finds the unbranded ones too.`;
        } else {
          const bs = lib.brands.filter((b) => b.toLowerCase().includes(q));
          for (const b of bs) rows.push({ t: b, s: plural(lib.byBrand.get(b)?.length || 0, 'remote'), brand: b });
          let n = 0;
          for (const e of lib.remotes) {
            if (!e.lc.includes(q)) continue;
            rows.push({ t: e.title, s: plural(e.n, 'key'), entry: e });
            if (++n >= SEARCH_LIMIT) break;
          }
          info = `${plural(bs.length, 'brand')} · ${n >= SEARCH_LIMIT ? `the first ${SEARCH_LIMIT} remotes` : plural(n, 'remote')} match`;
        }
      } else if (cat.stage === 'remotes') {
        const all = lib.byBrand.get(cat.brand) || [];
        for (const e of all) if (!q || e.lc.includes(q)) rows.push({ t: e.label, s: plural(e.n, 'key'), entry: e });
        info = q ? `${plural(rows.length, 'remote')} of ${all.length} match` : `${plural(all.length, 'remote')}. Open one to see its keys before you add it.`;
      }
      cat.rows = rows;
      const keys = cat.stage === 'keys';
      $('rm-cat-list').hidden = keys; $('rm-cat-keys').hidden = !keys;
      if (keys) {
        const protos = [...new Set(cat.keys.map((k) => k.protocol))].join(', ');
        info = `${plural(cat.keys.length, 'key')}${protos ? ' · ' + protos : ''}. Tap a key to try it; add the remote to keep it.`;
        $('rm-cat-keys').innerHTML = cat.keys.map((k, i) => keyCell(k, `data-i="${i}"`)).join('');
      } else {
        $('rm-cat-list').innerHTML = rows.map((r, i) => `<button type="button" class="rm-row" role="listitem" data-i="${i}"><span><b>${esc(r.t)}</b><small>${esc(r.s)}</small></span>${ICON.chev}</button>`).join('');
      }
      $('rm-cat-info').textContent = info;
      $('rm-cat-empty').hidden = keys ? cat.keys.length > 0 : rows.length > 0;
      $('rm-cat-addbar').hidden = !(keys && cat.keys.length);
    }
    $('rm-cat-list').onclick = (e) => {
      const b = e.target.closest('.rm-row'); if (!b) return;
      const row = cat.rows[+b.dataset.i]; if (!row) return;
      say('rm-cat-status', '');
      if (row.brand) showRemotes(row.brand);
      else if (row.entry) {
        // From a label search on the brand stage, back returns to the search, not to a brand list.
        cat.fromSearch = cat.stage === 'brands';
        if (cat.fromSearch) cat.brand = row.entry.brand || null;
        showKeys(row.entry);
      }
    };
    $('rm-cat-keys').onclick = (e) => {
      const b = e.target.closest('[data-i]'); if (!b) return;
      const k = cat.keys[+b.dataset.i]; if (!k) return;
      fire({ id: `cat-${cat.entry.s}-${cat.entry.i}-${b.dataset.i}`, ...k }, { el: b, statusEl: 'rm-cat-status' });
    };
    $('rm-cat-add').onclick = () => {
      const entry = cat.entry; if (!entry || !cat.keys.length) return;
      const r = { id: ctx.uid(), name: uniqueName(entry.title), source: 'EMWaver IR catalogue', keys: cat.keys.map((k) => ({ id: ctx.uid(), name: k.name, protocol: k.protocol, code: k.code })) };
      store.remotes.push(r); openRemote(r); renderAll();
      ctx.log(`remotes: added ${r.name} from the catalogue (${r.keys.length} keys)`);
      closeCatalogue();
      say('rm-status', `Added ${plural(r.keys.length, 'key')} as “${r.name}”. Tap a key to send it.`, 'ok');
    };
    $('rm-browse').onclick = openCatalogue;

    // ------------------------------------------------------------ ready-made remotes (builtin.js)
    $('rm-builtins').innerHTML = BUILTIN.map((b, i) => `<button type="button" data-b="${i}">Add ${esc(b.name)} <small>· ${b.keys.length} keys</small></button>`).join('');
    $('rm-builtins').onclick = (e) => {
      const b = e.target.closest('button[data-b]'); if (!b) return;
      const bi = BUILTIN[+b.dataset.b];
      const r = { id: ctx.uid(), name: uniqueName(bi.name), source: bi.source, keys: bi.keys.map(({ name, protocol, code }) => ({ id: ctx.uid(), name, protocol, code })) };
      store.remotes.push(r); openRemote(r); renderAll();
      ctx.log(`remotes: added built-in ${bi.name} (${bi.keys.length} keys)`);
      say('rm-status', `Added “${r.name}”. Tap a key to send it.`, 'ok');
      $('rm-keys-block').scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    // ------------------------------------------------------------ backup: JSON export / import
    const exportRemote = (r) => ({ name: r.name, ...(r.source ? { source: r.source } : {}), keys: r.keys.map(exportKey) });
    const fileOf = (s) => String(s).replace(/[^a-zA-Z0-9 ._-]/g, '_').trim().replace(/\s+/g, '-') || 'remote';   // RemoteStore.safe()
    function exportData(list) { return JSON.stringify({ format: 'emwaver-ir-remotes', version: 1, exported: new Date().toISOString(), remotes: list.map(exportRemote) }, null, 1); }
    $('rm-export').onclick = () => {
      if (!store.remotes.length) { say('rm-bk-status', 'No remotes to export yet.', 'warn'); return; }
      const name = `emwaver-remotes-${new Date().toISOString().slice(0, 10)}.json`;
      ctx.download(name, new Blob([exportData(store.remotes)], { type: 'application/json' }));
      say('rm-bk-status', `Exported ${plural(store.remotes.length, 'remote')} to ${name}.`, 'ok');
    };
    $('rm-export1').onclick = () => {
      const r = current(); if (!r) { say('rm-bk-status', 'Open a remote first.', 'warn'); return; }
      const name = fileOf(r.name) + '.json';
      ctx.download(name, new Blob([exportData([r])], { type: 'application/json' }));
      say('rm-bk-status', `Exported “${r.name}” to ${name}.`, 'ok');
    };
    // Takes our export (and the Infrared remote app's), a single remote {name, keys|buttons} (the original app's
    // Remote.toJson()), or a bare list of remotes. Keys that cannot be sent are skipped and counted; a remote that is
    // already here key for key is not added twice.
    function importJson(data) {
      const list = Array.isArray(data) ? data : Array.isArray(data?.remotes) ? data.remotes : (data?.keys || data?.buttons) ? [data] : [];
      let remotes = 0, keys = 0, skipped = 0, same = 0, last = null;
      for (const r of list) {
        const raw = r && (Array.isArray(r.keys) ? r.keys : Array.isArray(r.buttons) ? r.buttons : null);
        if (!raw) continue;
        const ks = raw.map(cleanKey);
        skipped += ks.filter((k) => !k).length;
        const good = ks.filter(Boolean);
        const name = String(r.name || 'Imported remote').trim().slice(0, 40) || 'Imported remote';
        const s = good.map(sig).join('|');
        if (store.remotes.some((x) => x.name.replace(/ \d+$/, '') === name.replace(/ \d+$/, '') && x.keys.map(sig).join('|') === s)) { same++; continue; }
        last = { id: ctx.uid(), name: uniqueName(name), keys: good.map((k) => ({ ...k, id: ctx.uid() })), ...(typeof r.source === 'string' && r.source ? { source: r.source.slice(0, 120) } : {}) };
        store.remotes.push(last);
        remotes++; keys += good.length;
      }
      if (last) openRemote(last);
      persist(); renderAll();
      return { remotes, keys, skipped, same };
    }
    function importReport(n) {
      if (!n.remotes && !n.same) return ['Nothing to import in that file.', 'warn'];
      const parts = [];
      if (n.remotes) parts.push(`Imported ${plural(n.remotes, 'remote')}, ${plural(n.keys, 'key')}`);
      if (n.skipped) parts.push(`${n.skipped} key${n.skipped === 1 ? '' : 's'} skipped (not sendable)`);
      if (n.same) parts.push(`${plural(n.same, 'remote')} already here`);
      return [parts.join('; ') + '.', n.remotes ? 'ok' : 'warn'];
    }
    $('rm-import').onclick = async () => {
      const f = await ctx.pickFile('application/json,.json'); if (!f) return;
      try {
        const n = importJson(JSON.parse(await f.text()));
        say('rm-bk-status', ...importReport(n));
        ctx.log(`remotes: import ${f.name}: ${n.remotes} remotes, ${n.keys} keys, ${n.skipped} skipped, ${n.same} already here`);
      } catch (e) { say('rm-bk-status', 'That file is not a remotes export: ' + errText(e), 'bad'); }
    };
    // The Infrared remote app keeps its remotes in this browser too (emw.<app>.remotes, same origin): offer them.
    function irAppStores() {
      const out = [];
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (!/^emw\.[^.]+\.remotes$/.test(k)) continue;
          const v = JSON.parse(localStorage.getItem(k));
          if (v && Array.isArray(v.remotes) && v.remotes.some((r) => Array.isArray(r.keys) && r.keys.length)) out.push(v);
        }
      } catch { /* private mode */ }
      return out;
    }
    $('rm-import-ir').hidden = !irAppStores().length;
    $('rm-import-ir').onclick = () => {
      const all = irAppStores().flatMap((v) => v.remotes.filter((r) => r.keys?.length));
      const n = importJson(all);
      say('rm-bk-status', ...importReport(n));
    };

    // ------------------------------------------------------------ render, lifecycle
    function renderAll() {
      renderList(); renderKeys();
      $('rm-export1').disabled = !current();
      $('rm-add-note').hidden = $('rm-add-acts').hidden = !store.remotes.length;   // the empty state above has them
    }
    if (!current() && store.remotes.length) store.current = [...store.remotes].sort((a, b) => ci(a.name, b.name))[0].id;
    renderAll();

    return {
      show(arg) {
        ctx.needBoard(section);
        if (arg === 'catalogue') openCatalogue();
        else if (arg === 'learn') openLearn();
        else if (arg && typeof arg === 'object' && arg.remote) { const r = store.remotes.find((x) => x.id === arg.remote || x.name === arg.remote); if (r) { openRemote(r); renderAll(); } }
      },
      hide() { if (drag) endDrag(); },
      conn(state) {
        ctx.needBoard(section);
        if (state !== 'ready' && busy === 'learn') cancelLearn('The board went away.');
      },
    };
  },
};
