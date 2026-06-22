"use client";

/*
 * The EMWaver Carrier buy card. Self-activating, exactly like the account UI:
 * it probes the relay's /api/store/config on mount and only shows a live "Buy"
 * button where that route is reachable AND Stripe is configured. On the plain
 * static deploy (emwaver.ai static storage, no relay) the probe fails and the
 * card falls back to the existing "coming soon / Discord" note — so the button
 * is never broken, it just lights up where checkout actually works.
 *
 * Clicking POSTs to /api/store/checkout and redirects to the Stripe-hosted
 * Checkout page; the webhook records the order server-side.
 */
import { useEffect, useState } from "react";

type Phase = "probing" | "ready" | "unavailable";
type Price = { unitAmount: number; currency: string };

/** Format a Stripe amount (smallest unit + ISO currency) for display, e.g. "$29". */
function formatPrice({ unitAmount, currency }: Price): string {
  const formatted = new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: currency.toUpperCase(),
  }).format(unitAmount / 100);
  // Drop a trailing ".00" so a round price reads "$29" rather than "$29.00".
  return formatted.replace(/[.,]00(?=\D*$)/, "");
}

export function CarrierPurchase({ discordUrl }: { discordUrl: string }) {
  const [phase, setPhase] = useState<Phase>("probing");
  const [price, setPrice] = useState<Price | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let disposed = false;
    void (async () => {
      try {
        const res = await fetch("/api/store/config", { cache: "no-store" });
        const data = (await res.json()) as { available?: boolean; price?: Price | null };
        if (disposed) return;
        setPhase(res.ok && data.available ? "ready" : "unavailable");
        if (data.price && typeof data.price.unitAmount === "number") setPrice(data.price);
      } catch {
        // No relay here (static marketing deploy) — fall back to coming-soon.
        if (!disposed) setPhase("unavailable");
      }
    })();
    return () => {
      disposed = true;
    };
  }, []);

  async function startCheckout() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/store/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ quantity: 1, returnPath: window.location.pathname }),
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) throw new Error(data.error || "Could not start checkout.");
      window.location.assign(data.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start checkout.");
      setBusy(false);
    }
  }

  const isLive = phase === "ready";

  return (
    <div className="rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-5">
      <div className="flex items-center justify-between gap-3">
        <div className="text-sm font-semibold text-[color:var(--ink)]">Buy EMWaver Carrier</div>
        {!isLive && (
          <span className="rounded-full border border-[color:var(--line)] bg-[color:var(--surface)] px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.18em] text-[color:var(--ink-dim)]">
            Coming soon
          </span>
        )}
      </div>

      {isLive && price && (
        <div className="mt-4 flex items-baseline gap-2">
          <span className="text-3xl font-semibold tracking-tight text-[color:var(--ink)]">
            {formatPrice(price)}
          </span>
          <span className="text-xs text-[color:var(--ink-dim)]">
            one-time · ships worldwide
          </span>
        </div>
      )}

      {isLive ? (
        <button
          type="button"
          onClick={startCheckout}
          disabled={busy}
          className="mt-4 w-full rounded-xl border border-[color:var(--aqua)] bg-[color:var(--aqua)] px-6 py-3 text-sm font-semibold text-[color:var(--paper)] transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? "Starting checkout…" : price ? `Buy now — ${formatPrice(price)}` : "Buy now"}
        </button>
      ) : (
        <button
          type="button"
          disabled
          aria-disabled="true"
          className="mt-4 w-full cursor-not-allowed rounded-xl border border-[color:var(--line)] bg-[color:var(--surface)] px-6 py-3 text-sm font-semibold text-[color:var(--ink-dim)] opacity-60"
        >
          Buy — checkout coming soon
        </button>
      )}

      {error && <p className="mt-3 text-xs leading-6 text-[color:var(--copper)]">{error}</p>}

      <p className="mt-3 text-xs leading-6 text-[color:var(--ink-dim)]">
        A bare expansion board — your ESP32-S3, CC1101, and other modules are{" "}
        <span className="font-semibold text-[color:var(--ink)]">not included</span>.
        {isLive ? (
          <> Secure checkout &amp; shipping are handled by Stripe.</>
        ) : (
          <>
            {" "}Pricing and checkout aren&apos;t live here yet.{" "}
            <a
              href={discordUrl}
              target="_blank"
              rel="noreferrer"
              className="text-[color:var(--sky)] underline decoration-[color:var(--link-underline)] hover:decoration-[color:var(--link-underline-hover)]"
            >
              Join the Discord
            </a>{" "}
            to be notified when it goes on sale.
          </>
        )}
      </p>
    </div>
  );
}
