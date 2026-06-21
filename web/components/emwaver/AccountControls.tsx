"use client";

import { useEffect, useRef, useState } from "react";
import { fetchWallet, type EntitlementInfo, type WalletInfo } from "@/lib/emwaver/clientAuth";
import { useEmwaverSession } from "@/components/emwaver/useEmwaverSession";

function initialOf(user: { name: string | null; email: string | null }) {
  const source = user.name || user.email || "?";
  return source.trim().charAt(0).toUpperCase() || "?";
}

function formatCredits(value: number) {
  return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

export function AccountControls() {
  const { user, ready, authEnabled, signingIn, error, login, logout } = useEmwaverSession();
  const [menuOpen, setMenuOpen] = useState(false);
  const [wallet, setWallet] = useState<WalletInfo | null>(null);
  const [entitlement, setEntitlement] = useState<EntitlementInfo | null>(null);
  const [walletLoading, setWalletLoading] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Load credits when the menu opens (and refresh on each open).
  useEffect(() => {
    if (!menuOpen || !user) return;
    let disposed = false;
    setWalletLoading(true);
    void fetchWallet().then((result) => {
      if (disposed) return;
      setWallet(result.wallet);
      setEntitlement(result.entitlement);
      setWalletLoading(false);
    });
    return () => {
      disposed = true;
    };
  }, [menuOpen, user]);

  // Close the menu on outside click or Escape.
  useEffect(() => {
    if (!menuOpen) return;
    function onClick(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  // Where the relay/API isn't reachable, render nothing rather than a dead button.
  if (!authEnabled) return null;

  if (!ready) {
    return <div className="h-9 w-9 animate-pulse rounded-full border border-[color:var(--line)] bg-[color:var(--surface)]" aria-hidden="true" />;
  }

  if (!user) {
    return (
      <button
        type="button"
        onClick={() => void login()}
        disabled={signingIn}
        className="inline-flex items-center gap-2 rounded-xl border border-[color:var(--line)] bg-[color:var(--surface)] px-3 py-2 text-[13px] font-semibold text-[color:var(--ink)] transition hover:bg-[color:var(--surface-2)] disabled:opacity-60"
      >
        {signingIn ? "Signing in…" : "Sign in"}
      </button>
    );
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setMenuOpen((open) => !open)}
        aria-expanded={menuOpen}
        aria-haspopup="menu"
        className="flex items-center gap-2 rounded-full border border-[color:var(--line)] bg-[color:var(--surface)] py-1 pl-1 pr-3 text-[13px] text-[color:var(--ink)] transition hover:bg-[color:var(--surface-2)]"
      >
        {user.picture ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={user.picture} alt="" className="h-7 w-7 rounded-full object-cover" referrerPolicy="no-referrer" />
        ) : (
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[color:var(--surface-2)] text-[12px] font-semibold">
            {initialOf(user)}
          </span>
        )}
        <span className="hidden max-w-[10rem] truncate font-medium sm:inline">{user.name || user.email}</span>
      </button>

      {menuOpen ? (
        <div
          role="menu"
          className="absolute right-0 top-[calc(100%+8px)] z-50 w-72 overflow-hidden rounded-2xl border border-[color:var(--line)] bg-[color:var(--glass-heavy)] shadow-xl backdrop-blur"
        >
          <div className="border-b border-[color:var(--line)] px-4 py-3">
            <div className="truncate text-[14px] font-semibold text-[color:var(--ink)]">{user.name || "EMWaver account"}</div>
            {user.email ? <div className="truncate text-[12px] text-[color:var(--ink-dim)]">{user.email}</div> : null}
          </div>

          <div className="px-4 py-3">
            <div className="flex items-center justify-between">
              <span className="text-[12px] uppercase tracking-wide text-[color:var(--ink-dim)]">Credits</span>
              {entitlement?.pro ? (
                <span className="rounded-full border border-[color:var(--line)] px-2 py-0.5 text-[11px] font-semibold text-[color:var(--ink)]">Pro</span>
              ) : null}
            </div>
            <div className="mt-1 text-[20px] font-semibold text-[color:var(--ink)]">
              {walletLoading && !wallet ? "…" : wallet ? formatCredits(wallet.balance) : "—"}
            </div>
            {wallet ? (
              <div className="mt-0.5 text-[12px] text-[color:var(--ink-dim)]">
                {formatCredits(wallet.monthlyRemaining)} of {formatCredits(wallet.monthlyAllowance)} monthly left
              </div>
            ) : null}
          </div>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              void logout();
            }}
            className="block w-full border-t border-[color:var(--line)] px-4 py-3 text-left text-[13px] font-medium text-[color:var(--ink)] transition hover:bg-[color:var(--surface)]"
          >
            Sign out
          </button>
        </div>
      ) : null}

      {error ? (
        <div className="absolute right-0 top-[calc(100%+8px)] z-50 w-64 rounded-xl border border-[color:var(--line)] bg-[color:var(--glass-heavy)] px-3 py-2 text-[12px] text-[color:var(--ink)] shadow-lg backdrop-blur">
          {error}
        </div>
      ) : null}
    </div>
  );
}
