/*
 * CC1101 — pure sub-GHz register/RF library.
 *
 * Ported verbatim (in behaviour) from assets/default-scripts/cc1101.emw: the
 * register address maps, RF math (frequency word, data rate, RX bandwidth, and
 * deviation mantissa/exponent encoders), modulation + per-band TX-power tables,
 * and the known-good preset register sequences.
 *
 * This module performs NO device I/O. It exposes typed constants, encoders, and
 * op-list builders; the Sub-GHz workspace turns a RadioOp[] into SPI transfers
 * over useAirDevice.command(). Keeping the maths here (and tsc-clean) means the
 * register UI in the next phase and any test harness share one source of truth.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Crystal + fixed addresses
// ─────────────────────────────────────────────────────────────────────────────

export const CC1101_F_XTAL_HZ = 26_000_000;
export const CC1101_PATABLE_ADDR = 0x3e;
export const CC1101_PA_TABLE_SIZE = 8;
export const CC1101_FIFO_ADDR = 0x3f;

// ─────────────────────────────────────────────────────────────────────────────
// Register addresses (config 0x00–0x2E, status 0x30–0x3D, plus FIFO/PATABLE)
// ─────────────────────────────────────────────────────────────────────────────

export const CC1101_REG = {
  // Config registers (readable + writable, 0x00–0x2E)
  IOCFG2: 0x00,
  IOCFG1: 0x01,
  IOCFG0: 0x02,
  FIFOTHR: 0x03,
  SYNC1: 0x04,
  SYNC0: 0x05,
  PKTLEN: 0x06,
  PKTCTRL1: 0x07,
  PKTCTRL0: 0x08,
  ADDR: 0x09,
  CHANNR: 0x0a,
  FSCTRL1: 0x0b,
  FSCTRL0: 0x0c,
  FREQ2: 0x0d,
  FREQ1: 0x0e,
  FREQ0: 0x0f,
  MDMCFG4: 0x10,
  MDMCFG3: 0x11,
  MDMCFG2: 0x12,
  MDMCFG1: 0x13,
  MDMCFG0: 0x14,
  DEVIATN: 0x15,
  MCSM2: 0x16,
  MCSM1: 0x17,
  MCSM0: 0x18,
  FOCCFG: 0x19,
  BSCFG: 0x1a,
  AGCCTRL2: 0x1b,
  AGCCTRL1: 0x1c,
  AGCCTRL0: 0x1d,
  WOREVT1: 0x1e,
  WOREVT0: 0x1f,
  WORCTRL: 0x20,
  FREND1: 0x21,
  FREND0: 0x22,
  FSCAL3: 0x23,
  FSCAL2: 0x24,
  FSCAL1: 0x25,
  FSCAL0: 0x26,
  RCCTRL1: 0x27,
  RCCTRL0: 0x28,
  FSTEST: 0x29,
  PTEST: 0x2a,
  AGCTEST: 0x2b,
  TEST2: 0x2c,
  TEST1: 0x2d,
  TEST0: 0x2e,
  // Status registers (read-only, 0x30–0x3D; require the burst bit on read)
  PARTNUM: 0x30,
  VERSION: 0x31,
  FREQEST: 0x32,
  LQI: 0x33,
  RSSI: 0x34,
  MARCSTATE: 0x35,
  WORTIME1: 0x36,
  WORTIME0: 0x37,
  PKTSTATUS: 0x38,
  VCO_VC_DAC: 0x39,
  TXBYTES: 0x3a,
  RXBYTES: 0x3b,
  RCCTRL1_STATUS: 0x3c,
  RCCTRL0_STATUS: 0x3d,
} as const;

export type CC1101RegName = keyof typeof CC1101_REG;

/** Ordered CONFIG register names (matches the .emw register dump order). */
export const CC1101_CONFIG_REGISTERS: readonly CC1101RegName[] = [
  "IOCFG2", "IOCFG1", "IOCFG0", "FIFOTHR", "SYNC1", "SYNC0", "PKTLEN",
  "PKTCTRL1", "PKTCTRL0", "ADDR", "CHANNR", "FSCTRL1", "FSCTRL0", "FREQ2",
  "FREQ1", "FREQ0", "MDMCFG4", "MDMCFG3", "MDMCFG2", "MDMCFG1", "MDMCFG0",
  "DEVIATN", "MCSM2", "MCSM1", "MCSM0", "FOCCFG", "BSCFG", "AGCCTRL2",
  "AGCCTRL1", "AGCCTRL0", "WOREVT1", "WOREVT0", "WORCTRL", "FREND1", "FREND0",
  "FSCAL3", "FSCAL2", "FSCAL1", "FSCAL0", "RCCTRL1", "RCCTRL0", "FSTEST",
  "PTEST", "AGCTEST", "TEST2", "TEST1", "TEST0",
];

/** Ordered STATUS register names. */
export const CC1101_STATUS_REGISTERS: readonly CC1101RegName[] = [
  "PARTNUM", "VERSION", "FREQEST", "LQI", "RSSI", "MARCSTATE", "WORTIME1",
  "WORTIME0", "PKTSTATUS", "VCO_VC_DAC", "TXBYTES", "RXBYTES",
  "RCCTRL1_STATUS", "RCCTRL0_STATUS",
];

/** Name → address, for register-UI lookups. */
export const CC1101_REGISTER_MAP: Readonly<Record<CC1101RegName, number>> = CC1101_REG;

/** Address of a named register, or 0 for an unknown name (mirrors getRegisterAddress). */
export function registerAddress(name: string): number {
  return (CC1101_REGISTER_MAP as Record<string, number>)[name] ?? 0;
}

/** Status registers (0x30–0x3D) must be read with the burst bit set. */
export function isStatusRegister(addr: number): boolean {
  const a = addr & 0xff;
  return a >= 0x30 && a <= 0x3d;
}

/** Config registers occupy 0x00–0x2E. */
export function isConfigRegister(addr: number): boolean {
  const a = addr & 0xff;
  return a >= 0x00 && a <= 0x2e;
}

// ─────────────────────────────────────────────────────────────────────────────
// Strobe commands (0x30–0x3D command-strobe space)
// ─────────────────────────────────────────────────────────────────────────────

export const CC1101_STROBE = {
  SRES: 0x30,
  SFSTXON: 0x31,
  SXOFF: 0x32,
  SCAL: 0x33,
  SRX: 0x34,
  STX: 0x35,
  SIDLE: 0x36,
  SWOR: 0x38,
  SPWD: 0x39,
  SFRX: 0x3a,
  SFTX: 0x3b,
  SWORRST: 0x3c,
  SNOP: 0x3d,
} as const;

export type CC1101StrobeName = keyof typeof CC1101_STROBE;

// ─────────────────────────────────────────────────────────────────────────────
// SPI header-byte encoding (pure — no bus access)
//   bit7 = R/W, bit6 = burst.  Read: 0x80 | (burst?0x40:0).  Write: burst?0x40:0.
// ─────────────────────────────────────────────────────────────────────────────

export function readHeaderByte(addr: number, burst = false): number {
  const a = addr & 0x3f;
  const status = isStatusRegister(addr);
  // Status reads always require the burst bit; config reads set it only for burst.
  const burstBit = status || burst ? 0x40 : 0;
  return (a | 0x80 | burstBit) & 0xff;
}

export function writeHeaderByte(addr: number, burst = false): number {
  return ((addr & 0x3f) | (burst ? 0x40 : 0)) & 0xff;
}

// ─────────────────────────────────────────────────────────────────────────────
// Modulation (MDMCFG2.MOD_FORMAT, bits 6:4)
// ─────────────────────────────────────────────────────────────────────────────

export const CC1101_MOD = {
  FSK2: 0,
  GFSK: 1,
  ASK_OOK: 3,
  FSK4: 4,
  MSK: 7,
} as const;

export type CC1101Modulation = (typeof CC1101_MOD)[keyof typeof CC1101_MOD];

export const CC1101_MODULATION_OPTIONS: readonly { label: string; value: CC1101Modulation }[] = [
  { label: "2-FSK", value: CC1101_MOD.FSK2 },
  { label: "GFSK", value: CC1101_MOD.GFSK },
  { label: "ASK/OOK", value: CC1101_MOD.ASK_OOK },
  { label: "4-FSK", value: CC1101_MOD.FSK4 },
  { label: "MSK", value: CC1101_MOD.MSK },
];

/** Splice a modulation into MDMCFG2 (bits 6:4), preserving the low nibble. */
export function withModulation(mdmcfg2: number, mod: number): number {
  return ((mdmcfg2 & 0x0f) | ((mod & 0x07) << 4)) & 0xff;
}

/** Extract the modulation from an MDMCFG2 value. */
export function modulationFromMdmcfg2(mdmcfg2: number): number {
  return (mdmcfg2 >> 4) & 0x07;
}

/** FREND0 differs for ASK/OOK (needs the extra PA power index). */
export function frend0For(mod: number): number {
  return mod === CC1101_MOD.ASK_OOK ? 0x11 : 0x10;
}

// ─────────────────────────────────────────────────────────────────────────────
// TX power — per-band PATABLE bytes indexed by CC1101_POWER_LEVELS_DBM
// ─────────────────────────────────────────────────────────────────────────────

export const CC1101_POWER_LEVELS_DBM: readonly number[] = [-30, -20, -15, -10, 0, 5, 7, 10];

export type CC1101Band = 315 | 433 | 868 | 915;

export const CC1101_POWER_TABLES: Readonly<Record<CC1101Band, readonly number[]>> = {
  315: [0x12, 0x0d, 0x1c, 0x34, 0x51, 0x85, 0xcb, 0xc2],
  433: [0x12, 0x0e, 0x1d, 0x34, 0x60, 0x84, 0xc8, 0xc0],
  868: [0x03, 0x0f, 0x1e, 0x27, 0x50, 0x81, 0xcb, 0xc2],
  915: [0x03, 0x0e, 0x1e, 0x27, 0x8e, 0xcd, 0xc7, 0xc0],
};

/** Map a frequency (MHz) to its ISM band, or null when outside the supported bands. */
export function bandForFrequencyMHz(mhz: number): CC1101Band | null {
  if (mhz >= 300 && mhz <= 348) return 315;
  if (mhz >= 378 && mhz <= 464) return 433;
  if (mhz >= 779 && mhz <= 899.99) return 868;
  if (mhz >= 900 && mhz <= 928) return 915;
  return null;
}

/** PATABLE byte for a (frequency, dBm) pair, or null if unsupported. */
export function powerSettingByte(mhz: number, dbm: number): number | null {
  const band = bandForFrequencyMHz(mhz);
  if (band === null) return null;
  const idx = CC1101_POWER_LEVELS_DBM.indexOf(dbm);
  if (idx < 0) return null;
  return CC1101_POWER_TABLES[band][idx] & 0xff;
}

/**
 * Build the 8-byte PATABLE for a modulation + power byte. For ASK/OOK the level
 * lands in PATABLE[1] (the "on" slot); every other modulation uses PATABLE[0].
 */
export function paTableFor(mod: number, powerByte: number): number[] {
  const table = new Array<number>(CC1101_PA_TABLE_SIZE).fill(0);
  if (mod === CC1101_MOD.ASK_OOK) table[1] = powerByte & 0xff;
  else table[0] = powerByte & 0xff;
  return table;
}

// ─────────────────────────────────────────────────────────────────────────────
// RF maths — frequency
// ─────────────────────────────────────────────────────────────────────────────

/** FREQ word from a carrier in Hz: round(f * 2^16 / f_xtal). */
export function freqWordFromHz(hz: number): number {
  return Math.round((hz * Math.pow(2, 16)) / CC1101_F_XTAL_HZ) >>> 0;
}

/** Inverse: carrier in Hz from a 24-bit FREQ word. */
export function hzFromFreqWord(word: number): number {
  return (word >>> 0) * (CC1101_F_XTAL_HZ / Math.pow(2, 16));
}

export function freqWordFromMHz(mhz: number): number {
  return freqWordFromHz(mhz * 1e6);
}

export function mhzFromFreqWord(word: number): number {
  return hzFromFreqWord(word) / 1e6;
}

/** Split a carrier (MHz) into the three FREQ register bytes. */
export function freqRegBytes(mhz: number): { freq2: number; freq1: number; freq0: number } {
  const word = freqWordFromMHz(mhz);
  return {
    freq2: (word >> 16) & 0xff,
    freq1: (word >> 8) & 0xff,
    freq0: word & 0xff,
  };
}

/** Carrier (MHz) reconstructed from FREQ2/FREQ1/FREQ0 bytes. */
export function mhzFromFreqRegs(freq2: number, freq1: number, freq0: number): number {
  const word = (((freq2 & 0xff) << 16) | ((freq1 & 0xff) << 8) | (freq0 & 0xff)) >>> 0;
  return mhzFromFreqWord(word);
}

// ─────────────────────────────────────────────────────────────────────────────
// RF maths — data rate (MDMCFG4.DRATE_E, MDMCFG3.DRATE_M)
// ─────────────────────────────────────────────────────────────────────────────

export interface MantExp {
  mantissa: number;
  exponent: number;
}

/** Best (m,e) for a target bit rate, exhaustive over e:0..15, m:0..255. */
export function encodeDataRate(bps: number): MantExp {
  const target = (bps * Math.pow(2, 28)) / CC1101_F_XTAL_HZ;
  let bestM = 0;
  let bestE = 0;
  let bestDiff = Number.MAX_VALUE;
  for (let e = 0; e <= 15; e += 1) {
    for (let m = 0; m <= 255; m += 1) {
      const current = (256 + m) * Math.pow(2, e);
      const diff = Math.abs(current - target);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestM = m;
        bestE = e;
      }
    }
  }
  return { mantissa: bestM, exponent: bestE };
}

export function dataRateFromMantExp(m: number, e: number): number {
  return ((256 + m) * Math.pow(2, e) * CC1101_F_XTAL_HZ) / Math.pow(2, 28);
}

/** Splice a data-rate exponent into MDMCFG4 (low nibble), keeping the bandwidth bits. */
export function withDrateExponent(mdmcfg4: number, exponent: number): number {
  return ((mdmcfg4 & 0xf0) | (exponent & 0x0f)) & 0xff;
}

// ─────────────────────────────────────────────────────────────────────────────
// RF maths — RX channel bandwidth (MDMCFG4.CHANBW_E bits7:6, CHANBW_M bits5:4)
// ─────────────────────────────────────────────────────────────────────────────

export function bandwidthHzFromExpMant(exp: number, mant: number): number {
  return CC1101_F_XTAL_HZ / (8.0 * (4.0 + mant) * Math.pow(2, exp));
}

/** Best (exp,mant) for a target RX bandwidth in Hz, over exp:0..3, mant:0..3. */
export function encodeBandwidth(hz: number): MantExp {
  let bestExp = 0;
  let bestMant = 0;
  let bestDiff = Number.MAX_VALUE;
  for (let exp = 0; exp <= 3; exp += 1) {
    for (let mant = 0; mant <= 3; mant += 1) {
      const bwHz = bandwidthHzFromExpMant(exp, mant);
      const diff = Math.abs(bwHz - hz);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestExp = exp;
        bestMant = mant;
      }
    }
  }
  return { mantissa: bestMant, exponent: bestExp };
}

/** Compose MDMCFG4 from bandwidth (exp,mant) and a data-rate exponent. */
export function mdmcfg4From(bwExp: number, bwMant: number, drateExp: number): number {
  return (((bwExp & 0x03) << 6) | ((bwMant & 0x03) << 4) | (drateExp & 0x0f)) & 0xff;
}

// ─────────────────────────────────────────────────────────────────────────────
// RF maths — deviation (DEVIATN.DEVIATION_E bits6:4, DEVIATION_M bits2:0)
// ─────────────────────────────────────────────────────────────────────────────

export function deviationHzFromExpMant(exp: number, mant: number): number {
  return (8 + mant) * Math.pow(2, exp) * (CC1101_F_XTAL_HZ / Math.pow(2, 17));
}

/** Best (exp,mant) for a target deviation in Hz, over exp:0..7, mant:0..7. */
export function encodeDeviation(hz: number): MantExp {
  let bestE = 0;
  let bestM = 0;
  let bestDiff = Number.MAX_VALUE;
  for (let e = 0; e <= 7; e += 1) {
    for (let m = 0; m <= 7; m += 1) {
      const current = deviationHzFromExpMant(e, m);
      const diff = Math.abs(current - hz);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestE = e;
        bestM = m;
      }
    }
  }
  return { mantissa: bestM, exponent: bestE };
}

/** DEVIATN register byte for a target deviation in Hz. */
export function deviatnRegByte(hz: number): number {
  const { mantissa, exponent } = encodeDeviation(hz);
  return ((exponent << 4) | (mantissa & 0x07)) & 0xff;
}

// ─────────────────────────────────────────────────────────────────────────────
// Radio operations — a typed op list the workspace replays over SPI.
// ─────────────────────────────────────────────────────────────────────────────

export type RadioOp =
  | { kind: "strobe"; cmd: number; note?: string }
  | { kind: "write"; addr: number; value: number; note?: string }
  | { kind: "burst"; addr: number; data: number[]; note?: string };

export function strobe(cmd: number, note?: string): RadioOp {
  return { kind: "strobe", cmd, note };
}
export function write(addr: number, value: number, note?: string): RadioOp {
  return { kind: "write", addr, value: value & 0xff, note };
}
export function burst(addr: number, data: number[], note?: string): RadioOp {
  return { kind: "burst", addr, data: data.map((v) => v & 0xff), note };
}

/** The cc1101ApplyDefaults() register block, as ordered writes. */
export function defaultConfigWrites(): RadioOp[] {
  const R = CC1101_REG;
  return [
    write(R.FSCTRL1, 0x06),
    write(R.MDMCFG1, 0x02),
    write(R.MDMCFG0, 0xf8),
    write(R.CHANNR, 0x00),
    write(R.DEVIATN, 0x47),
    write(R.MCSM0, 0x18),
    write(R.FOCCFG, 0x16),
    write(R.BSCFG, 0x1c),
    write(R.AGCCTRL2, 0xc7),
    write(R.AGCCTRL1, 0x00),
    write(R.AGCCTRL0, 0xb2),
    write(R.FREND1, 0x56),
    write(R.FSCAL3, 0xe9),
    write(R.FSCAL2, 0x2a),
    write(R.FSCAL1, 0x00),
    write(R.FSCAL0, 0x1f),
    write(R.FSTEST, 0x59),
    write(R.TEST2, 0x81),
    write(R.TEST1, 0x35),
    write(R.TEST0, 0x09),
    write(R.PKTCTRL0, 0x00),
    write(R.PKTCTRL1, 0x04),
    write(R.ADDR, 0x00),
    write(R.PKTLEN, 0xff),
  ];
}

/** GDO2/GDO1/GDO0 IOCFG writes. */
export function setGdoWrites(gdo2: number, gdo1: number, gdo0: number): RadioOp[] {
  return [
    write(CC1101_REG.IOCFG2, gdo2),
    write(CC1101_REG.IOCFG1, gdo1),
    write(CC1101_REG.IOCFG0, gdo0),
  ];
}

/** Write the three FREQ registers for a carrier, then re-calibrate (SIDLE + SCAL). */
export function setFrequencyOps(mhz: number): RadioOp[] {
  const { freq2, freq1, freq0 } = freqRegBytes(mhz);
  return [
    write(CC1101_REG.FREQ2, freq2),
    write(CC1101_REG.FREQ1, freq1),
    write(CC1101_REG.FREQ0, freq0),
    strobe(CC1101_STROBE.SIDLE),
    strobe(CC1101_STROBE.SCAL),
  ];
}

/** MDMCFG4/MDMCFG3 writes for a data rate (bandwidth nibble left as-is via 0). */
export function setDataRateOps(bps: number, keepBandwidthBits = 0): RadioOp[] {
  const { mantissa, exponent } = encodeDataRate(bps);
  const mdmcfg4 = withDrateExponent(keepBandwidthBits & 0xf0, exponent);
  return [write(CC1101_REG.MDMCFG4, mdmcfg4), write(CC1101_REG.MDMCFG3, mantissa & 0xff)];
}

/** Modulation + TX-power writes (MDMCFG2, FREND0, and the 8-byte PATABLE burst). */
export function setModulationAndPowerOps(
  mhz: number,
  mod: number,
  dbm: number,
  currentMdmcfg2 = 0,
): RadioOp[] | null {
  const powerByte = powerSettingByte(mhz, dbm);
  if (powerByte === null) return null;
  return [
    write(CC1101_REG.MDMCFG2, withModulation(currentMdmcfg2, mod)),
    write(CC1101_REG.FREND0, frend0For(mod)),
    burst(CC1101_PATABLE_ADDR, paTableFor(mod, powerByte)),
  ];
}

/**
 * The known-good ASK/OOK 433.92 MHz, 100 kbps preset (applyCommonAsk43392_100k).
 * Reset → defaults → PKTCTRL0 async → GDO0=serial data → 433.92 MHz → 100 kbps →
 * ASK/OOK @ the given power.
 */
export function askOok43392Preset(dbm = 10): RadioOp[] {
  const ops: RadioOp[] = [
    strobe(CC1101_STROBE.SRES, "reset"),
    ...defaultConfigWrites(),
    write(CC1101_REG.PKTCTRL0, 0x32, "async serial, infinite length"),
    ...setGdoWrites(0x2e, 0x2e, 0x0d),
    ...setFrequencyOps(433.92),
    ...setDataRateOps(100000),
  ];
  const modPower = setModulationAndPowerOps(433.92, CC1101_MOD.ASK_OOK, dbm);
  if (modPower) ops.push(...modPower);
  return ops;
}

/** Init the radio for OOK receive on 433.92 (preset + strobe SRX). GDO0 = modem out. */
export function initRxAsk433Ops(dbm = 10): RadioOp[] {
  return [...askOok43392Preset(dbm), strobe(CC1101_STROBE.SRX, "enter RX")];
}

/** Init the radio for OOK transmit on 433.92 (preset + strobe STX). GDO0 = modem in. */
export function initTxAsk433Ops(dbm = 10): RadioOp[] {
  return [...askOok43392Preset(dbm), strobe(CC1101_STROBE.STX, "enter TX")];
}

/** Return to IDLE. */
export function idleOps(): RadioOp[] {
  return [strobe(CC1101_STROBE.SIDLE, "idle")];
}

/**
 * Fixed-length packet-mode init (packetInitFixed): reset, flush TX, synchronous
 * fixed-length packets, MDMCFG2 modulation = ASK/OOK (0x30 in bits6:4), carrier,
 * and data rate. `payloadLen` sets PKTLEN.
 */
export function packetModeInitOps(mhz: number, bps: number, payloadLen: number): RadioOp[] {
  const { freq2, freq1, freq0 } = freqRegBytes(mhz);
  const { mantissa, exponent } = encodeDataRate(bps);
  return [
    strobe(CC1101_STROBE.SRES, "reset"),
    strobe(CC1101_STROBE.SIDLE),
    strobe(CC1101_STROBE.SFTX, "flush TX FIFO"),
    write(CC1101_REG.PKTCTRL1, 0x04),
    write(CC1101_REG.PKTCTRL0, 0x00, "fixed length"),
    write(CC1101_REG.PKTLEN, payloadLen & 0xff),
    // Force MDMCFG2 modulation bits to ASK/OOK; caller merges the current value.
    write(CC1101_REG.MDMCFG2, withModulation(0, CC1101_MOD.ASK_OOK)),
    write(CC1101_REG.FREQ2, freq2),
    write(CC1101_REG.FREQ1, freq1),
    write(CC1101_REG.FREQ0, freq0),
    write(CC1101_REG.MDMCFG4, withDrateExponent(0, exponent)),
    write(CC1101_REG.MDMCFG3, mantissa & 0xff),
  ];
}

// ─────────────────────────────────────────────────────────────────────────────
// Small formatting helpers reused by the register/status UI.
// ─────────────────────────────────────────────────────────────────────────────

/** Two-digit uppercase hex byte (mirrors toHexByte). */
export function toHexByte(n: number): string {
  const v = n & 0xff;
  const s = v.toString(16).toUpperCase();
  return s.length === 1 ? "0" + s : s;
}

export function formatFrequencyMHz(mhz: number): string {
  return Number.isFinite(mhz) ? mhz.toFixed(6) : "--";
}

export function formatBandwidthKHz(khz: number): string {
  return Number.isFinite(khz) ? khz.toFixed(1) : "--";
}
