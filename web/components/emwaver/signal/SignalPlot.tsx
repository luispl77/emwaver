"use client";

/*
 * SignalPlot — the interactive capture waveform.
 *
 * Ported from EmwUiRenderer's PlotNode (SVG polyline, drag-to-pan, wheel-to-zoom)
 * but self-contained: it takes the packed capture buffer directly and bins on the
 * main thread via buildSamplerPlot, so there is no engine worker, no host viewport
 * round-trip, and no "samplerBits" plot source. View state is local and clamped to
 * the buffer's sample span.
 */

import React from "react";
import { buildSamplerPlot } from "@/lib/emwaver/signal/samplerPlot";

const Y_MIN = -10;
const Y_MAX = 265;
const VIEW_W = 1000;
const VIEW_H = 200;

function domainSpan(v: { min: number; max: number }): number {
  return Math.max(1e-9, v.max - v.min);
}

export function SignalPlot({
  buffer,
  bins = 900,
  height = 240,
  stroke = "var(--plot-stroke, #22d3ee)",
  className,
}: {
  buffer: Uint8Array;
  bins?: number;
  height?: number;
  stroke?: string;
  className?: string;
}) {
  const total = buffer.length * 8;

  const [view, setView] = React.useState<{ min: number; max: number }>({
    min: 0,
    max: Math.max(1, total),
  });

  // Follow a growing/fresh capture: snap to the full span while the view is
  // parked at (or past) the previous tail; otherwise leave the user's window put.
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

  const plot = React.useMemo(
    () => buildSamplerPlot(buffer, view.min, view.max, bins),
    [buffer, view.min, view.max, bins],
  );

  const ref = React.useRef<HTMLDivElement | null>(null);
  const drag = React.useRef({ down: false, x0: 0, startMin: view.min, startMax: view.max });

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
    if (!drag.current.down) return;
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const dxPx = clientX - drag.current.x0;
    const span = domainSpan({ min: drag.current.startMin, max: drag.current.startMax });
    const delta = (-dxPx / Math.max(1, rect.width)) * span;
    const next = clampView({ min: drag.current.startMin + delta, max: drag.current.startMax + delta });
    if (next) setView(next);
  }

  const ptsCount = Math.min(plot.dataX.length, plot.dataY.length);
  const poly: string[] = [];
  for (let i = 0; i < ptsCount; i += 1) {
    const x = plot.dataX[i];
    const y = plot.dataY[i];
    if (!isFinite(x) || !isFinite(y)) continue;
    const tx = (x - view.min) / domainSpan(view);
    const ty = (y - Y_MIN) / Math.max(1e-9, Y_MAX - Y_MIN);
    const pxX = tx * VIEW_W;
    const pxY = (1 - ty) * VIEW_H;
    if (!isFinite(pxX) || !isFinite(pxY)) continue;
    poly.push(`${pxX.toFixed(2)},${pxY.toFixed(2)}`);
  }
  const hasData = poly.length > 1;

  return (
    <div className={className}>
      <div className="flex items-center justify-between text-xs text-[color:var(--air-ink-muted,#94a3b8)]">
        <span>
          {buffer.length} bytes · {total} samples
        </span>
        <span>
          x [{Math.round(view.min)} .. {Math.round(view.max)}]
        </span>
      </div>
      <div
        ref={ref}
        className="select-none rounded-lg"
        style={{
          height: `${height}px`,
          width: "100%",
          maxWidth: "100%",
          overscrollBehavior: "contain",
          touchAction: "none",
          position: "relative",
          background: "var(--plot-bg, rgba(255,255,255,0.03))",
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
        <svg
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          preserveAspectRatio="none"
          style={{ display: "block", overflow: "hidden" }}
          className="h-full w-full"
        >
          {hasData ? (
            <polyline
              fill="none"
              stroke={stroke}
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={poly.join(" ")}
            />
          ) : (
            <text x="20" y="40" fill="var(--plot-text, #64748b)" fontSize="24">
              waiting for data…
            </text>
          )}
        </svg>
      </div>
      <div className="mt-1 text-[11px] text-[color:var(--air-ink-muted,#94a3b8)]">
        Drag to pan · wheel to zoom
      </div>
    </div>
  );
}
