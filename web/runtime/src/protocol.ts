/*
 * EMWaver Air wire protocol — TypeScript port of the firmware SysEx superframe.
 *
 * This is the canonical, byte-for-byte definition of what travels over the
 * outbound-wss link between an EMWaver Air and the emwaver.ai web app, relayed
 * by the pairing relay. It mirrors esp/main/libraries/wifi_transport.c so the
 * existing firmware command modules are reused unchanged.
 *
 * Frame model (unchanged from the legacy transports):
 *   - A 36-byte "superframe" = two 18-byte lanes:
 *       bytes  0..17  command lane  (binary opcode packet [op, sub, args...], the
 *                                    exact bytes the emw-protocol bootstrap module
 *                                    builds, e.g. [0x10, 0x03, pin] for gpio high)
 *       bytes 18..35  stream lane   (bulk sample/retransmit data; unused for control)
 *   - The superframe is 7-bit encoded into 42 bytes and wrapped in a 48-byte
 *     MIDI-SysEx envelope: F0 7D 'E' 'M' 'W' <42 encoded> F7.
 *
 * Responses reuse the same envelope; the decoded superframe carries a status
 * byte in frame[0] (0x80 = OK, 0x81 = ERR — EMW_RESP_STATUS_* from emw_proto.h,
 * the exact bytes init.c's send_binary_ok/err emit), then the payload bytes
 * starting at frame[1]. The rest of the 18-byte lane is NUL-padded; callers
 * read the specific bytes they expect for each command (e.g. gpio read →
 * payload[0]). There is no explicit length byte — this matches the real
 * firmware's send_binary_ok/err which does frame[0]=status; memcpy(&frame[1],
 * payload, len).
 */

export const LANE_SIZE = 18;
export const FRAME_SIZE = 36; // EMW_USB_FRAME_SIZE: two 18-byte lanes
export const ENCODED_BYTES = 42;
export const SYSEX_BYTES = 48;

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
