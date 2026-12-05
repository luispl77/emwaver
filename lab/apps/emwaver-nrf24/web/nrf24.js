// The nRF24L01+ on the EMWaver's CN1 header, through the firmware's NRF24 opcode group (fw 1.0.5: Core/Inc/emw_proto.h
// EMW_OP_NRF24 0xA0, Core/Src/emw_nrf24.c). The module plugs straight in: CE PB6 (pin 3), CSN PA14 (pin 4), SCK/MOSI/
// MISO pins 5/6/7 (SPI1, shared with the CC1101), IRQ PB7 (pin 8, unused: STATUS is polled).
//
//   INIT A0 00 [csn ce]       -> OK status. A0 00 = CSN PA14, CE PB6 (same as A0 00 0E 16). Probes SETUP_AW (writes 1
//                                then 3, reads each back); ERR when nothing answers. Leaves CONFIG 0x0C, CE low.
//   XFER A0 01 n bytes[n]     -> OK rx[n]: one CSN-low SPI transaction (n 1..16), bytes[0] the command, rx[0] STATUS.
//                                Registers, payloads and flushes are all XFERs (below); a payload is at most 15 bytes.
//   CE   A0 02 0|1|2          -> OK: CE low, high, or a 20 us pulse (sends one PTX packet).
//   SCAN A0 03 passes         -> OK {126, 8}, then 8 stream frames [0xC2, i, 16 counts]: counts[ch] = passes (1..32)
//                                in which RPD (carrier >= -64 dBm) was set on RF_CH ch (2400 + ch MHz). ~30 ms a pass.
// Every op but INIT answers ERR until an INIT found the chip. Only CE 1 leaves CE high (Listen), and SCAN ends low.
import { OP, STATUS_OK, STATUS_ERR, EmwError } from './emw.js';

export const SUB = { INIT: 0x00, XFER: 0x01, CE: 0x02, SCAN: 0x03 };
export const SCAN_TAG = 0xc2, CHANNELS = 126, XFER_MAX = 16, PAYLOAD_MAX = 15, PASSES_MAX = 32;
export const FW_NRF24 = '1.0.5';
export const PINS = { csn: 14, ce: 22 };   // PA14 (CN1 pin 4), PB6 (CN1 pin 3)

// Commands (nRF24L01+ product specification 1.0, table 20).
export const CMD = { R_REGISTER: 0x00, W_REGISTER: 0x20, R_RX_PAYLOAD: 0x61, W_TX_PAYLOAD: 0xa0, FLUSH_TX: 0xe1, FLUSH_RX: 0xe2,
  R_RX_PL_WID: 0x60, NOP: 0xff };
// Registers: address, name, width in bytes, what it does (for the register table).
export const REGS = [
  [0x00, 'CONFIG', 1, 'IRQ masks, CRC, power up, RX/TX'], [0x01, 'EN_AA', 1, 'auto-acknowledge per pipe'],
  [0x02, 'EN_RXADDR', 1, 'enabled RX pipes'], [0x03, 'SETUP_AW', 1, 'address width (1 = 3, 2 = 4, 3 = 5 bytes)'],
  [0x04, 'SETUP_RETR', 1, 'retransmit delay and count'], [0x05, 'RF_CH', 1, 'channel: 2400 + n MHz'],
  [0x06, 'RF_SETUP', 1, 'data rate and output power'], [0x07, 'STATUS', 1, 'IRQ flags, RX pipe, TX full'],
  [0x08, 'OBSERVE_TX', 1, 'lost and retransmitted packets'], [0x09, 'RPD', 1, 'received power >= -64 dBm'],
  [0x0a, 'RX_ADDR_P0', 5, 'pipe 0 address'], [0x0b, 'RX_ADDR_P1', 5, 'pipe 1 address'],
  [0x0c, 'RX_ADDR_P2', 1, 'pipe 2 address (low byte)'], [0x0d, 'RX_ADDR_P3', 1, 'pipe 3 address (low byte)'],
  [0x0e, 'RX_ADDR_P4', 1, 'pipe 4 address (low byte)'], [0x0f, 'RX_ADDR_P5', 1, 'pipe 5 address (low byte)'],
  [0x10, 'TX_ADDR', 5, 'transmit address'], [0x11, 'RX_PW_P0', 1, 'pipe 0 payload width'],
  [0x12, 'RX_PW_P1', 1, 'pipe 1 payload width'], [0x13, 'RX_PW_P2', 1, 'pipe 2 payload width'],
  [0x14, 'RX_PW_P3', 1, 'pipe 3 payload width'], [0x15, 'RX_PW_P4', 1, 'pipe 4 payload width'],
  [0x16, 'RX_PW_P5', 1, 'pipe 5 payload width'], [0x17, 'FIFO_STATUS', 1, 'TX and RX FIFO state'],
  [0x1c, 'DYNPD', 1, 'dynamic payload length per pipe'], [0x1d, 'FEATURE', 1, 'dynamic payloads, ACK payloads'],
];
export const REG = Object.fromEntries(REGS.map(([a, n]) => [n, a]));
// RF_SETUP: RF_DR_LOW bit 5, RF_DR_HIGH bit 3, RF_PWR bits 2:1.
export const RATES = [['250k', '250 kbps', 0x20], ['1M', '1 Mbps', 0x00], ['2M', '2 Mbps', 0x08]];
export const POWERS = [[0, '-18 dBm'], [1, '-12 dBm'], [2, '-6 dBm'], [3, '0 dBm']];
export const ST = { RX_DR: 0x40, TX_DS: 0x20, MAX_RT: 0x10 };

const vnum = (v) => (Array.isArray(v) ? v : String(v || '').split('.').map(Number)).slice(0, 3).reduce((a, x) => a * 256 + (Number(x) || 0), 0);
export const fwAtLeast = (info, want) => !!info && vnum(info.version || info.versionText) >= vnum(want);
export const mhz = (ch) => 2400 + ch;
export const hex = (a) => Array.from(a, (b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
// "E7 E7 E7 E7 E7", "e7e7e7e7e7", "E7:E7:…" -> bytes, or null.
export function parseHex(s) {
  const t = String(s || '').replace(/0x/gi, '').replace(/[\s:,-]/g, '');
  if (!t || t.length % 2 || /[^0-9a-f]/i.test(t)) return null;
  return Array.from({ length: t.length / 2 }, (_, i) => parseInt(t.slice(i * 2, i * 2 + 2), 16));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Nrf24Error extends Error {}

export class Nrf24 extends EventTarget {
  constructor(emw) {
    super();
    this.emw = emw;
    this.found = null;     // true after a good INIT, false after a failed one, null before any
    this.status = 0;
    this.listening = false;
    emw.addEventListener('change', () => { if (!emw.ready && this.found !== null) { this.found = null; this.listening = false; this._emit(); } });
  }
  _emit() { this.dispatchEvent(new Event('change')); }

  async req(sub, args = [], opts = { timeout: 1500 }) {
    const r = await this.emw.request([OP.NRF24, sub, ...args], opts);
    if (r[0] === STATUS_OK) return r.subarray(1);
    if (r[0] === STATUS_ERR) throw new Nrf24Error(this.found === false || sub === SUB.INIT ? 'No nRF24 module answered.' : 'The board refused the command.');
    throw new EmwError('Unexpected status 0x' + r[0].toString(16), 'status');
  }

  async init() {
    try {
      const p = await this.req(SUB.INIT, [PINS.csn, PINS.ce]);
      this.found = true; this.status = p[0]; this.listening = false;
      return p[0];
    } catch (e) {
      if (e instanceof Nrf24Error) { this.found = false; this.listening = false; }
      throw e;
    } finally { this._emit(); }
  }
  async ensure() { if (!this.found) await this.init(); }

  // One SPI transaction: [command, ...data] -> [STATUS, ...data read back].
  async xfer(bytes) {
    if (!bytes.length || bytes.length > XFER_MAX) throw new Nrf24Error(`1 to ${XFER_MAX} bytes per transfer.`);
    await this.ensure();
    const p = await this.req(SUB.XFER, [bytes.length, ...bytes]);
    this.status = p[0];
    return Uint8Array.from(p.subarray(0, bytes.length));
  }
  async readReg(reg, n = 1) { return (await this.xfer([CMD.R_REGISTER | reg, ...new Array(n).fill(0xff)])).subarray(1); }
  async writeReg(reg, bytes) { await this.xfer([CMD.W_REGISTER | reg, ...[].concat(bytes)]); }
  async reg(reg) { return (await this.readReg(reg))[0]; }
  async nop() { return (await this.xfer([CMD.NOP]))[0]; }
  async ce(level) { await this.ensure(); await this.req(SUB.CE, [level]); }

  // 126 counts, one per channel (0..passes).
  async scan(passes = 4) {
    await this.ensure();
    const n = Math.max(1, Math.min(PASSES_MAX, passes | 0));
    return this.emw.chunked([OP.NRF24, SUB.SCAN, n], SCAN_TAG, { wait: 400 + n * 60, timeout: 1500 });
  }

  // Every register in REGS: [{ addr, name, bytes }].
  async readAll() {
    const out = [];
    for (const [addr, name, w] of REGS) out.push({ addr, name, bytes: await this.readReg(addr, w) });
    return out;
  }

  // The link two EMWavers share: channel, data rate, power, a 5-byte address on pipe 0 (TX_ADDR = RX_ADDR_P0, so the
  // sender hears the acknowledgement), auto-acknowledge with 15 retries, dynamic payload length, CRC 2 bytes.
  async setup({ channel = 76, rate = '1M', power = 3, address = [0xe7, 0xe7, 0xe7, 0xe7, 0xe7] } = {}) {
    await this.ensure();
    if (this.listening) await this.stopListening();
    const dr = (RATES.find((r) => r[0] === rate) || RATES[1])[2];
    await this.ce(0);
    await this.writeReg(REG.CONFIG, 0x0e);                            // power up, CRC 2 bytes, PTX
    await this.writeReg(REG.SETUP_AW, 0x03);
    await this.writeReg(REG.RF_CH, Math.max(0, Math.min(125, channel | 0)));
    await this.writeReg(REG.RF_SETUP, dr | ((power & 3) << 1));
    await this.writeReg(REG.EN_AA, 0x01);
    await this.writeReg(REG.EN_RXADDR, 0x01);
    await this.writeReg(REG.SETUP_RETR, rate === '250k' ? 0x5f : 0x2f);  // 1500 / 750 us, 15 retries
    await this.writeReg(REG.RX_ADDR_P0, address);
    await this.writeReg(REG.TX_ADDR, address);
    await this.writeReg(REG.FEATURE, 0x04);                           // EN_DPL
    await this.writeReg(REG.DYNPD, 0x01);
    await this.writeReg(REG.STATUS, 0x70);
    await this.xfer([CMD.FLUSH_TX]); await this.xfer([CMD.FLUSH_RX]);
    this._emit();
  }

  // One packet: PTX, payload, a CE pulse, then STATUS until TX_DS (acknowledged) or MAX_RT (no answer).
  async send(bytes) {
    if (!bytes.length || bytes.length > PAYLOAD_MAX) throw new Nrf24Error(`1 to ${PAYLOAD_MAX} bytes per packet here.`);
    await this.ensure();
    if (this.listening) await this.stopListening();
    await this.writeReg(REG.CONFIG, 0x0e);
    await this.writeReg(REG.STATUS, 0x70);
    await this.xfer([CMD.FLUSH_TX]);
    await this.xfer([CMD.W_TX_PAYLOAD, ...bytes]);
    await this.ce(2);
    const t0 = performance.now();
    let st = 0;
    while (performance.now() - t0 < 300) {
      st = await this.nop();
      if (st & (ST.TX_DS | ST.MAX_RT)) break;
      await sleep(5);
    }
    const lost = (await this.reg(REG.OBSERVE_TX)) & 0x0f;
    await this.writeReg(REG.STATUS, 0x70);
    if (!(st & ST.TX_DS)) await this.xfer([CMD.FLUSH_TX]);
    return { acked: !!(st & ST.TX_DS), noAck: !!(st & ST.MAX_RT), retries: lost };
  }

  // Listen: PRX with CE held high until stopListening(). poll() takes what came in.
  async listen() {
    await this.ensure();
    await this.writeReg(REG.CONFIG, 0x0f);
    await this.writeReg(REG.STATUS, 0x70);
    await this.xfer([CMD.FLUSH_RX]);
    await this.ce(1);
    this.listening = true; this._emit();
  }
  async stopListening() {
    try { if (this.emw.ready) await this.ce(0); } finally { this.listening = false; this._emit(); }
  }
  // Packets waiting in the RX FIFO: [{ bytes, pipe }].
  async poll() {
    const out = [];
    for (let i = 0; i < 3; i++) {
      const fifo = await this.reg(REG.FIFO_STATUS);
      if (fifo & 0x01) break;                                           // RX_EMPTY
      const pipe = (this.status >> 1) & 7;
      const w = (await this.xfer([CMD.R_RX_PL_WID, 0xff]))[1];
      if (w > 32) { await this.xfer([CMD.FLUSH_RX]); break; }           // a corrupt width: the spec says flush
      const n = Math.min(w, PAYLOAD_MAX);
      const p = n ? (await this.xfer([CMD.R_RX_PAYLOAD, ...new Array(n).fill(0xff)])).subarray(1) : new Uint8Array(0);
      if (w > n) await this.xfer([CMD.FLUSH_RX]);                       // longer than this app reads: drop the rest
      out.push({ bytes: Uint8Array.from(p), pipe, width: w });
    }
    if (out.length) await this.writeReg(REG.STATUS, ST.RX_DR);
    return out;
  }
}
