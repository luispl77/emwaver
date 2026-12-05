// The MIFARE key both card tabs use: 12 hex digits and Key A / Key B, kept in this browser (ctx.save 'key') and in step
// between the tabs (ctx.emit 'key').
import { fromHex, DEFAULT_KEY } from '../mifare.js';
import { KEY_A, KEY_B } from '../rfid.js';

export function keyHtml(p) {
  return `<div class="grid2 kf">
    <label class="f" title="The sector key, 12 hex digits. New cards use FFFFFFFFFFFF.">Key <input id="${p}-key" class="mono" maxlength="17" spellcheck="false" autocomplete="off" autocapitalize="characters" placeholder="${DEFAULT_KEY}"></label>
    <div class="f"><span>Key slot</span><span class="pills kf-ab" id="${p}-kt" role="radiogroup" aria-label="Key slot">
      <button type="button" role="radio" data-kt="A" title="Authenticate with key A">Key A</button>
      <button type="button" role="radio" data-kt="B" title="Authenticate with key B">Key B</button></span></div>
  </div>`;
}

export function bindKey(section, ctx, p) {
  const inp = section.querySelector(`#${p}-key`), ab = section.querySelector(`#${p}-kt`);
  let k = { hex: DEFAULT_KEY, type: 'A', ...(ctx.saved('key', {}) || {}) };
  const render = () => {
    if (document.activeElement !== inp) inp.value = k.hex;
    for (const b of ab.querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.kt === k.type));
    const bytes = fromHex(inp.value);
    inp.classList.toggle('err', !(bytes && bytes.length === 6));
  };
  const set = (patch) => { k = { ...k, ...patch }; ctx.save('key', k); ctx.emit('key', k); };
  inp.oninput = () => { const v = inp.value.replace(/[^0-9a-fA-F]/g, '').toUpperCase(); set({ hex: v }); render(); };
  inp.onblur = render;
  ab.onclick = (e) => { const b = e.target.closest('button'); if (b) { set({ type: b.dataset.kt }); render(); } };
  ctx.on('key', (v) => { k = v; render(); });
  render();
  return {
    // { key: Uint8Array(6), kt: 0x60|0x61, hex, type } or throws with a message for the status line
    get() {
      const key = fromHex(k.hex);
      if (!key || key.length !== 6) throw new Error('The key is 12 hex digits (6 bytes).');
      return { key, kt: k.type === 'B' ? KEY_B : KEY_A, hex: k.hex.toUpperCase(), type: k.type };
    },
    disable(d) { inp.disabled = d; for (const b of ab.querySelectorAll('button')) b.disabled = d; },
  };
}
