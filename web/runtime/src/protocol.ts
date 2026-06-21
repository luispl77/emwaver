/*
 * EMWaver wire protocol — the byte-for-byte contract with the firmware.
 *
 * TWO framings live here during the text-protocol migration:
 *
 * 1. Typed WS frames (the EMWaver Air relay path; see esp/.../air_transport.c).
 *    The WebSocket is 8-bit clean and self-length-delimiting, so frames are raw
 *    `[type][payload]` with no envelope:
 *      [0x01] control-binary : 18-byte opcode lane ([op, sub, args...])
 *      [0x02] stream         : raw sample bytes (device -> app)
 *      [0x03] control-text   : UTF-8 CLI command / response
 *    This is the canonical Air contract and the migration target (text).
 *
 * 2. MIDI-SysEx superframe (the USB-CDC serial-client path; see below).
 *    A raw serial byte stream has no length delimiter, so it still needs the
 *    legacy 36-byte superframe (two 18-byte lanes) 7-bit-encoded into 42 bytes
 *    and wrapped as F0 7D 'E' 'M' 'W' <42> F7. Retained only until USB-CDC is
 *    retired (Phase C); not used on the relay.
 *
 * Binary responses carry a status byte first (0x80 = OK, 0x81 = ERR —
 * EMW_RESP_STATUS_* from emw_proto.h), then payload bytes, with no explicit
 * length byte. Text responses are "OK ..."/"ERR ..." lines.
 */

export const LANE_SIZE = 18;
export const FRAME_SIZE = 36; // EMW_USB_FRAME_SIZE: two 18-byte lanes
export const ENCODED_BYTES = 42;
export const SYSEX_BYTES = 48;

/*
 * Typed WebSocket frames (EMWaver Air relay path).
 *
 * The Air dials an outbound WebSocket, which is self-length-delimiting and
 * 8-bit clean, so it needs none of the MIDI-SysEx machinery below (7-bit
 * encoding + F0..F7 envelope) — those exist only because USB-MIDI/BLE-MIDI data
 * bytes must be 7-bit. On the relay we send raw typed frames instead:
 *
 *   [0x01] control-binary : an 18-byte opcode lane (NUL-padded), the legacy
 *                           [op, sub, args...] packet. Kept during migration so
 *                           existing .emw scripts keep working (dual-path).
 *   [0x02] stream         : raw binary sample bytes (device -> app).
 *   [0x03] control-text   : a UTF-8 CLI command (app -> device) or response
 *                           (device -> app). The migration target.
 *
 * The first byte is authoritative: binary opcodes overlap the printable-ASCII
 * range (0x20 ADC, 0x30 UART, 0x50 SPI...), so the device cannot content-sniff
 * text vs binary — the frame type tells it which.
 */
export const FRAME_TYPE_CONTROL = 0x01;
export const FRAME_TYPE_STREAM = 0x02;
export const FRAME_TYPE_CONTROL_TEXT = 0x03;
// Retransmission lanes (app -> device bulk + device -> app flow control):
//   [0x04] tx-data   : raw waveform bytes appended to the device's transmit ring
//   [0x05] tx-credit : u32 LE cumulative bytes the device has clocked out
export const FRAME_TYPE_TX_DATA = 0x04;
export const FRAME_TYPE_TX_CREDIT = 0x05;
// OTA lanes (app -> device bulk image + device -> app progress/credit):
//   [0x06] ota-data     : raw firmware image bytes -> ota_core_write
//   [0x07] ota-progress : u32 LE received bytes + u8 phase (0=writing,1=done,2=error)
export const FRAME_TYPE_OTA_DATA = 0x06;
export const FRAME_TYPE_OTA_PROGRESS = 0x07;

export const OTA_PHASE_WRITING = 0x00;
export const OTA_PHASE_DONE = 0x01;
export const OTA_PHASE_ERROR = 0x02;

export interface ParsedFrame {
  type: number;
  payload: Uint8Array;
}

/** Split a typed WS frame into its 1-byte type and payload. Null if empty. */
export function parseFrame(frame: Uint8Array): ParsedFrame | null {
  if (frame.length < 1) return null;
  return { type: frame[0], payload: frame.subarray(1) };
}

/**
 * Wrap a binary command packet ([op, sub, args...]) in a control-binary frame.
 * The packet is padded to the 18-byte lane so the firmware's handle_binary_packet
 * (which requires length == LANE_SIZE) accepts it.
 */
export function encodeCommandFrame(packet: Uint8Array): Uint8Array {
  if (packet.length > LANE_SIZE) {
    throw new Error(`packet of ${packet.length} bytes exceeds ${LANE_SIZE}-byte lane`);
  }
  const out = new Uint8Array(1 + LANE_SIZE);
  out[0] = FRAME_TYPE_CONTROL;
  out.set(packet, 1);
  return out;
}

/** Wrap a UTF-8 CLI command string in a control-text frame. */
export function encodeTextFrame(text: string): Uint8Array {
  const body = new TextEncoder().encode(text);
  const out = new Uint8Array(1 + body.length);
  out[0] = FRAME_TYPE_CONTROL_TEXT;
  out.set(body, 1);
  return out;
}

/** Wrap raw bytes (status + payload, or sample data) in a frame of the given type. */
export function encodeFrame(type: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(1 + payload.length);
  out[0] = type;
  out.set(payload, 1);
  return out;
}

/** Wrap raw waveform bytes in a tx-data (0x04) frame, app -> device. */
export function encodeTxDataFrame(bytes: Uint8Array): Uint8Array {
  return encodeFrame(FRAME_TYPE_TX_DATA, bytes);
}

/** Wrap raw firmware image bytes in an ota-data (0x06) frame, app -> device. */
export function encodeOtaDataFrame(bytes: Uint8Array): Uint8Array {
  return encodeFrame(FRAME_TYPE_OTA_DATA, bytes);
}

/** Read an ota-progress (0x07) payload: u32 LE received bytes + u8 phase. */
export function parseOtaProgress(payload: Uint8Array): { received: number; phase: number } {
  if (payload.length < 4) return { received: 0, phase: OTA_PHASE_ERROR };
  const received =
    (payload[0] | (payload[1] << 8) | (payload[2] << 16) | (payload[3] << 24)) >>> 0;
  const phase = payload.length >= 5 ? payload[4] : OTA_PHASE_WRITING;
  return { received, phase };
}

/** Read a tx-credit (0x05) payload: u32 LE cumulative bytes consumed, plus an
 *  optional u32 LE live ring occupancy (device runway instrumentation). Older
 *  firmware sends only the 4-byte consumed field, in which case ringCount is -1. */
export function parseTxCredit(payload: Uint8Array): { consumed: number; ringCount: number } {
  if (payload.length < 4) return { consumed: 0, ringCount: -1 };
  const consumed =
    (payload[0] | (payload[1] << 8) | (payload[2] << 16) | (payload[3] << 24)) >>> 0;
  const ringCount =
    payload.length >= 8
      ? (payload[4] | (payload[5] << 8) | (payload[6] << 16) | (payload[7] << 24)) >>> 0
      : -1;
  return { consumed, ringCount };
}

/** Parse a control-binary response payload ([status, payload...]) into a DeviceResponse. */
export function parseResponsePayload(payload: Uint8Array): DeviceResponse {
  const status = payload[0];
  return {
    status,
    ok: status === STATUS_OK,
    payload: payload.subarray(1),
  };
}

/** Decode space-separated hex bytes ("e7 0f") into a Uint8Array. */
export function hexToBytes(hex: string): Uint8Array {
  const tokens = hex.trim().split(/\s+/).filter(Boolean);
  const out = new Uint8Array(tokens.length);
  for (let i = 0; i < tokens.length; i++) {
    out[i] = parseInt(tokens[i], 16) & 0xff;
  }
  return out;
}

/**
 * Parse a text CLI response line ("OK 01", "OK e7 0f", "OK", "ERR msg") into a
 * DeviceResponse. The "OK" payload is the firmware's space-separated hex
 * (command_send_ok), decoded back to the exact bytes the binary path returned.
 */
export function parseTextResponse(line: string): DeviceResponse {
  const t = line.trim();
  if (t === "OK" || t.startsWith("OK ")) {
    const rest = t.slice(2).trim();
    return { status: STATUS_OK, ok: true, payload: rest ? hexToBytes(rest) : new Uint8Array() };
  }
  return { status: STATUS_ERR, ok: false, payload: new Uint8Array() };
}

export const SYSEX_START = 0xf0;
export const SYSEX_VENDOR = 0x7d;
export const SYSEX_END = 0xf7;
// 'E' 'M' 'W'
export const SYSEX_TAG = [0x45, 0x4d, 0x57] as const;

export const STATUS_OK = 0x80; // EMW_RESP_STATUS_OK
export const STATUS_ERR = 0x81; // EMW_RESP_STATUS_ERR

/** Encode a 36-byte superframe into 42 bytes using the firmware's 7-bit scheme. */
export function encodePayload7bit(frame: Uint8Array): Uint8Array {
  if (frame.length !== FRAME_SIZE) {
    throw new Error(`frame must be ${FRAME_SIZE} bytes, got ${frame.length}`);
  }
  const out = new Uint8Array(ENCODED_BYTES);
  let inPos = 0;
  let outPos = 0;
  while (inPos < FRAME_SIZE && outPos < ENCODED_BYTES) {
    let prefix = 0;
    const chunk: number[] = [];
    for (let j = 0; j < 7 && inPos < FRAME_SIZE; j++) {
      const value = frame[inPos++];
      if (value & 0x80) prefix |= 1 << j;
      chunk.push(value & 0x7f);
    }
    out[outPos++] = prefix;
    for (const b of chunk) out[outPos++] = b;
  }
  return out;
}

/** Inverse of encodePayload7bit. Returns null on a malformed payload. */
export function decodePayload7bit(encoded: Uint8Array): Uint8Array | null {
  const out = new Uint8Array(FRAME_SIZE);
  let inPos = 0;
  let outPos = 0;
  while (inPos < ENCODED_BYTES && outPos < FRAME_SIZE) {
    const prefix = encoded[inPos++];
    for (let j = 0; j < 7 && outPos < FRAME_SIZE; j++) {
      if (inPos >= ENCODED_BYTES) return null;
      let v = encoded[inPos++] & 0x7f;
      if (prefix & (1 << j)) v |= 0x80;
      out[outPos++] = v;
    }
  }
  return outPos === FRAME_SIZE ? out : null;
}

/** Wrap a 36-byte superframe in the 48-byte SysEx envelope. */
export function encodeSuperframe(frame: Uint8Array): Uint8Array {
  const sysex = new Uint8Array(SYSEX_BYTES);
  sysex[0] = SYSEX_START;
  sysex[1] = SYSEX_VENDOR;
  sysex[2] = SYSEX_TAG[0];
  sysex[3] = SYSEX_TAG[1];
  sysex[4] = SYSEX_TAG[2];
  sysex.set(encodePayload7bit(frame), 5);
  sysex[SYSEX_BYTES - 1] = SYSEX_END;
  return sysex;
}

/** Unwrap a 48-byte SysEx envelope back to a 36-byte superframe, or null. */
export function decodeSuperframe(sysex: Uint8Array): Uint8Array | null {
  if (sysex.length !== SYSEX_BYTES) return null;
  if (
    sysex[0] !== SYSEX_START ||
    sysex[1] !== SYSEX_VENDOR ||
    sysex[2] !== SYSEX_TAG[0] ||
    sysex[3] !== SYSEX_TAG[1] ||
    sysex[4] !== SYSEX_TAG[2] ||
    sysex[SYSEX_BYTES - 1] !== SYSEX_END
  ) {
    return null;
  }
  return decodePayload7bit(sysex.subarray(5, 5 + ENCODED_BYTES));
}

/** Wrap a binary command packet ([op, sub, args...]) in a command superframe. */
export function encodePacket(packet: Uint8Array): Uint8Array {
  if (packet.length > LANE_SIZE) {
    throw new Error(`packet of ${packet.length} bytes exceeds ${LANE_SIZE}-byte lane`);
  }
  const frame = new Uint8Array(FRAME_SIZE);
  frame.set(packet, 0); // command lane, NUL-padded; stream lane left zero
  return encodeSuperframe(frame);
}

/** Read the binary command-lane packet out of a decoded superframe. */
export function readCommandLane(frame: Uint8Array): Uint8Array {
  return frame.subarray(0, LANE_SIZE);
}

/** True if the command lane carries any non-zero opcode bytes. */
export function hasCommand(frame: Uint8Array): boolean {
  for (let i = 0; i < LANE_SIZE; i++) {
    if (frame[i] !== 0) return true;
  }
  return false;
}

export interface DeviceResponse {
  status: number;
  ok: boolean;
  payload: Uint8Array;
}

/** Max response payload bytes: lane minus the status byte. */
export const MAX_RESPONSE_PAYLOAD = LANE_SIZE - 1;

/** Build a device->app response frame (status, payload). */
export function encodeResponse(status: number, payload: Uint8Array = new Uint8Array()): Uint8Array {
  const frame = new Uint8Array(FRAME_SIZE);
  const len = Math.min(payload.length, MAX_RESPONSE_PAYLOAD);
  frame[0] = status;
  frame.set(payload.subarray(0, len), 1);
  return encodeSuperframe(frame);
}

/** Parse a device->app response frame. */
export function decodeResponse(frame: Uint8Array): DeviceResponse {
  const status = frame[0];
  return {
    status,
    ok: status === STATUS_OK,
    payload: frame.subarray(1, LANE_SIZE),
  };
}
