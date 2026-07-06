"use client";

import { useCallback, useEffect, useState } from "react";
import {
  fetchRuntimeConfig,
  fetchSessionUser,
  signInWithGoogle,
  signOut,
  subscribeToAuthStateChange,
  type EmwaverUser,
  type PublicFirebaseConfig,
} from "@/lib/emwaver/clientAuth";
import { EMWAVER_FIREBASE_CONFIG } from "@/lib/emwaver/firebasePublicConfig";

export type EmwaverSession = {
  user: EmwaverUser | null;
  /** True once the initial session/config probe has resolved. */
  ready: boolean;
  /** True only where the relay's /api routes + Firebase config are available. */
  authEnabled: boolean;
  signingIn: boolean;
  error: string | null;
  login: () => Promise<void>;
  logout: () => Promise<void>;
};

export function useEmwaverSession(): EmwaverSession {
  const [user, setUser] = useState<EmwaverUser | null>(null);
  const [ready, setReady] = useState(false);
  // Default to the baked public config so the account control is always present
  // (like the Continual platform); /api/runtime-config may override it.
  const [firebase, setFirebase] = useState<PublicFirebaseConfig | null>(EMWAVER_FIREBASE_CONFIG);
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let disposed = false;
    void (async () => {
      const config = await fetchRuntimeConfig();
      if (disposed) return;
      // Override the baked default only when the relay actually returns one.
      if (config.firebase) setFirebase(config.firebase);
      const sessionUser = await fetchSessionUser();
      if (!disposed) {
        setUser(sessionUser);
        setReady(true);
      }
    })();
    return () => {
      disposed = true;
    };
  }, []);

  useEffect(() => subscribeToAuthStateChange(setUser), []);

  // Re-check the cookie when the tab regains focus (e.g. signed in/out elsewhere).
  useEffect(() => {
    if (!firebase) return;
    function sync() {
      void fetchSessionUser().then(setUser);
    }
    window.addEventListener("focus", sync);
    return () => window.removeEventListener("focus", sync);
  }, [firebase]);

  const login = useCallback(async () => {
    if (!firebase) {
      setError("Sign-in is not available here.");
      return;
    }
    // Cross-origin-isolated pages (/air, COOP same-origin for SharedArrayBuffer)
    // sever the opener of any popup they spawn, so signInWithPopup's handler can
    // never post the result back — it hangs. Run the popup flow from a dedicated
    // non-isolated page instead; the focus-sync above picks up the new cookie
    // when the user returns to this tab.
    if (typeof window !== "undefined" && window.crossOriginIsolated) {
      window.open("/auth/sign-in/", "_blank", "noopener");
      return;
    }
    setError(null);
    setSigningIn(true);
    try {
      setUser(await signInWithGoogle(firebase));
    } catch (err) {
      // A user closing the popup is not an error worth surfacing.
      const code = (err as { code?: string } | null)?.code;
      if (code !== "auth/popup-closed-by-user" && code !== "auth/cancelled-popup-request") {
        setError(err instanceof Error ? err.message : "Sign-in failed.");
      }
    } finally {
      setSigningIn(false);
    }
  }, [firebase]);

  const logout = useCallback(async () => {
    await signOut();
    setUser(null);
  }, []);

  return { user, ready, authEnabled: firebase !== null, signingIn, error, login, logout };
}
