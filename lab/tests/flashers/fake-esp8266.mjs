// A fake ESP8266 board (NodeMCU v3 / Wemos D1 mini on a CH340, ESP-12E, 4 MB) behind a Web-Serial-like port, for
// testing esptool-js 0.7.0 and the esp8266-nodemcu page without hardware. Runs in node 22 and in Chromium.
// It is the FakeESP32 (same auto-reset circuit: RST low while RTS && !DTR; GPIO0 low on RST rising = DTR && !RTS
// → ROM download mode; same stub protocol) with what the ESP8266 does differently:
//  - CHIP_DETECT_MAGIC_REG (0x40001000) reads 0xfff0c101, the value esptool-js maps to ESP8266ROM;
//  - the ROM answers with 2 status bytes (the ESP32 ROM sends 4) and knows no GET_SECURITY_INFO (0x14), no MD5,
//    no CHANGE_BAUDRATE: those need the stub (esptool-js uploads it before using them);
//  - efuses at 0x3ff00050.. give "ESP8266EX" (not ESP8285) and a MAC 18:fe:34:..; UART_CLKDIV (0x60000014) = 451
//    is what a 26 MHz crystal gives at 115200, as on every NodeMCU / D1 mini;
//  - SPI W0 (0x60000240) holds a W25Q32 JEDEC id (4 MB) for esptool-js's flash-id read;
//  - flash writes start at 0x0 (one image: eboot in the first 4 KB, the app image at 0x1000);
//  - on every reset the ROM prints its boot lines at 74880 baud: a host at 115200 receives garbage bytes.
import { FakeESP32 } from './fake-esp32.mjs';

const ROM_BOOT_APP = '\r\n ets Jan  8 2013,rst cause:2, boot mode:(3,6)\r\n\r\nload 0x4010f000, len 3424, room 16 \r\ntail 0\r\nchksum 0x2e\r\nload 0x3fff20b8, len 40, room 8 \r\ntail 0\r\nchksum 0x2b\r\ncsum 0x2b\r\nv00059ac0\r\n~ld\r\n';
const ROM_BOOT_DL = '\r\n ets Jan  8 2013,rst cause:2, boot mode:(1,7)\r\n\r\n';

export class FakeESP8266 extends FakeESP32 {
  // secInfoReply: how the ROM refuses GET_SECURITY_INFO — 'invalid' (a reply with another opcode and status 1/0x05,
  // what esptool expects from old ROMs) or 'echo' (the same opcode with status 1/0x05). esptool-js falls back to the
  // magic register either way; both are tested.
  constructor({ secInfoReply = 'invalid', ...opts } = {}) {
    super(opts);
    this.secInfoReply = secInfoReply;
  }
  getInfo() { return { usbVendorId: 0x1a86, usbProductId: 0x7523 }; }   // CH340

  raw(bytes) {   // bytes on the wire whatever the host's baud
    if (!this.ctrl) return;
    const b = Uint8Array.from(bytes);
    setTimeout(() => { try { this.ctrl && this.ctrl.enqueue(b); } catch {} }, 1);
  }
  emit74880(text) {   // the ROM's boot print: readable only by a host opened at 74880
    if (!this.ctrl) return;
    if (this.openBaud === 74880) { this.raw(new TextEncoder().encode(text)); return; }
    this.raw(Array.from(text, (c, i) => (c.charCodeAt(0) * 0x9d + i * 7 + 0x31) & 0xff).filter((_, i) => i % 3 !== 2));
  }
  reply(op, val = 0, data = [], status = [0, 0]) {   // ESP8266 ROM and stub: 2 status bytes
    const body = [...data, ...status];
    this.sendFrame([0x01, op, body.length & 0xff, body.length >> 8, ...[val & 0xff, (val >>> 8) & 0xff, (val >>> 16) & 0xff, (val >>> 24) & 0xff], ...body]);
  }

  boot(download) {
    this.resets++; this.stub = false; this.baud = 115200; this.defl = null;
    this.events.push(download ? 'boot:download' : 'boot:app');
    this.emit74880(download ? ROM_BOOT_DL : ROM_BOOT_APP);
    if (download) { this.mode = 'rom'; return; }
    this.mode = 'app'; this.baud = this.appBaud;
    if (this.flash[0] !== 0xe9 || this.flash[0x1000] !== 0xe9) return;   // no eboot / no app: the ROM loops quietly
    this.count = 0;
    setTimeout(() => this.emitText('\r\nemwaver esp8266 boot\r\n'), 5);
    this.timer = setInterval(() => this.emitText(`emwaver esp8266 alive ${this.count++}\r\n`), 200);   // 5x faster than the real 1 s
    this.timer.unref?.();
  }

  async command(f) {
    if (f[0] !== 0x00 || f.length < 8) return;
    const op = f[1];
    if (!this.stub && [0x14, 0x13, 0x0f].includes(op)) {   // not in the ESP8266 ROM
      this.events.push('rom unsupported 0x' + op.toString(16));
      if (op === 0x14 && this.secInfoReply === 'echo') this.reply(op, 0, [], [1, 0x05]);
      else this.sendFrame([0x01, 0x00, 2, 0, 0, 0, 0, 0, 1, 0x05]);
      return;
    }
    if (this.stub && op === 0x14) { this.reply(op, 0, [], [1, 0x05]); return; }
    return super.command(f);
  }

  async commitDefl() {
    const D = this.defl; D.done = true;
    const total = D.parts.reduce((s, p) => s + p.length, 0), all = new Uint8Array(total);
    let o = 0; for (const p of D.parts) { all.set(p, o); o += p.length; }
    const ds = new DecompressionStream('deflate');
    const data = new Uint8Array(await new Response(new Blob([all]).stream().pipeThrough(ds)).arrayBuffer());
    if (data.length !== D.size) throw new Error(`inflated ${data.length} bytes, begin said ${D.size}`);
    if (D.offset + data.length > this.flash.length) throw new Error('write past the end of the 4 MB flash');
    this.flash.set(data, D.offset);
    this.writes.push({ offset: D.offset, size: data.length });
  }

  readReg(a) {
    switch (a) {
      case 0x40001000: return 0xfff0c101;   // CHIP_DETECT_MAGIC_REG: ESP8266
      case 0x60000014: return 451;          // UART_CLKDIV: 26 MHz crystal at 115200
      case 0x3ff00050: return 0xa6000000;   // efuse 0: bit 4 clear (not an ESP8285); MAC byte 5 = 0xa6
      case 0x3ff00054: return 0x0000c3d4;   // efuse 1: OUI selector 0 → 18:fe:34, MAC bytes 3-4
      case 0x3ff00058: return 0;            // efuse 2: bit 16 clear (not an ESP8285)
      case 0x3ff0005c: return 0;            // efuse 3: no custom OUI
      case 0x60000240: return 0x1640ef;     // SPI W0 after RDID: Winbond W25Q32, 4 MB
      default: return 0;                    // SPI_CMD busy bit clear, anything else zero
    }
  }
}
