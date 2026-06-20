/*
 * Synchronous command/response transport over a SharedArrayBuffer.
 *
 * The canonical .emw scripts (cc1101, rfid, rfm69, gpio.read) are written
 * sync-first: __emwSendPacket blocks and returns the device reply inline. The
 * browser relay is async, so the engine runs in a Web Worker and blocks on
 * Atomics.wait here, while the main thread performs the WebSocket round-trip and
 * writes the reply back into the same buffer.
 *
 * Layout (one SharedArrayBuffer):
 *   Int32  [SIG]    0 = waiting, 1 = response ready
 *   Int32  [LEN]    response payload length (bytes)
 *   Int32  [STATUS] device status byte (0x80 OK / 0x81 ERR)
 *   bytes  data...  response payload, starting at DATA_OFFSET
 */

export const SIG = 0;
export const LEN = 1;
export const STATUS = 2;

const CTL_INTS = 4; // 16 bytes, keeps the data region 4-byte aligned
export const DATA_OFFSET = CTL_INTS * 4;
export const MAX_PAYLOAD = 62; // one command lane is 18B; 62 covers SPI bursts

export function createTransportSAB(): SharedArrayBuffer {
  return new SharedArrayBuffer(DATA_OFFSET + MAX_PAYLOAD);
}

export function controlView(sab: SharedArrayBuffer): Int32Array {
  return new Int32Array(sab, 0, CTL_INTS);
}

export function dataView(sab: SharedArrayBuffer): Uint8Array {
  return new Uint8Array(sab, DATA_OFFSET, MAX_PAYLOAD);
}

/** Worker side: block until the main thread fulfills the request. */
export function awaitResponse(ctl: Int32Array, data: Uint8Array): { status: number; payload: Uint8Array } {
  // The expected-value check means a reply that lands before we wait is not lost.
  Atomics.wait(ctl, SIG, 0);
  const len = Atomics.load(ctl, LEN);
  const status = Atomics.load(ctl, STATUS);
  return { status, payload: data.slice(0, len) };
}

/** Worker side: arm the buffer before posting the request to the main thread. */
export function armRequest(ctl: Int32Array): void {
  Atomics.store(ctl, SIG, 0);
}

/** Main side: write the device reply and wake the blocked worker. */
export function fulfillResponse(
  ctl: Int32Array,
  data: Uint8Array,
  status: number,
  payload: Uint8Array,
): void {
  const len = Math.min(payload.length, data.length);
  data.set(payload.subarray(0, len), 0);
  Atomics.store(ctl, LEN, len);
  Atomics.store(ctl, STATUS, status);
  Atomics.store(ctl, SIG, 1);
  Atomics.notify(ctl, SIG, 1);
}
