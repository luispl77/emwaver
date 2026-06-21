"use client";

/*
 * Client-side auth for emwaver.ai, talking to the relay server's /api/* routes
 * (same origin). Standalone Firebase login: the browser does the Google sign-in
 * with the shared Continual Firebase project, then hands the ID token to
 * /api/auth/firebase, which mints the emwaver_session cookie. Mirrors the shape
 * of mdl's lib/client-auth.ts, trimmed to the standalone flow (no platform hub).
 *
 * The static bundle ships with no Firebase config; it is fetched at runtime from
 * /api/runtime-config. Where that route is absent (e.g. the static marketing
 * deploy with no relay), auth simply reports disabled and the UI stays hidden.
 */
import { getApps, initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider, signInWithPopup, type Auth } from "firebase/auth";

export type PublicFirebaseConfig = {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
};

export type RuntimeConfig = {
  authEnabled: boolean;
  authRequired: boolean;
  firebase: PublicFirebaseConfig | null;
};

export type EmwaverUser = {
  uid: string;
  email: string | null;
  name: string | null;
  picture: string | null;
};

export type WalletInfo = {
  /** Spendable credit balance. */
  balance: number;
  monthlyAllowance: number;
  monthlyRemaining: number;
  extraCredits: number;
};

export type EntitlementInfo = {
  pro: boolean;
  source: "subscription" | "override" | "none";
  expiresAt: string | null;
};

const AUTH_STATE_EVENT = "emwaver-auth-state-change";

const disabledRuntimeConfig: RuntimeConfig = { authEnabled: false, authRequired: false, firebase: null };

export async function fetchRuntimeConfig(): Promise<RuntimeConfig> {
  try {
    const response = await fetch("/api/runtime-config", { cache: "no-store" });
    if (!response.ok) return disabledRuntimeConfig;
    const json = (await response.json()) as Partial<RuntimeConfig>;
    return {
      authEnabled: Boolean(json.authEnabled && json.firebase),
      authRequired: Boolean(json.authRequired),
      firebase: json.firebase ?? null,
    };
  } catch {
    return disabledRuntimeConfig;
  }
}

function parseUser(raw: unknown): EmwaverUser | null {
  if (!raw || typeof raw !== "object") return null;
  const user = raw as Partial<EmwaverUser>;
  if (typeof user.uid !== "string" || !user.uid) return null;
  return {
    uid: user.uid,
    email: user.email ?? null,
    name: user.name ?? null,
    picture: user.picture ?? null,
  };
}

export async function fetchSessionUser(): Promise<EmwaverUser | null> {
  try {
    const response = await fetch("/api/session", { cache: "no-store" });
    if (!response.ok) return null;
    const json = (await response.json()) as { user?: unknown };
    return parseUser(json.user);
  } catch {
    return null;
  }
}

export async function fetchWallet(): Promise<{ wallet: WalletInfo | null; entitlement: EntitlementInfo | null }> {
  try {
    const response = await fetch("/api/wallet", { cache: "no-store" });
    if (!response.ok) return { wallet: null, entitlement: null };
    const json = (await response.json()) as { wallet?: WalletInfo; entitlement?: EntitlementInfo };
    return { wallet: json.wallet ?? null, entitlement: json.entitlement ?? null };
  } catch {
    return { wallet: null, entitlement: null };
  }
}

function getFirebaseAuth(config: PublicFirebaseConfig): Auth {
  const app = getApps()[0] ?? initializeApp(config);
  return getAuth(app);
}

export async function signInWithGoogle(config: PublicFirebaseConfig): Promise<EmwaverUser> {
  const auth = getFirebaseAuth(config);
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });

  const credential = await signInWithPopup(auth, provider);
  const idToken = await credential.user.getIdToken();

  const response = await fetch("/api/auth/firebase", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ idToken }),
  });
  const json = (await response.json().catch(() => null)) as { user?: unknown; error?: string } | null;
  if (!response.ok) {
    throw new Error(json?.error || "Failed to complete sign-in.");
  }
  const user = parseUser(json?.user);
  if (!user) throw new Error("Sign-in response was missing the user.");

  dispatchAuthStateChange(user);
  return user;
}

export async function signOut(): Promise<void> {
  try {
    await fetch("/api/auth/signout", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  } finally {
    dispatchAuthStateChange(null);
  }
}

type AuthStateDetail = { user: EmwaverUser | null };

function dispatchAuthStateChange(user: EmwaverUser | null) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<AuthStateDetail>(AUTH_STATE_EVENT, { detail: { user } }));
}

export function subscribeToAuthStateChange(listener: (user: EmwaverUser | null) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler: EventListener = (event) => {
    listener((event as CustomEvent<AuthStateDetail>).detail?.user ?? null);
  };
  window.addEventListener(AUTH_STATE_EVENT, handler);
  return () => window.removeEventListener(AUTH_STATE_EVENT, handler);
}
