// A fake classic ESP32 DevKit behind a Web-Serial-like port, for testing esptool-js and the template page
// without hardware. Runs in node 22 and in Chromium (no node imports).
//  - DevKit auto-reset circuit: EN low while RTS && !DTR; on EN rising, IO0 low (DTR && !RTS) → ROM download mode,
//    else the "app" boots (prints like blink.ino if a valid image sits at 0x10000).
//  - ROM: SYNC (8 replies), READ_REG/WRITE_REG, GET_SECURITY_INFO unsupported (as on ESP32), MEM_* (stub upload),
//    then the "stub": OHAI, CHANGE_BAUDRATE, SPI_ATTACH/SET_PARAMS, FLASH_DEFL_BEGIN/DATA/END, SPI_FLASH_MD5.
//  - A byte only gets through when the host's open() baud equals the chip's current baud.
const SLIP_END = 0xc0, SLIP_ESC = 0xdb;
const le32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const u32 = (v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
const hexToBytes = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)));

async function inflate(bytes) {   // zlib stream (pako.deflate output) → bytes
  const ds = new DecompressionStream('deflate');
  const out = new Response(new Blob([bytes]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}

export class FakeESP32 {
  constructor({ md5, flashSize = 4 * 1024 * 1024, autoReset = true, appBaud = 115200 } = {}) {
    this.md5 = md5; this.autoReset = autoReset; this.appBaud = appBaud;
    this.flash = new Uint8Array(flashSize).fill(0xff);
    this.mode = 'app'; this.baud = appBaud; this.stub = false;
    this.dtr = false; this.rts = false; this.en = true;
    this.readable = null; this.writable = null; this.ctrl = null; this.openBaud = 0;
    this.rx = []; this.inFrame = false; this.esc = false;
    this.events = []; this.lineBuf = ''; this.timer = null; this.count = 0;
    this.defl = null; this.writes = []; this.resets = 0;
  }
  getInfo() { return { usbVendorId: 0x10c4, usbProductId: 0xea60 }; }

  // ---------- Web Serial surface ----------
  async open({ baudRate }) {
    if (this.readable) throw new DOMException('The port is already open.', 'InvalidStateError');
    this.openBaud = baudRate;
    this.readable = new ReadableStream({ start: (c) => { this.ctrl = c; } });
    this.writable = new WritableStream({ write: (chunk) => this.receive(chunk) });
    await this.setSignals({ dataTerminalReady: true, requestToSend: true });   // the OS raises both on open
  }
  async close() {
    if (!this.readable) throw new DOMException('The port is already closed.', 'InvalidStateError');
    if (this.readable.locked || this.writable.locked) throw new DOMException('Cannot cancel a locked stream', 'InvalidStateError');
    try { this.ctrl.close(); } catch {}
    this.readable = null; this.writable = null; this.ctrl = null;
    await this.setSignals({ dataTerminalReady: false, requestToSend: false });
  }
  async setSignals(s) {
    if (s.dataTerminalReady !== undefined) this.dtr = s.dataTerminalReady;
    if (s.requestToSend !== undefined) this.rts = s.requestToSend;
    if (!this.autoReset) return;
    const en = !(this.rts && !this.dtr);
    if (!en && this.en) { this.stopApp(); this.mode = 'reset'; }
    if (en && !this.en) this.boot(this.dtr && !this.rts);
    this.en = en;
  }
  pressReset({ boot = false } = {}) { this.stopApp(); this.boot(boot); }   // the EN (and BOOT) buttons

  // ---------- chip ----------
  emit(bytes) {
    if (!this.ctrl || this.openBaud !== this.baud) return;   // wrong host baud: the host sees nothing useful
    const b = Uint8Array.from(bytes);
    setTimeout(() => { try { this.ctrl && this.ctrl.enqueue(b); } catch {} }, 1);
  }
  emitText(s) { this.emit(new TextEncoder().encode(s)); }
  sendFrame(payload) {
    const out = [SLIP_END];
    for (const x of payload) { if (x === SLIP_END) out.push(SLIP_ESC, 0xdc); else if (x === SLIP_ESC) out.push(SLIP_ESC, 0xdd); else out.push(x); }
    out.push(SLIP_END); this.emit(out);
  }
  reply(op, val = 0, data = [], status = [0, 0]) {
    const body = [...data, ...(this.stub ? status : [...status, 0, 0])];
    this.sendFrame([0x01, op, body.length & 0xff, body.length >> 8, ...u32(val), ...body]);
  }

  boot(download) {
    this.resets++; this.stub = false; this.baud = 115200; this.defl = null;
    this.events.push(download ? 'boot:download' : 'boot:app');
    this.emitText('ets Jun  8 2016 00:22:57\r\n\r\nrst:0x1 (POWERON_RESET),boot:' + (download ? '0x3 (DOWNLOAD_BOOT(UART0/UART1/SDIO_REI_REO_V2))\r\nwaiting for download\r\n' : '0x13 (SPI_FAST_FLASH_BOOT)\r\n'));
    if (download) { this.mode = 'rom'; return; }
    this.mode = 'app'; this.baud = this.appBaud;
    if (this.flash[0x1000] !== 0xe9 || this.flash[0x10000] !== 0xe9) { this.emitText('flash read err, 1000\r\n'); return; }
    this.count = 0;
    setTimeout(() => this.emitText('\r\nemwaver esp32 boot\r\n'), 5);
    this.timer = setInterval(() => this.emitText(`emwaver esp32 alive ${this.count++}\r\n`), 200);   // 5x faster than the real 1 s
    this.timer.unref?.();
  }
  stopApp() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  receive(chunk) {
    if (this.openBaud !== this.baud) return;   // garbage at the wrong rate
    if (this.mode === 'app') {
      for (const c of chunk) {
        if (c === 10) { this.emitText(`echo: ${this.lineBuf}\r\n`); this.lineBuf = ''; }
        else if (c !== 13) this.lineBuf += String.fromCharCode(c);
      }
      return;
    }
    if (this.mode !== 'rom') return;
    for (const c of chunk) {   // SLIP decode
      if (c === SLIP_END) {
        if (this.inFrame && this.rx.length) { const f = Uint8Array.from(this.rx); this.rx = []; this.queue = (this.queue || Promise.resolve()).then(() => this.command(f)).catch((e) => { this.events.push('fake error: ' + e.message); }); }
        this.inFrame = true; this.rx = []; continue;
      }
      if (!this.inFrame) continue;
      if (this.esc) { this.rx.push(c === 0xdc ? SLIP_END : c === 0xdd ? SLIP_ESC : c); this.esc = false; }
      else if (c === SLIP_ESC) this.esc = true;
      else this.rx.push(c);
    }
  }

  async command(f) {
    if (f[0] !== 0x00 || f.length < 8) return;
    const op = f[1], len = f[2] | (f[3] << 8), chk = le32(f, 4), d = f.subarray(8, 8 + len);
    if (d.length !== len) { this.reply(op, 0, [], [1, 0x06]); return; }
    switch (op) {
      case 0x08: if (!this.stub) for (let i = 0; i < 8; i++) this.reply(op, 0x20120707); else this.reply(op, 0); break;
      case 0x0a: this.reply(op, this.readReg(le32(d, 0))); break;
      case 0x09: this.reply(op); break;
      case 0x14: if (this.stub) this.reply(op, 0, [], [1, 0x05]); else this.sendFrame([0x01, 0x00, 4, 0, 0, 0, 0, 0, 1, 0x05, 0, 0]); break;   // unsupported on ESP32 ROM
      case 0x05: this.memSize = le32(d, 0); this.reply(op); break;
      case 0x07: this.reply(op); break;
      case 0x06: this.reply(op); this.stub = true; this.events.push('stub'); setTimeout(() => this.sendFrame([...new TextEncoder().encode('OHAI')]), 5); break;
      case 0x0f: { const nb = le32(d, 0); this.reply(op); setTimeout(() => { this.baud = nb; this.events.push('baud ' + nb); }, 2); break; }
      case 0x0d: case 0x0b: this.reply(op); break;
      case 0x10: {
        if (!this.stub) { this.reply(op, 0, [], [1, 0x07]); break; }
        const size = le32(d, 0), blocks = le32(d, 4), offset = le32(d, 12);
        this.defl = { size, blocks, offset, seq: 0, parts: [] }; this.reply(op); break;
      }
      case 0x11: {
        const n = le32(d, 0), seq = le32(d, 4), payload = d.subarray(16, 16 + n);
        let x = 0xef; for (const b of payload) x ^= b;
        if (!this.defl || seq !== this.defl.seq || payload.length !== n || x !== chk) { this.reply(op, 0, [], [1, 0x07]); break; }
        this.defl.parts.push(payload.slice()); this.defl.seq++;
        if (this.defl.seq === this.defl.blocks) await this.commitDefl();
        this.reply(op); break;
      }
      case 0x12: if (this.defl && !this.defl.done) await this.commitDefl(); this.reply(op); break;
      case 0x13: {
        const addr = le32(d, 0), size = le32(d, 4);
        const h = this.md5(this.flash.subarray(addr, addr + size));
        if (this.stub) this.reply(op, 0, [...hexToBytes(h)]); else this.reply(op, 0, [...new TextEncoder().encode(h)]);
        break;
      }
      default: this.reply(op, 0, [], [1, 0x05]);
    }
  }
  async commitDefl() {
    const D = this.defl; D.done = true;
    const total = D.parts.reduce((s, p) => s + p.length, 0), all = new Uint8Array(total);
    let o = 0; for (const p of D.parts) { all.set(p, o); o += p.length; }
    const data = await inflate(all);
    if (data.length !== D.size) throw new Error(`inflated ${data.length} bytes, begin said ${D.size}`);
    if (D.offset < 0x1000) throw new Error('write below 0x1000 on a classic ESP32');
    this.flash.set(data, D.offset);
    this.writes.push({ offset: D.offset, size: data.length });
  }
  readReg(a) {
    if (a === 0x40001000) return 0x00f01d83;      // CHIP_DETECT_MAGIC_REG: ESP32
    if (a === 0x3ff40014) return 347;             // UART_CLKDIV: 40 MHz crystal at 115200
    if (a === 0x3ff5a004) return 0x0000a8c0;      // efuse MAC words (any value)
    if (a === 0x3ff5a008) return 0x00243c11;
    return 0;                                     // SPI_CMD busy bit clear, efuses zero (ESP32-D0WD rev0)
  }
}
