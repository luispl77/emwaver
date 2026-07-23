"use client";

/*
 * Infrared transmit/decode helpers — the browser-side glue between the Node IR
 * API (/api/ir/render, /api/ir/decode) and the device replay seam.
 *
 * The render route returns UNSIGNED microsecond pulse lists (mark-first,
 * alternating) split into intro / repeat / ending segments plus the protocol's
 * carrier frequency. To transmit we flatten those into one signed-µs list
 * (+mark, -space, starting on a mark), quantize to the device's packed sample
 * buffer via timingsToBytes, and hand it to useAir().replay() gated at the
 * render's own carrier — never a hardcoded 38 kHz, because Sony renders at
 * 40 kHz, RC5 at 36 kHz, and so on.
 */

/** EMWaver Air IR pins (firmware defaults). */
export const IR_TX_PIN = 4; // GPIO4 = IR LED
export const IR_RX_PIN = 2; // GPIO2 = IR receiver
/** Sample tick (µs) used to quantize rendered pulses into the packed buffer.
 *  Must match the firmware DEFAULT_TICK_US (10µs) that the frozen replay/capture
 *  seam resolves to when it sends transmit/sample start with no tick byte. */
export const IR_TICK_US = 10;
/** Fallback carrier for raw learned buttons (most consumer IR is ~38 kHz). */
export const IR_DEFAULT_CARRIER_HZ = 38000;
export const IR_DUTY_PCT = 50;
/** Upper bound on a single transmit buffer (1 MiB of packed samples). */
export const IR_MAX_BYTES = 1 << 20;

export interface RenderResult {
  protocol?: string;
  frequencyHz?: number;
  introUs?: number[];
  repeatUs?: number[];
  endingUs?: number[];
  repeatCount?: number;
}

/** Render-request shape (IRDB triple; the server maps device→D, function→F,
 *  subdevice→S and drops S when negative). */
export interface RenderRequest {
  protocol: string;
  device?: string;
  subdevice?: string;
  function?: string;
  repeatCount?: number;
}

export type RenderOutcome =
  | { ok: true; render: RenderResult }
  | { ok: false; reason: "unavailable" | "unrenderable" | "error"; message: string };

/**
 * Flatten a render result into a signed-µs pulse list: intro, then repeatCount
 * copies of the repeat block, then ending — read as one mark-first alternating
 * stream (even index = mark = +, odd index = space = −).
 */
export function renderToSignedTimings(r: RenderResult): number[] {
  const intro = Array.isArray(r.introUs) ? r.introUs : [];
  const repeat = Array.isArray(r.repeatUs) ? r.repeatUs : [];
  const ending = Array.isArray(r.endingUs) ? r.endingUs : [];
  const count =
    Number.isFinite(r.repeatCount) && (r.repeatCount as number) > 0 ? Math.floor(r.repeatCount as number) : 1;

  // Sign each segment on its OWN mark-first parity (even = mark = +, odd =
  // space = −). Signing by global index would flip a following segment if any
  // preceding one has odd length; intro/repeat/ending each restart mark-first.
  const sign = (seg: number[]): number[] =>
    seg.map((us, i) => {
      const mag = Math.abs(Math.round(us));
      return i % 2 === 0 ? mag : -mag;
    });

  const combined: number[] = [...sign(intro)];
  for (let i = 0; i < count; i += 1) combined.push(...sign(repeat));
  combined.push(...sign(ending));
  return combined;
}

/** Pick a usable carrier from a render (its own frequency, else the IR default). */
export function carrierFromRender(r: RenderResult): number {
  return Number.isFinite(r.frequencyHz) && (r.frequencyHz as number) > 0
    ? (r.frequencyHz as number)
    : IR_DEFAULT_CARRIER_HZ;
}

/** POST /api/ir/render. Maps 503 → "unavailable", 400 → "unrenderable" so the
 *  caller can offer the raw-learn fallback instead of crashing. */
export async function renderCode(req: RenderRequest): Promise<RenderOutcome> {
  if (!req.protocol) return { ok: false, reason: "unrenderable", message: "This button has no protocol." };
  try {
    const res = await fetch("/api/ir/render", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(req),
    });
    const body = (await res.json().catch(() => null)) as (RenderResult & { error?: string }) | null;
    if (res.status === 503) {
      return { ok: false, reason: "unavailable", message: "The IR render service is offline." };
    }
    if (res.status === 400) {
      return { ok: false, reason: "unrenderable", message: body?.error || "This protocol can't be rendered." };
    }
    if (!res.ok || !body) {
      return { ok: false, reason: "error", message: body?.error || "IR render failed." };
    }
    return { ok: true, render: body };
  } catch {
    return { ok: false, reason: "unavailable", message: "Could not reach the IR service." };
  }
}

export interface DecodeResult {
  protocol: string | null;
  params: Record<string, unknown>;
}

/** POST /api/ir/decode. Returns null when the service is unavailable/unreachable
 *  (503) or the response is unusable — a non-match is {protocol:null}. */
export async function decodeTimings(timingsUs: number[], frequencyHz = IR_DEFAULT_CARRIER_HZ): Promise<DecodeResult | null> {
  try {
    const res = await fetch("/api/ir/decode", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ frequencyHz, timingsUs }),
    });
    if (!res.ok) return null;
    const body = (await res.json().catch(() => null)) as Partial<DecodeResult> | null;
    if (!body || typeof body !== "object") return null;
    return {
      protocol: typeof body.protocol === "string" ? body.protocol : null,
      params: body.params && typeof body.params === "object" ? (body.params as Record<string, unknown>) : {},
    };
  } catch {
    return null;
  }
}

export interface IrHealth {
  available: boolean;
  protocols?: number;
}

/** GET /api/ir/health — always resolves (offline → {available:false}). */
export async function fetchIrHealth(): Promise<IrHealth> {
  try {
    const res = await fetch("/api/ir/health", { cache: "no-store" });
    const body = (await res.json().catch(() => null)) as Partial<IrHealth> | null;
    return { available: Boolean(body?.available), protocols: typeof body?.protocols === "number" ? body.protocols : undefined };
  } catch {
    return { available: false };
  }
}
