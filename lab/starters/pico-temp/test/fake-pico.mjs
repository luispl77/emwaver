// A fake Pico for the page test: a Web-Serial-like port running fw/temp/temp.ino's protocol (hello + state + temp
// when the port opens, temp every <ms>, '?' and 'every'), and a fake RPI-RP2 drive for showDirectoryPicker that
// "flashes" whatever .uf2 is written to it and then shows the running board's port.
const enc = new TextEncoder();

export class FakePico {
  constructor({ running = false, granted = false } = {}) {
    this.granted = granted;
    this.running = running; this.cmds = []; this.every = 1000; this.touched = 0; this.written = null;
    this.readable = null; this.writable = null; this.ctrl = null; this.timer = null; this.lineBuf = ''; this.n = 0;
  }
  getInfo() { return { usbVendorId: 0x2e8a, usbProductId: 0x000a }; }
  async open({ baudRate }) {
    if (this.readable) throw new Error('InvalidStateError: port already open');
    this.readable = new ReadableStream({ start: (c) => { this.ctrl = c; } });
    this.writable = new WritableStream({ write: (chunk) => this.receive(chunk) });
    if (baudRate === 1200) { this.touched++; return; }
    setTimeout(() => { this.say('hello pico-temp 1'); this.state(); this.sample(); this.loop(); }, 60);   // DTR seen
  }
  async close() {
    if (!this.readable) throw new Error('InvalidStateError: port not open');
    if (this.readable.locked || this.writable.locked) throw new Error('InvalidStateError: streams are locked');
    clearTimeout(this.timer); try { this.ctrl.close(); } catch {}
    this.readable = null; this.writable = null; this.ctrl = null;
  }
  say(s) { if (this.ctrl) try { this.ctrl.enqueue(enc.encode(s + '\r\n')); } catch {} }
  state() { this.say(`state ${this.every}`); }
  sample() { this.n++; this.say(`temp ${(27.2 + 0.6 * Math.sin(this.n / 3)).toFixed(1)}`); }
  loop() { clearTimeout(this.timer); this.timer = setTimeout(() => { if (this.ctrl) { this.sample(); this.loop(); } }, this.every); }
  receive(chunk) {
    for (const c of chunk) {
      if (c === 10) { this.command(this.lineBuf.trim()); this.lineBuf = ''; }
      else if (c !== 13) this.lineBuf += String.fromCharCode(c);
    }
  }
  command(l) {
    this.cmds.push(l);
    let m;
    if (l === '?') { this.state(); this.sample(); this.loop(); return; }
    if ((m = /^every (\d+)$/.exec(l))) { this.every = Math.min(60000, Math.max(500, +m[1])); this.state(); this.sample(); this.loop(); return; }
    if (l) this.say('err unknown command: ' + l);
  }
}

// the RPI-RP2 drive: INFO_UF2.TXT, a writable file; after the write the board "reboots" (the drive goes away)
export function fakeDrive(board) {
  let gone = false;
  const dir = {
    name: 'RPI-RP2', kind: 'directory',
    async getFileHandle(name, opts = {}) {
      if (gone) throw new DOMException('gone', 'NotFoundError');
      if (name === 'INFO_UF2.TXT') return { getFile: async () => ({ text: async () => 'UF2 Bootloader v3.0\nModel: Raspberry Pi RP2\nBoard-ID: RPI-RP2\n' }) };
      if (!opts.create) throw new DOMException('no file', 'NotFoundError');
      const parts = [];
      return { createWritable: async () => ({
        write: async (b) => { parts.push(new Uint8Array(b)); },
        close: async () => {
          const all = new Uint8Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0;
          for (const p of parts) { all.set(p, o); o += p.length; }
          board.written = all; gone = true; setTimeout(() => { board.running = true; }, 300);
        },
      }) };
    },
    async *values() { if (gone) throw new DOMException('gone', 'NotFoundError'); },
    async queryPermission() { return 'granted'; }, async requestPermission() { return 'granted'; },
  };
  return dir;
}
