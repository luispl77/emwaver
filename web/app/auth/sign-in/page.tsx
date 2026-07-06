"use client";

/*
 * Dedicated Google sign-in page. The /air control panel is cross-origin
 * isolated (COOP same-origin, required for its SharedArrayBuffer engine), which
 * severs any popup it opens — Firebase's popup flow can never report back
 * there. So /air sends users here: this route is served with
 * same-origin-allow-popups like the rest of the site, the popup completes, the
 * relay mints the emwaver_session cookie, and the /air tab re-reads it on
 * focus. See useEmwaverSession.login.
 */
import { useEffect } from "react";
import { useEmwaverSession } from "@/components/emwaver/useEmwaverSession";

export default function SignInPage() {
  const { user, ready, authEnabled, signingIn, error, login } = useEmwaverSession();

  // Signed in: hand the user back to the tab that sent them here. window.close
  // only works when the browser considers this tab script-opened; the visible
  // message stays as the fallback.
  useEffect(() => {
    if (!user) return;
    const timer = setTimeout(() => window.close(), 1500);
    return () => clearTimeout(timer);
  }, [user]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-[color:var(--bg)] px-4">
      <div className="w-full max-w-sm rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface)] p-8 text-center shadow-xl">
        <div className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[color:var(--ink-dim)]">EMWaver</div>
        <h1 className="mt-2 text-[20px] font-semibold text-[color:var(--ink)]">Sign in with your Continual account</h1>

        {!ready ? (
          <p className="mt-4 text-[13px] text-[color:var(--ink-dim)]">Loading…</p>
        ) : !authEnabled ? (
          <p className="mt-4 text-[13px] text-[color:var(--ink-dim)]">Sign-in is not available on this host.</p>
        ) : user ? (
          <>
            <p className="mt-4 text-[13px] text-[color:var(--ink)]">
              Signed in as <span className="font-semibold">{user.name || user.email}</span>.
            </p>
            <p className="mt-2 text-[13px] text-[color:var(--ink-dim)]">
              You can close this tab and return to EMWaver Air.
            </p>
          </>
        ) : (
          <>
            <p className="mt-3 text-[13px] text-[color:var(--ink-dim)]">
              Your account syncs saved scripts, signals, and credits across EMWaver.
            </p>
            <button
              type="button"
              onClick={() => void login()}
              disabled={signingIn}
              className="mt-6 w-full rounded-xl border border-[color:var(--line)] bg-[color:var(--surface-2)] px-4 py-3 text-[14px] font-semibold text-[color:var(--ink)] transition hover:brightness-110 disabled:opacity-60"
            >
              {signingIn ? "Signing in…" : "Continue with Google"}
            </button>
          </>
        )}

        {error ? <p className="mt-4 text-[13px] text-red-400">{error}</p> : null}
      </div>
    </main>
  );
}
