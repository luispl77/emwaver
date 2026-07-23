/*
 * cc1101Device — the async CC1101 executor that turns the pure cc1101.ts data
 * and op-lists into real device I/O over the Air relay's text CLI.
 *
 * The firmware exposes dedicated, register-accurate `cc1101 …` verbs (see
 * esp/main/libraries/cc1101.c). This module is a thin, framework-agnostic
 * (no React) wrapper that:
 *   - formats each verb's exact argument syntax, and
 *   - parses each verb's exact text response.
 *
 * Argument syntax notes (from command_registry.c parse_cli_command):
 *   - The command line is space-split, so a `--data=` HEX arg must NOT contain
 *     spaces; cli_parse_hex_bytes tokenises on ",:", so we join bytes with ",".
 *   - INT args are strtol(base 0): decimal or 0x-prefixed hex both parse. We
 *     send decimal.
 *   - `set_freq --mhz=` and `set_mod --mod=` are STRING args.
 *
 * Response syntax (command_send_ok / command_send_ok_str, text transport):
 *   - `read`      -> "OK <hh>"            (one hex byte)
 *   - `read_burst`-> "OK <hh> <hh> …"     (len hex bytes)
 *   - `get_mod`   -> "OK <hh>"            (one hex byte: MDMCFG2[6:4])
 *   - `get_freq`  -> "OK 433.920000"      (DECIMAL string — not hex!)
 *   - `get_datarate` -> "OK 100000"       (DECIMAL string — not hex!)
 *   - everything else (init/write/strobe/apply_defaults/set_*) -> "OK"
 *
 * Because get_freq / get_datarate return decimal strings, they are read via the
 * raw sendText() runner and parsed here; the hex-decoding command() runner is
 * used for every verb whose OK payload is space-separated hex.
 */

import type { DeviceResponse } from "@/runtime/src/protocol.ts";
import {
  CC1101_REG,
  CC1101_STROBE,
  CC1101_MOD,
  CC1101_PATABLE_ADDR,
  CC1101_PA_TABLE_SIZE,
  CC1101_CONFIG_REGISTERS,
  CC1101_STATUS_REGISTERS,
  registerAddress,
  isStatusRegister,
  mhzFromFreqRegs,
  dataRateFromMantExp,
  type CC1101RegName,
  type CC1101StrobeName,
  type RadioOp,
} from "@/lib/emwaver/subghz/cc1101.ts";

// ─────────────────────────────────────────────────────────────────────────────
// Runner contract — satisfied directly by useAir() (command + sendText).
// ─────────────────────────────────────────────────────────────────────────────

export interface Cc1101Runner {
  /** Send a verb and hex-decode its "OK …" payload; rejects on "ERR …". */
  command(cmd: string): Promise<DeviceResponse>;
  /** Send a verb and return the raw reply line (for decimal-string replies). */
  sendText(cmd: string): Promise<string>;
}

/** A register may be addressed by number or by its CC1101_REG name. */
export type RegRef = number | CC1101RegName;

/** The full register snapshot readAllRegisters() returns. */
export interface Cc1101RegisterDump {
  /** Config-register address (0x00–0x2E) → byte value. */
  config: Record<number, number>;
  /** Status-register address (0x30–0x3D) → byte value. */
  status: Record<number, number>;
  /** The 8 PATABLE bytes (index 0–7). */
  patable: number[];
}

export type ProgressFn = (done: number, total: number) => void;

/** Numeric modulation (MDMCFG2[6:4]) → the `set_mod --mod=` string the firmware parses. */
const MOD_NAME: Readonly<Record<number, string>> = {
  [CC1101_MOD.FSK2]: "2fsk",
  [CC1101_MOD.GFSK]: "gfsk",
  [CC1101_MOD.ASK_OOK]: "ask",
  [CC1101_MOD.FSK4]: "4fsk",
  [CC1101_MOD.MSK]: "msk",
};

/** IOCFG register address for a GDO index (0→GDO0/IOCFG0, 1→GDO1, 2→GDO2). */
const GDO_IOCFG_ADDR: Readonly<Record<number, number>> = {
  0: CC1101_REG.IOCFG0,
  1: CC1101_REG.IOCFG1,
  2: CC1101_REG.IOCFG2,
};

/** Join bytes as comma-separated 2-digit hex for a `--data=` HEX arg. */
function toDataArg(bytes: readonly number[]): string {
  return bytes.map((b) => (b & 0xff).toString(16).padStart(2, "0")).join(",");
}

/** Resolve a RegRef to a numeric address; throws on an unknown name. */
function resolveAddr(ref: RegRef): number {
  if (typeof ref === "number") return ref & 0xff;
  const addr = registerAddress(ref);
  if (addr === 0 && ref !== "IOCFG2") {
    throw new Error(`unknown register: ${ref}`);
  }
  return addr & 0xff;
}

// ─────────────────────────────────────────────────────────────────────────────
// The executor.
// ─────────────────────────────────────────────────────────────────────────────

export class Cc1101Device {
  private readonly run: Cc1101Runner;

  constructor(runner: Cc1101Runner) {
    this.run = runner;
  }

  /** Reset/announce the CC1101 helper (cc1101 init). */
  async init(): Promise<void> {
    await this.run.command("cc1101 init");
  }

  /** Write the known-good default config block (cc1101 apply_defaults). */
  async applyDefaults(): Promise<void> {
    await this.run.command("cc1101 apply_defaults");
  }

  /** Fire a command strobe by name (e.g. "SRX") or raw byte (0x30–0x3D). */
  async strobe(cmd: CC1101StrobeName | number): Promise<void> {
    const code = typeof cmd === "number" ? cmd & 0xff : CC1101_STROBE[cmd];
    await this.run.command(`cc1101 strobe --cmd=${code}`);
  }

  /** Read a single register (config uses READ_SINGLE, status uses READ_BURST on-device). */
  async readReg(ref: RegRef): Promise<number> {
    const addr = resolveAddr(ref);
    const r = await this.run.command(`cc1101 read --reg=${addr}`);
    return r.payload.length > 0 ? r.payload[0] & 0xff : 0;
  }

  /** Write a single config register. */
  async writeReg(addr: number, value: number): Promise<void> {
    await this.run.command(`cc1101 write --reg=${addr & 0xff} --val=${value & 0xff}`);
  }

  /** Burst-read `len` bytes starting at `addr` (auto-increment on-device). */
  async readBurst(addr: number, len: number): Promise<number[]> {
    if (len <= 0) return [];
    const r = await this.run.command(`cc1101 read_burst --reg=${addr & 0xff} --len=${len & 0xff}`);
    return Array.from(r.payload, (b) => b & 0xff);
  }

  /** Burst-write bytes starting at `addr` (e.g. the 8-byte PATABLE). */
  async writeBurst(addr: number, bytes: readonly number[]): Promise<void> {
    if (bytes.length === 0) return;
    await this.run.command(`cc1101 write_burst --reg=${addr & 0xff} --data=${toDataArg(bytes)}`);
  }

  /**
   * Read every config (0x00–0x2E) + status (0x30–0x3D) register and the 8-byte
   * PATABLE. Config is pulled in burst chunks (fewer round-trips); status
   * registers are read singly (they do not auto-increment); PATABLE is one
   * burst. `onProgress(done, total)` fires per register/chunk.
   */
  async readAllRegisters(onProgress?: ProgressFn): Promise<Cc1101RegisterDump> {
    const config: Record<number, number> = {};
    const status: Record<number, number> = {};

    const total = CC1101_CONFIG_REGISTERS.length + CC1101_STATUS_REGISTERS.length + CC1101_PA_TABLE_SIZE;
    let done = 0;
    onProgress?.(0, total);

    // Config 0x00–0x2E in burst chunks.
    const CONFIG_LEN = 0x2f; // 0x00..0x2E inclusive
    const CHUNK = 8;
    for (let base = 0; base < CONFIG_LEN; base += CHUNK) {
      const len = Math.min(CHUNK, CONFIG_LEN - base);
      const bytes = await this.readBurst(base, len);
      for (let i = 0; i < len; i += 1) {
        config[base + i] = (bytes[i] ?? 0) & 0xff;
      }
      done += len;
      onProgress?.(done, total);
    }

    // Status 0x30–0x3D individually.
    for (const name of CC1101_STATUS_REGISTERS) {
      const addr = registerAddress(name);
      status[addr] = await this.readReg(addr);
      done += 1;
      onProgress?.(done, total);
    }

    // PATABLE (0x3E) — 8-byte burst.
    const patable = await this.readBurst(CC1101_PATABLE_ADDR, CC1101_PA_TABLE_SIZE);
    while (patable.length < CC1101_PA_TABLE_SIZE) patable.push(0);
    done += CC1101_PA_TABLE_SIZE;
    onProgress?.(done, total);

    return { config, status, patable: patable.slice(0, CC1101_PA_TABLE_SIZE) };
  }

  /** Set the carrier (MHz); the firmware re-calibrates for the band. */
  async setFreqMHz(mhz: number): Promise<void> {
    await this.run.command(`cc1101 set_freq --mhz=${mhz}`);
  }

  /** Set the data rate (bps); the firmware solves DRATE_E/DRATE_M. */
  async setDataRate(bps: number): Promise<void> {
    await this.run.command(`cc1101 set_datarate --bps=${Math.round(bps)}`);
  }

  /** Set the modulation format (MDMCFG2[6:4] + FREND0), preserving other MDMCFG2 bits. */
  async setModulation(mod: number): Promise<void> {
    const name = MOD_NAME[mod & 0x07];
    if (!name) throw new Error(`unsupported modulation: ${mod}`);
    await this.run.command(`cc1101 set_mod --mod=${name}`);
  }

  /**
   * Set modulation + TX power together (the firmware picks the per-band PATABLE
   * byte for `dbm` and writes MDMCFG2/FREND0/PATABLE). `mod` is numeric (0–7),
   * `dbm` must be one of CC1101_POWER_LEVELS_DBM.
   */
  async setModPower(mod: number, dbm: number): Promise<void> {
    await this.run.command(`cc1101 set_mod_power --mod=${mod & 0x07} --dbm=${dbm}`);
  }

  /** Set one GDO pin's IOCFG (index 0/1/2 → GDO0/GDO1/GDO2) to `cfg`. */
  async setGdo(index: number, cfg: number): Promise<void> {
    const addr = GDO_IOCFG_ADDR[index];
    if (addr === undefined) throw new Error(`GDO index out of range: ${index}`);
    await this.writeReg(addr, cfg);
  }

  /** Set all three GDO pins at once via the firmware `set_gdo` verb (gdo2,gdo1,gdo0). */
  async setGdoAll(gdo2: number, gdo1: number, gdo0: number): Promise<void> {
    await this.run.command(`cc1101 set_gdo --data=${toDataArg([gdo2, gdo1, gdo0])}`);
  }

  /** Read the carrier back from FREQ2/1/0 (register-accurate; avoids the decimal-string reply). */
  async getFreqMHz(): Promise<number> {
    const freq2 = await this.readReg(CC1101_REG.FREQ2);
    const freq1 = await this.readReg(CC1101_REG.FREQ1);
    const freq0 = await this.readReg(CC1101_REG.FREQ0);
    return mhzFromFreqRegs(freq2, freq1, freq0);
  }

  /** Read the carrier via the firmware `get_freq` verb (decimal-string reply). */
  async getFreqMHzReported(): Promise<number> {
    const line = (await this.run.sendText("cc1101 get_freq")).trim();
    if (!line.startsWith("OK")) throw new Error(`device rejected: cc1101 get_freq (${line})`);
    const v = parseFloat(line.slice(2).trim());
    return Number.isFinite(v) ? v : NaN;
  }

  /** Read the data rate back from MDMCFG4/MDMCFG3 (register-accurate). */
  async getDataRate(): Promise<number> {
    const mdmcfg4 = await this.readReg(CC1101_REG.MDMCFG4);
    const mdmcfg3 = await this.readReg(CC1101_REG.MDMCFG3);
    return Math.round(dataRateFromMantExp(mdmcfg3 & 0xff, mdmcfg4 & 0x0f));
  }

  /** Read the data rate via the firmware `get_datarate` verb (decimal-string reply). */
  async getDataRateReported(): Promise<number> {
    const line = (await this.run.sendText("cc1101 get_datarate")).trim();
    if (!line.startsWith("OK")) throw new Error(`device rejected: cc1101 get_datarate (${line})`);
    const v = parseInt(line.slice(2).trim(), 10);
    return Number.isFinite(v) ? v : NaN;
  }

  /** Read the modulation (MDMCFG2[6:4]) via the firmware `get_mod` verb (hex byte). */
  async getModulation(): Promise<number> {
    const r = await this.run.command("cc1101 get_mod");
    return r.payload.length > 0 ? r.payload[0] & 0x07 : 0;
  }

  /** Probe the VERSION status register (0x31). Expect 0x14 for a genuine CC1101. */
  async probeVersion(): Promise<number> {
    return this.readReg(CC1101_REG.VERSION);
  }

  /** Probe the PARTNUM status register (0x30). */
  async probePartnum(): Promise<number> {
    return this.readReg(CC1101_REG.PARTNUM);
  }

  /**
   * Replay a RadioOp[] (from cc1101.ts preset builders) over the executor, in
   * order. `onProgress(done, total)` fires after each op.
   */
  async runOps(ops: readonly RadioOp[], onProgress?: ProgressFn): Promise<void> {
    const total = ops.length;
    let done = 0;
    onProgress?.(0, total);
    for (const op of ops) {
      switch (op.kind) {
        case "strobe":
          await this.strobe(op.cmd);
          break;
        case "write":
          await this.writeReg(op.addr, op.value);
          break;
        case "burst":
          await this.writeBurst(op.addr, op.data);
          break;
      }
      done += 1;
      onProgress?.(done, total);
    }
  }
}

/** Convenience factory: `const dev = createCc1101Device(useAir())`. */
export function createCc1101Device(runner: Cc1101Runner): Cc1101Device {
  return new Cc1101Device(runner);
}

/** Re-export the status-register predicate for UI grouping. */
export { isStatusRegister };
