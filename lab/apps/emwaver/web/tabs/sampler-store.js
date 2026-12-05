// Saved Sampler signals: the Android app's signals/ folder of .raw files, here in IndexedDB.
// A capture is up to the buffer limit (1 MB at the largest setting, 384 KB by default) and base64 in localStorage
// would be ~1.4 chars per byte stored as UTF-16 against a ~5 M-char origin quota, so a handful of signals would fill
// it. IndexedDB keeps the bytes as they are (a Uint8Array), with a quota in the hundreds of MB.
// If IndexedDB cannot be opened (some private modes), it falls back to ctx.save/ctx.saved with base64 ('sm.sig.*').
//
// Records: { name: 'signal1.raw', bytes: Uint8Array, size, savedAt (ms), tickUs }
// The 'kv' store keeps the working buffer across reloads: key 'work' -> { bytes, name, dirty, tickUs }.

const APP = (typeof location !== 'undefined' && location.pathname.split('/')[2]) || 'app';
const DB = `emw.${APP}.sampler`;

export function b64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
export function unb64(s) {
  const bin = atob(s || ''), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export class SignalStore {
  constructor(ctx) { this.ctx = ctx; this.db = null; this.fallback = false; this._open = null; }

  open() {
    if (this._open) return this._open;
    this._open = new Promise((resolve) => {
      let r;
      try { r = indexedDB.open(DB, 1); } catch { this.fallback = true; resolve(); return; }
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains('signals')) db.createObjectStore('signals', { keyPath: 'name' });
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      };
      r.onsuccess = () => { this.db = r.result; resolve(); };
      r.onerror = r.onblocked = () => { this.fallback = true; resolve(); };
    });
    return this._open;
  }

  _tx(store, mode = 'readonly') { return this.db.transaction(store, mode).objectStore(store); }

  // Metadata only, sorted by name (Android: Collections.sort over the .raw file names).
  async list() {
    await this.open();
    let rows;
    if (this.fallback) rows = (this.ctx.saved('sm.sigs', []) || []).map((m) => ({ ...m }));
    else {
      rows = [];
      await new Promise((res, rej) => {
        const c = this._tx('signals').openCursor();
        c.onsuccess = () => { const cur = c.result; if (!cur) return res(); const v = cur.value; rows.push({ name: v.name, size: v.size, savedAt: v.savedAt, tickUs: v.tickUs }); cur.continue(); };
        c.onerror = () => rej(c.error);
      });
    }
    return rows.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }

  async get(name) {
    await this.open();
    if (this.fallback) { const s = this.ctx.saved('sm.sig.' + name, null); return s == null ? null : { name, bytes: unb64(s) }; }
    return (await req(this._tx('signals').get(name))) || null;
  }

  async put(name, bytes, tickUs = 5) {
    await this.open();
    const rec = { name, bytes: bytes.slice(), size: bytes.length, savedAt: Date.now(), tickUs };
    if (this.fallback) {
      this.ctx.save('sm.sig.' + name, b64(bytes));
      if (this.ctx.saved('sm.sig.' + name, null) == null) throw new Error('This browser has no room left for the signal.');
      const idx = (this.ctx.saved('sm.sigs', []) || []).filter((m) => m.name !== name);
      idx.push({ name, size: rec.size, savedAt: rec.savedAt, tickUs });
      this.ctx.save('sm.sigs', idx);
      return;
    }
    await req(this._tx('signals', 'readwrite').put(rec));
  }

  async has(name) { return (await this.list()).some((m) => m.name === name); }

  async remove(name) {
    await this.open();
    if (this.fallback) {
      this.ctx.save('sm.sig.' + name, null);
      try { localStorage.removeItem(`emw.${APP}.sm.sig.${name}`); } catch {}
      this.ctx.save('sm.sigs', (this.ctx.saved('sm.sigs', []) || []).filter((m) => m.name !== name));
      return;
    }
    await req(this._tx('signals', 'readwrite').delete(name));
  }

  async rename(from, to) {
    const rec = await this.get(from);
    if (!rec) throw new Error('Signal file not found');
    if (await this.has(to)) throw new Error('A signal with this name already exists');
    await this.put(to, rec.bytes, rec.tickUs || 5);
    await this.remove(from);
  }

  // The working buffer (what the chart shows), so a reload of the page loses nothing.
  async saveWork(work) {
    await this.open();
    if (this.fallback) { this.ctx.save('sm.work', work ? { ...work, bytes: work.bytes.length <= 262144 ? b64(work.bytes) : '' } : null); return; }
    try { await req(this._tx('kv', 'readwrite').put(work, 'work')); } catch { /* quota: the saved signals still are */ }
  }
  async loadWork() {
    await this.open();
    if (this.fallback) { const w = this.ctx.saved('sm.work', null); return w && w.bytes ? { ...w, bytes: unb64(w.bytes) } : null; }
    try { return (await req(this._tx('kv').get('work'))) || null; } catch { return null; }
  }
}
