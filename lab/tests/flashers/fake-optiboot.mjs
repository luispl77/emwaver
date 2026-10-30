// A fake ATmega328P running Optiboot (STK500v1) behind a Web-Serial-like port, for testing stk500.js in node.
// open()/close() create and drop readable/writable streams; setSignals() models the Uno's DTR auto-reset:
// a DTR false→true edge resets the chip into the bootloader. Before that, the "sketch" prints noise.
export class FakeOptiboot {
  constructor({ dead = false, signature = [0x1e, 0x95, 0x0f], baudRate = 115200, flashSize = 32768, corruptRead = null } = {}) {
    this.dead = dead; this.signature = signature; this.baud = baudRate; this.corruptRead = corruptRead;
    this.flash = new Uint8Array(flashSize).fill(0xff);
    this.inBoot = false; this.progmode = false; this.addr = 0; this.rx = [];
    this.log = []; this.left = false; this.dtr = false;
    this.appTimer = null; this.bootTimer = null; this.count = 0; this.lineBuf = '';
    this.readable = null; this.writable = null; this.ctrl = null; this.openBaud = 0;
  }
  getInfo() { return { usbVendorId: 0x2341, usbProductId: 0x0043 }; }
  async open({ baudRate }) {
    if (this.readable) throw new Error('InvalidStateError: port already open');
    this.openBaud = baudRate;
    this.readable = new ReadableStream({ start: (c) => { this.ctrl = c; } });
    this.writable = new WritableStream({ write: (chunk) => this.receive(chunk) });
    if (!this.dead) this.emit(new TextEncoder().encode('emwaver avr alive 7\r\n'));   // stale sketch output
  }
  async close() {
    if (!this.readable) throw new Error('InvalidStateError: port not open');
    if (this.readable.locked || this.writable.locked) throw new Error('InvalidStateError: streams are locked');
    try { this.ctrl.close(); } catch {}
    this.readable = null; this.writable = null; this.ctrl = null;
  }
  async setSignals({ dataTerminalReady }) {
    if (dataTerminalReady === undefined) return;
    if (!this.dtr && dataTerminalReady && !this.dead) {
      this.stopApp(); this.inBoot = true; this.progmode = false; this.rx = []; this.log.push('reset');
      // Optiboot waits for STK500 traffic, then starts the sketch (real: ~1 s; here 400 ms)
      this.bootTimer = setTimeout(() => { if (this.inBoot) { this.inBoot = false; this.startApp(); } }, 400);
      this.bootTimer.unref?.();
    }
    this.dtr = dataTerminalReady;
  }
  emit(bytes, baud = this.baud) {   // a byte sent at another rate than the host's arrives as nothing useful
    if (this.ctrl && this.openBaud === baud) setTimeout(() => { try { this.ctrl && this.ctrl.enqueue(Uint8Array.from(bytes)); } catch {} }, 1);
  }
  // The sketch: like blink.ino at 115200 (5x faster ticks)
  startApp() {
    if (this.dead || this.flash[0] === 0xff) return;
    this.log.push('app'); this.count = 0;
    const say = (s) => this.emit(new TextEncoder().encode(s), 115200);
    say('emwaver avr boot\r\n');
    this.appTimer = setInterval(() => say(`emwaver avr alive ${this.count++}\r\n`), 200);
    this.appTimer.unref?.();
  }
  stopApp() { if (this.appTimer) clearInterval(this.appTimer); this.appTimer = null; }

  receive(chunk) {
    if (this.appTimer && this.openBaud === 115200) {  // the sketch echoes lines
      for (const c of chunk) {
        if (c === 10) { this.emit(new TextEncoder().encode(`echo: ${this.lineBuf}\r\n`), 115200); this.lineBuf = ''; }
        else if (c !== 13) this.lineBuf += String.fromCharCode(c);
      }
      return;
    }
    if (this.dead || !this.inBoot) return;            // the sketch (or nothing) ignores STK500
    clearTimeout(this.bootTimer);
    if (this.openBaud !== this.baud) return;          // wrong rate: the bootloader sees garbage
    for (const b of chunk) this.rx.push(b);
    for (;;) { const n = this.step(); if (!n) break; this.rx.splice(0, n); }
  }
  // Parse one full command from rx; return bytes consumed (0 = need more).
  step() {
    const r = this.rx; if (!r.length) return 0;
    const len = { 0x30: 2, 0x50: 2, 0x51: 2, 0x75: 2, 0x55: 4, 0x41: 3, 0x42: 22, 0x56: 6 }[r[0]];
    const ok = (data = []) => this.emit([0x14, ...data, 0x10]);
    if (r[0] === 0x64 || r[0] === 0x74) {             // PROG_PAGE / READ_PAGE: 0x64 hi lo type [data] 0x20
      if (r.length < 4) return 0;
      const size = (r[1] << 8) | r[2];
      const n = r[0] === 0x64 ? 5 + size : 5;
      if (r.length < n) return 0;
      if (r[n - 1] !== 0x20) { this.emit([0x15]); return n; }
      if (r[3] !== 0x46) throw new Error('fake: only flash memtype supported');
      const a = this.addr * 2;
      if (r[0] === 0x64) {
        if (!this.progmode) throw new Error('fake: PROG_PAGE outside progmode');
        if (a % 128 || size !== 128) throw new Error(`fake: unaligned page write at 0x${a.toString(16)} size ${size}`);
        if (a + size > 32768 - 512) throw new Error('fake: write would overwrite the bootloader');
        this.flash.set(r.slice(4, 4 + size), a); this.log.push(`prog ${a}`);
        ok();
      } else {
        const d = Array.from(this.flash.subarray(a, a + size));
        if (this.corruptRead !== null && a <= this.corruptRead && this.corruptRead < a + size) d[this.corruptRead - a] ^= 0xff;
        this.log.push(`read ${a}`); ok(d);
      }
      return n;
    }
    if (!len) { this.emit([0x15]); return 1; }        // unknown command: NOSYNC, drop a byte
    if (r.length < len) return 0;
    if (r[len - 1] !== 0x20) { this.emit([0x15]); return len; }
    switch (r[0]) {
      case 0x30: ok(); break;
      case 0x50: this.progmode = true; ok(); break;
      case 0x51: this.progmode = false; this.inBoot = false; this.left = true; this.log.push('leave'); ok(); setTimeout(() => this.startApp(), 20); break;
      case 0x75: ok(this.signature); break;
      case 0x55: this.addr = r[1] | (r[2] << 8); ok(); break;
      case 0x41: ok([0x03]); break;
      case 0x42: ok(); break;
      case 0x56: ok([0x00]); break;
    }
    return len;
  }
}
