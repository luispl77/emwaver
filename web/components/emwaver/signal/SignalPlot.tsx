"use client";

/*
 * SignalPlot — the capture timing chart.
 *
 * A purpose-built timing diagram for IR + Sub-GHz, not a sample-index square
 * wave. It reads the capture's run-length edges (extractEdges) and draws crisp
 * mark/space steps against a real time axis in µs/ms (derived from the device
 * sample tick). Hover reads out the pulse under the cursor and its width; an
 * optional decoded-protocol badge rides in the corner. Drag pans, wheel zooms —
 * all in real time.
 */

import React from "react";
import {
  extractEdges,
  firstTransitionAfter,
  runAt,
  levelAt,
} from "@/lib/emwaver/signal/samplerPlot";

const VIEW_W = 1000;
const VIEW_H = 120;
const Y_HI = 22; // mark / on
const Y_LO = 98; // space / off
const MAX_STEPS = 4000; // per-frame edge budget before we ask the user to zoom in

function domainSpan(v: { min: number; max: number }): number {
  return Math.max(1e-9, v.max - v.min);
}

function trim(n: number): string {
  return String(Math.round(n * 1000) / 1000);
}

/** Format a duration in µs as µs / ms. */
function fmtTime(us: number): string {
  if (Math.abs(us) >= 1000) return `${trim(us / 1000)} ms`;
  return `${trim(us)} µs`;
}

/** Round a raw step up to a 1 / 2 / 5 × 10ⁿ "nice" value. */
function niceStep(raw: number): number {
  if (!(raw > 0)) return 1;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / pow;
  const m = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return m * pow;
}

export function SignalPlot({
  buffer,
  tickUs = 10,
  height = 240,
  annotation,
  className,
}: {
  buffer: Uint8Array;
  /** µs per sample — sets the time axis. */
  tickUs?: number;
  height?: number;
  /** Optional decoded label, e.g. "NEC · addr 0x04 · cmd 0x16". */
  annotation?: string;
  className?: string;
}) {
  const edges = React.useMemo(() => extractEdges(buffer), [buffer]);
  const total = edges.total;
  const tick = tickUs > 0 ? tickUs : 1;

  const [view, setView] = React.useState<{ min: number; max: number }>({
    min: 0,
    max: Math.max(1, total),
  });
  const [hover, setHover] = React.useState<number | null>(null);

  // Follow a growing/fresh capture: snap to the full span while parked at (or
  // past) the previous tail; otherwise leave the user's window put.
  const lastTotal = React.useRef(0);
  React.useEffect(() => {
    if (total === lastTotal.current) return;
    setView((v) => {
      if (lastTotal.current === 0 || v.max >= lastTotal.current) {
        return { min: 0, max: Math.max(1, total) };
      }
      return v;
    });
    lastTotal.current = total;
  }, [total]);

  const ref = React.useRef<HTMLDivElement | null>(null);
  const drag = React.useRef({ down: false, x0: 0, startMin: 0, startMax: 0 });

  const clampView = React.useCallback(
    (next: { min: number; max: number }) => {
      if (!(isFinite(next.min) && isFinite(next.max) && next.max > next.min)) return null;
      const span = Math.min(domainSpan(next), Math.max(1, total));
      let min = next.min;
      let max = next.max;
      if (min < 0) {
        min = 0;
        max = min + span;
      }
      if (max > total) {
        max = Math.max(1, total);
        min = Math.max(0, max - span);
      }
      return { min, max };
    },
    [total],
  );

  function onWheel(e: React.WheelEvent) {
    e.preventDefault();
    e.stopPropagation();
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const t = (e.clientX - rect.left) / Math.max(1, rect.width);
    const span = domainSpan(view);
    const dy = Number(e.deltaY);
    if (!isFinite(dy) || dy === 0) return;
    const z = Math.exp(dy * 0.002);
    const nextSpan = Math.max(1, span * z);
    const anchor = view.min + t * span;
    const next = clampView({ min: anchor - t * nextSpan, max: anchor - t * nextSpan + nextSpan });
    if (next) setView(next);
  }

  function beginDrag(clientX: number) {
    drag.current = { down: true, x0: clientX, startMin: view.min, startMax: view.max };
  }

  function moveDrag(clientX: number) {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (drag.current.down) {
      const dxPx = clientX - drag.current.x0;
      const span = domainSpan({ min: drag.current.startMin, max: drag.current.startMax });
      const delta = (-dxPx / Math.max(1, rect.width)) * span;
      const next = clampView({ min: drag.current.startMin + delta, max: drag.current.startMax + delta });
      if (next) setView(next);
      return;
    }
    // Not dragging → hover measurement.
    const t = (clientX - rect.left) / Math.max(1, rect.width);
    setHover(view.min + t * domainSpan(view));
  }

  // ── Build the step waveform for the visible window ─────────────────────────
  const span = domainSpan(view);
  const xOf = (s: number) => ((s - view.min) / span) * VIEW_W;
  const yOf = (lv: number) => (lv ? Y_HI : Y_LO);

  const startIdx = firstTransitionAfter(edges.transitions, view.min);
  const endIdx = firstTransitionAfter(edges.transitions, view.max);
  const visibleEdges = endIdx - startIdx;
  const capped = visibleEdges > MAX_STEPS;

  const poly: string[] = [];
  if (total > 0) {
    let level = levelAt(edges, view.min);
    poly.push(`${xOf(view.min).toFixed(2)},${yOf(level).toFixed(2)}`);
    const limit = Math.min(endIdx, startIdx + MAX_STEPS);
    for (let i = startIdx; i < limit; i += 1) {
      const x = xOf(edges.transitions[i]).toFixed(2);
      poly.push(`${x},${yOf(level).toFixed(2)}`);
      level ^= 1;
      poly.push(`${x},${yOf(level).toFixed(2)}`);
    }
    if (!capped) poly.push(`${xOf(view.max).toFixed(2)},${yOf(level).toFixed(2)}`);
  }
  const hasData = total > 0 && poly.length > 1;

  // ── Time-axis gridlines ────────────────────────────────────────────────────
  const grid: { pct: number; label: string }[] = [];
  if (hasData) {
    const spanUs = span * tick;
    const stepUs = Math.max(niceStep(spanUs / 6), tick);
    const firstUs = Math.ceil((view.min * tick) / stepUs) * stepUs;
    for (let u = firstUs; u <= view.max * tick + 1e-6; u += stepUs) {
      const sample = u / tick;
      grid.push({ pct: ((sample - view.min) / span) * 100, label: fmtTime(u) });
    }
  }

  // ── Hover readout ──────────────────────────────────────────────────────────
  const hoverRun = hover != null && hasData ? runAt(edges, hover) : null;
  const hoverPct = hover != null ? ((hover - view.min) / span) * 100 : null;
  const showCursor = hoverPct != null && hoverPct >= 0 && hoverPct <= 100;

  const totalUs = total * tick;

  return (
    <div className={className}>
      {/* Header — total duration, edges, visible window */}
      <div className="flex items-center justify-between gap-3 text-xs text-[color:var(--air-ink-muted,#94a3b8)]">
        <span>
          {fmtTime(totalUs)} · {edges.transitions.length} edges · {total} samples @ {tick} µs
        </span>
        <span>
          {fmtTime(view.min * tick)} – {fmtTime(view.max * tick)}
        </span>
      </div>

      <div
        ref={ref}
        className="relative mt-1 select-none overflow-hidden rounded-lg"
        style={{
          height: `${height}px`,
          width: "100%",
          maxWidth: "100%",
          overscrollBehavior: "contain",
          touchAction: "none",
          background: "var(--plot-bg, rgba(255,255,255,0.03))",
          cursor: drag.current.down ? "grabbing" : "crosshair",
        }}
        onWheel={onWheel}
        onWheelCapture={onWheel}
        onMouseDown={(e) => {
          e.preventDefault();
          beginDrag(e.clientX);
        }}
        onMouseMove={(e) => moveDrag(e.clientX)}
        onMouseUp={() => {
          drag.current.down = false;
        }}
        onMouseLeave={() => {
          drag.current.down = false;
          setHover(null);
        }}
        onTouchStart={(e) => {
          const t = e.touches[0];
          if (t) beginDrag(t.clientX);
        }}
        onTouchMove={(e) => {
          const t = e.touches[0];
          if (t) {
            e.preventDefault();
            moveDrag(t.clientX);
          }
        }}
        onTouchEnd={() => {
          drag.current.down = false;
        }}
      >
        {/* mark / space guides */}
        <span className="pointer-events-none absolute left-2 top-[10%] font-mono text-[10px] uppercase tracking-wide text-[color:var(--air-ink-muted,#94a3b8)]">
          mark
        </span>
        <span className="pointer-events-none absolute left-2 bottom-[10%] font-mono text-[10px] uppercase tracking-wide text-[color:var(--air-ink-muted,#94a3b8)]">
          space
        </span>

        {/* time gridlines + labels */}
        {grid.map((g, i) => (
          <div key={i} className="pointer-events-none absolute inset-y-0" style={{ left: `${g.pct}%` }}>
            <div className="absolute inset-y-0 w-px" style={{ background: "var(--plot-grid, rgba(148,163,184,0.16))" }} />
            <div className="absolute bottom-1 left-1 font-mono text-[10px] text-[color:var(--air-ink-muted,#94a3b8)]">
              {g.label}
            </div>
          </div>
        ))}

        {/* cursor */}
        {showCursor && (
          <div
            className="pointer-events-none absolute inset-y-0 w-px"
            style={{ left: `${hoverPct}%`, background: "var(--plot-stroke, #22d3ee)", opacity: 0.5 }}
          />
        )}

        {/* waveform */}
        <svg
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          preserveAspectRatio="none"
          style={{ display: "block", overflow: "hidden" }}
          className="h-full w-full"
        >
          <line x1={0} x2={VIEW_W} y1={Y_HI} y2={Y_HI} stroke="var(--plot-grid, rgba(148,163,184,0.16))" strokeWidth="1" />
          <line x1={0} x2={VIEW_W} y1={Y_LO} y2={Y_LO} stroke="var(--plot-grid, rgba(148,163,184,0.16))" strokeWidth="1" />
          {hasData ? (
            <polyline
              fill="none"
              stroke="var(--plot-stroke, #22d3ee)"
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              points={poly.join(" ")}
            />
          ) : (
            <text x="20" y="64" fill="var(--plot-text, #64748b)" fontSize="16">
              waiting for a capture…
            </text>
          )}
        </svg>

        {/* decoded-protocol badge */}
        {annotation && (
          <div className="pointer-events-none absolute right-2 top-2 rounded-md border border-[color:var(--plot-stroke,#22d3ee)] bg-[color:var(--plot-bg,rgba(0,0,0,0.4))] px-2 py-0.5 font-mono text-[11px] text-[color:var(--plot-stroke,#22d3ee)]">
            {annotation}
          </div>
        )}

        {/* zoom hint when the window is too dense to draw exactly */}
        {capped && (
          <div className="pointer-events-none absolute right-2 bottom-1 font-mono text-[10px] text-[color:var(--air-ink-muted,#94a3b8)]">
            {visibleEdges} edges — zoom in for detail
          </div>
        )}
      </div>

      {/* measurement readout */}
      <div className="mt-1 flex items-center justify-between text-[11px] text-[color:var(--air-ink-muted,#94a3b8)]">
        <span>
          {hoverRun ? (
            <>
              <span className="font-mono text-[color:var(--plot-stroke,#22d3ee)]">
                {hoverRun.level ? "mark" : "space"} {fmtTime((hoverRun.end - hoverRun.start) * tick)}
              </span>
              {hover != null && <> · cursor {fmtTime(hover * tick)}</>}
            </>
          ) : (
            "hover to measure a pulse"
          )}
        </span>
        <span>drag to pan · wheel to zoom</span>
      </div>
    </div>
  );
}
