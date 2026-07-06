/*
 * Synchronous workspace-file transport over a SharedArrayBuffer — the FS
 * sibling of sync-transport.ts.
 *
 * .emw scripts call FS.readDir/readBytes/writeText/… synchronously, but the
 * workspace lives behind the async /api/files HTTP surface. So the engine
 * worker posts an {type:"fs-op"} message and blocks on Atomics.wait here while
 * the main thread performs the fetch and writes the result back. A separate,
 * much larger buffer than the command transport: one response can carry a whole
 * file (per-file cap 2 MiB) or a directory listing, so no chunking is needed.
 *
 * Layout (one SharedArrayBuffer):
 *   Int32  [FS_SIG]    0 = waiting, 1 = response ready
 *   Int32  [FS_LEN]    response payload length (bytes)
 *   Int32  [FS_STATUS] FS_* status code below
 *   bytes  data...     response payload, starting at FS_DATA_OFFSET
 *
 * Response payload encodings by op:
 *   read       raw file bytes
 *   readDir    UTF-8 JSON array of descendant file paths relative to the dir
 *              ("" lists the whole workspace)
 *   write / remove / ensureDir   empty
 */

export const FS_SIG = 0;
export const FS_LEN = 1;
export const FS_STATUS = 2;

const FS_CTL_INTS = 4; // 16 bytes, keeps the data region 4-byte aligned
export const FS_DATA_OFFSET = FS_CTL_INTS * 4;
/** One whole file (server per-file cap 2 MiB) plus JSON/listing headroom. */
export const FS_MAX_PAYLOAD = 2 * 1024 * 1024 + 4096;

// Status codes (FS_STATUS). The worker maps these to script-visible behavior:
// unauthorized reads look empty (signed-out /air stays account-free), while
// unauthorized/quota writes throw a readable message the script surfaces.
export const FS_OK = 0;
export const FS_NOT_FOUND = 1;
export const FS_UNAUTHORIZED = 2;
export const FS_QUOTA = 3;
export const FS_BAD_PATH = 4;
export const FS_TOO_LARGE = 5;
export const FS_IO = 6;

export function createFsTransportSAB(): SharedArrayBuffer {
  return new SharedArrayBuffer(FS_DATA_OFFSET + FS_MAX_PAYLOAD);
}

export function fsControlView(sab: SharedArrayBuffer): Int32Array {
  return new Int32Array(sab, 0, FS_CTL_INTS);
}

export function fsDataView(sab: SharedArrayBuffer): Uint8Array {
  return new Uint8Array(sab, FS_DATA_OFFSET, FS_MAX_PAYLOAD);
}

/** Worker side: arm the buffer before posting the fs-op to the main thread. */
export function armFsRequest(ctl: Int32Array): void {
  Atomics.store(ctl, FS_SIG, 0);
}

/**
 * Worker side: block until the main thread fulfills the fs-op. The timeout is a
 * deadlock backstop (a heavily-throttled background tab could stall the fetch)
 * — timing out surfaces as an IO error in the script, never a hung worker.
 */
export function awaitFsResponse(
  ctl: Int32Array,
  data: Uint8Array,
  timeoutMs = 30_000,
): { status: number; payload: Uint8Array } {
  // The expected-value check means a reply that lands before we wait is not lost.
  const result = Atomics.wait(ctl, FS_SIG, 0, timeoutMs);
  if (result === "timed-out") throw new Error("file operation timed out");
  const len = Atomics.load(ctl, FS_LEN);
  const status = Atomics.load(ctl, FS_STATUS);
  return { status, payload: data.slice(0, len) };
}

/** Main side: write the fs-op result and wake the blocked worker. */
export function fulfillFsResponse(
  ctl: Int32Array,
  data: Uint8Array,
  status: number,
  payload: Uint8Array,
): void {
  const len = Math.min(payload.length, data.length);
  data.set(payload.subarray(0, len), 0);
  Atomics.store(ctl, FS_LEN, len);
  Atomics.store(ctl, FS_STATUS, status);
  Atomics.store(ctl, FS_SIG, 1);
  Atomics.notify(ctl, FS_SIG, 1);
}
