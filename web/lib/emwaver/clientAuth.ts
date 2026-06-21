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

export type DeviceInfo = {
  deviceId: string;
  name: string | null;
  /** Live: the device currently has an open relay socket. */
  online: boolean;
  createdAt: string;
  lastSeenAt: string | null;
};

function parseDevice(raw: unknown): DeviceInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Partial<DeviceInfo>;
  if (typeof d.deviceId !== "string" || !d.deviceId) return null;
  return {
    deviceId: d.deviceId,
    name: typeof d.name === "string" ? d.name : null,
    online: Boolean(d.online),
    createdAt: typeof d.createdAt === "string" ? d.createdAt : "",
    lastSeenAt: typeof d.lastSeenAt === "string" ? d.lastSeenAt : null,
  };
}

/**
 * The signed-in user's registered devices with live presence. Returns null when
 * the registry is unavailable (signed out, no relay, or auth disabled) so the UI
 * can fall back to the manual-id path. An empty array means "signed in, no
 * devices yet".
 */
export async function fetchDevices(): Promise<DeviceInfo[] | null> {
  try {
    const response = await fetch("/api/devices", { cache: "no-store" });
    if (!response.ok) return null;
    const json = (await response.json()) as { devices?: unknown };
    if (!Array.isArray(json.devices)) return null;
    return json.devices.map(parseDevice).filter((d): d is DeviceInfo => d !== null);
  } catch {
    return null;
  }
}

/**
 * Register (or rename) a device against the signed-in owner. Returns the stored
 * record, or null if registration is unavailable (e.g. signed out). Safe to call
 * optimistically on provision/first-pair — failures are swallowed.
 */
export async function registerDevice(deviceId: string, name?: string): Promise<DeviceInfo | null> {
  try {
    const response = await fetch("/api/devices", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ deviceId, ...(name ? { name } : {}) }),
    });
    if (!response.ok) return null;
    const json = (await response.json()) as { device?: unknown };
    return parseDevice(json.device);
  } catch {
    return null;
  }
}

export type ScriptInfo = {
  id: string;
  name: string;
  body: string;
  updatedAt: string;
};

/** Distinguishes a plan-gate refusal (402) from any other save failure. */
export type SaveScriptResult =
  | { ok: true; script: ScriptInfo }
  | { ok: false; upsell: boolean; error: string };

function parseScript(raw: unknown): ScriptInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Partial<ScriptInfo>;
  if (typeof s.id !== "string" || !s.id) return null;
  return {
    id: s.id,
    name: typeof s.name === "string" ? s.name : "",
    body: typeof s.body === "string" ? s.body : "",
    updatedAt: typeof s.updatedAt === "string" ? s.updatedAt : "",
  };
}

/**
 * The signed-in user's saved .emw files. Returns null when storage is
 * unavailable (signed out, no relay, or auth disabled) so the UI can show only
 * the built-ins. An empty array means "signed in, no saved files yet".
 */
export async function fetchScripts(): Promise<ScriptInfo[] | null> {
  try {
    const response = await fetch("/api/scripts", { cache: "no-store" });
    if (!response.ok) return null;
    const json = (await response.json()) as { scripts?: unknown };
    if (!Array.isArray(json.scripts)) return null;
    return json.scripts.map(parseScript).filter((s): s is ScriptInfo => s !== null);
  } catch {
    return null;
  }
}

/**
 * Create a new saved script. Saving is the Plus/Max "file storage" feature: a
 * 402 comes back as { ok:false, upsell:true } so the caller renders an upsell
 * rather than an error.
 */
export async function createScript(name: string, body: string): Promise<SaveScriptResult> {
  return saveRequest("/api/scripts", "POST", { name, body });
}

/** Update an existing saved script (name and/or body). Same 402 upsell shape. */
export async function updateScript(
  id: string,
  patch: { name?: string; body?: string },
): Promise<SaveScriptResult> {
  return saveRequest(`/api/scripts/${encodeURIComponent(id)}`, "PUT", patch);
}

async function saveRequest(
  url: string,
  method: "POST" | "PUT",
  body: Record<string, unknown>,
): Promise<SaveScriptResult> {
  try {
    const response = await fetch(url, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await response.json().catch(() => null)) as
      | { script?: unknown; error?: string; upsell?: boolean }
      | null;
    if (response.status === 402) {
      return { ok: false, upsell: true, error: json?.error || "Saving requires Plus or Max." };
    }
    if (!response.ok) {
      return { ok: false, upsell: false, error: json?.error || "Could not save script." };
    }
    const script = parseScript(json?.script);
    if (!script) return { ok: false, upsell: false, error: "Save response was missing the script." };
    return { ok: true, script };
  } catch {
    return { ok: false, upsell: false, error: "Could not reach script storage." };
  }
}

/** Delete a saved script. Returns true on success. */
export async function deleteScript(id: string): Promise<boolean> {
  try {
    const response = await fetch(`/api/scripts/${encodeURIComponent(id)}`, { method: "DELETE" });
    return response.ok;
  } catch {
    return false;
  }
}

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
