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

/* ── User signal storage (Slice 8) ──────────────────────────────────────────
 * The binary sibling of the script helpers above. Captured/loaded waveforms a
 * user has saved, gated by the same Plus/Max "file storage" feature. Listing
 * returns metadata only (no bytes); fetchSignalBody pulls one signal's bytes on
 * demand. Bodies cross the wire as base64 since the endpoints speak JSON. */

/** Capture parameters carried alongside a signal (sampleRate, frequencyHz, …). */
export type SignalMeta = Record<string, unknown>;

/** A saved signal without its bytes — what listings return. */
export type SignalInfo = {
  id: string;
  name: string;
  meta: SignalMeta;
  byteLength: number;
  updatedAt: string;
};

/** Distinguishes a plan-gate refusal (402) from any other save failure. */
export type SaveSignalResult =
  | { ok: true; signal: SignalInfo }
  | { ok: false; upsell: boolean; error: string };

function parseSignal(raw: unknown): SignalInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Partial<SignalInfo> & { byteLength?: unknown; meta?: unknown };
  if (typeof s.id !== "string" || !s.id) return null;
  return {
    id: s.id,
    name: typeof s.name === "string" ? s.name : "",
    meta: s.meta && typeof s.meta === "object" && !Array.isArray(s.meta) ? (s.meta as SignalMeta) : {},
    byteLength: typeof s.byteLength === "number" ? s.byteLength : 0,
    updatedAt: typeof s.updatedAt === "string" ? s.updatedAt : "",
  };
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

/**
 * The signed-in user's saved signals (metadata only). Returns null when storage
 * is unavailable (signed out, no relay, or auth disabled) so the UI can hide the
 * library. An empty array means "signed in, no saved signals yet".
 */
export async function fetchSignals(): Promise<SignalInfo[] | null> {
  try {
    const response = await fetch("/api/signals", { cache: "no-store" });
    if (!response.ok) return null;
    const json = (await response.json()) as { signals?: unknown };
    if (!Array.isArray(json.signals)) return null;
    return json.signals.map(parseSignal).filter((s): s is SignalInfo => s !== null);
  } catch {
    return null;
  }
}

/** Fetch one saved signal's raw bytes, or null if unavailable / not found. */
export async function fetchSignalBody(id: string): Promise<Uint8Array | null> {
  try {
    const response = await fetch(`/api/signals/${encodeURIComponent(id)}`, { cache: "no-store" });
    if (!response.ok) return null;
    const json = (await response.json()) as { signal?: { body?: unknown } };
    const body = json.signal?.body;
    return typeof body === "string" ? fromBase64(body) : null;
  } catch {
    return null;
  }
}

/**
 * Create a new saved signal. Saving is the Plus/Max "file storage" feature: a
 * 402 comes back as { ok:false, upsell:true } so the caller renders an upsell
 * rather than an error.
 */
export async function createSignal(
  name: string,
  bytes: Uint8Array,
  meta?: SignalMeta,
): Promise<SaveSignalResult> {
  return saveSignalRequest("/api/signals", "POST", { name, body: toBase64(bytes), meta });
}

/** Update an existing saved signal (name, bytes, and/or meta). Same 402 upsell. */
export async function updateSignal(
  id: string,
  patch: { name?: string; bytes?: Uint8Array; meta?: SignalMeta },
): Promise<SaveSignalResult> {
  const body: Record<string, unknown> = {};
  if (patch.name !== undefined) body.name = patch.name;
  if (patch.bytes !== undefined) body.body = toBase64(patch.bytes);
  if (patch.meta !== undefined) body.meta = patch.meta;
  return saveSignalRequest(`/api/signals/${encodeURIComponent(id)}`, "PUT", body);
}

async function saveSignalRequest(
  url: string,
  method: "POST" | "PUT",
  body: Record<string, unknown>,
): Promise<SaveSignalResult> {
  try {
    const response = await fetch(url, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await response.json().catch(() => null)) as
      | { signal?: unknown; error?: string; upsell?: boolean }
      | null;
    if (response.status === 402) {
      return { ok: false, upsell: true, error: json?.error || "Saving requires Plus or Max." };
    }
    if (!response.ok) {
      return { ok: false, upsell: false, error: json?.error || "Could not save signal." };
    }
    const signal = parseSignal(json?.signal);
    if (!signal) return { ok: false, upsell: false, error: "Save response was missing the signal." };
    return { ok: true, signal };
  } catch {
    return { ok: false, upsell: false, error: "Could not reach signal storage." };
  }
}

/** Delete a saved signal. Returns true on success. */
export async function deleteSignal(id: string): Promise<boolean> {
  try {
    const response = await fetch(`/api/signals/${encodeURIComponent(id)}`, { method: "DELETE" });
    return response.ok;
  } catch {
    return false;
  }
}

/* ── AI agent (Slice 7) ─────────────────────────────────────────────────── */

/** A chat message in the agent thread. The thread is kept as plain text turns;
 *  the server converts them to the MGPT/OpenAI messages array. */
export type AgentMessage = { role: "user" | "assistant"; content: unknown };

/** Read-only device context the agent is grounded in (recent console, the open
 *  script, connected device + firmware info). */
export type AgentContext = {
  deviceId?: string;
  firmwareVersion?: string | null;
  linkState?: string;
  scriptName?: string;
  scriptBody?: string;
  console?: string;
};

/** A tool call the model wants the browser to run. */
export type AgentToolCall = { id: string; name: string; input: Record<string, unknown> };

/** The browser's result for a delegated tool call, fed back into the loop. */
export type AgentToolResult = { text: string; isError?: boolean };

/** Streaming callbacks for one agent run (a full multi-turn loop). */
export type AgentStreamHandlers = {
  onText?: (delta: string) => void;
  /** Execute a tool the server delegated (may await user confirmation) and
   *  return its result. The loop continues once this resolves. */
  runTool?: (call: AgentToolCall) => Promise<AgentToolResult>;
  /** Server acknowledged a tool result was fed back into the loop. */
  onToolResult?: (id: string, isError: boolean) => void;
  onDone?: () => void;
  /** Distinguishes a plan-gate refusal (402) from any other failure. */
  onError?: (error: string, upsell: boolean) => void;
};

/**
 * Run a full agent loop against the server-side Pi loop (which holds the MGPT
 * service secret — never the browser). The server streams text, and when the
 * model calls a tool it delegates execution here: `runTool` runs it in the
 * browser (awaiting user confirmation where needed) and its result is posted
 * back so the loop can continue. Returns an abort function.
 *
 * SSE event contract from the server: `session` {id}, `text` {delta},
 * `tool_request` {id,name,input}, `tool_result` {id,isError}, `done`, `error`.
 */
export function streamAgent(
  messages: AgentMessage[],
  context: AgentContext,
  handlers: AgentStreamHandlers,
): () => void {
  const controller = new AbortController();

  void (async () => {
    let response: Response;
    try {
      response = await fetch("/api/agent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ messages, context }),
        signal: controller.signal,
      });
    } catch {
      handlers.onError?.("Could not reach the AI agent.", false);
      return;
    }

    if (response.status === 402) {
      const json = (await response.json().catch(() => null)) as { error?: string } | null;
      handlers.onError?.(json?.error || "The in-app AI agent requires Plus or Max.", true);
      return;
    }
    if (response.status === 401) {
      handlers.onError?.("Sign in to use the AI agent.", false);
      return;
    }
    if (!response.ok || !response.body) {
      const json = (await response.json().catch(() => null)) as { error?: string } | null;
      handlers.onError?.(json?.error || "The AI agent is unavailable.", false);
      return;
    }

    let sessionId = "";

    // Execute a delegated tool in the browser and post the result back so the
    // server-side loop can resume. Runs sequentially with stream reading — the
    // server doesn't emit more until it receives this result.
    const runAndReport = async (call: AgentToolCall) => {
      let result: AgentToolResult;
      try {
        result = (await handlers.runTool?.(call)) ?? { text: "(no tool handler)", isError: true };
      } catch (error) {
        result = { text: error instanceof Error ? error.message : "tool failed", isError: true };
      }
      await fetch("/api/agent/tool-result", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId, toolCallId: call.id, text: result.text, isError: Boolean(result.isError) }),
        signal: controller.signal,
      }).catch(() => undefined);
    };

    const handleRecord = async (event: string, data: string) => {
      let payload: Record<string, unknown> = {};
      try {
        payload = data ? (JSON.parse(data) as Record<string, unknown>) : {};
      } catch {
        return;
      }
      switch (event) {
        case "session":
          sessionId = typeof payload.id === "string" ? payload.id : "";
          break;
        case "text":
          if (typeof payload.delta === "string") handlers.onText?.(payload.delta);
          break;
        case "tool_request":
          await runAndReport({
            id: String(payload.id ?? ""),
            name: String(payload.name ?? ""),
            input: (payload.input as Record<string, unknown>) ?? {},
          });
          break;
        case "tool_result":
          handlers.onToolResult?.(String(payload.id ?? ""), Boolean(payload.isError));
          break;
        case "done":
          handlers.onDone?.();
          break;
        case "error":
          handlers.onError?.((payload.error as string) || "The AI agent stream failed.", false);
          break;
      }
    };

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let sep: number;
        // SSE records are separated by a blank line.
        while ((sep = buf.indexOf("\n\n")) !== -1) {
          const record = buf.slice(0, sep);
          buf = buf.slice(sep + 2);
          let event = "message";
          let dataLine = "";
          for (const line of record.split("\n")) {
            if (line.startsWith("event:")) event = line.slice(6).trim();
            else if (line.startsWith("data:")) dataLine += line.slice(5).trim();
          }
          await handleRecord(event, dataLine);
        }
      }
    } catch {
      if (!controller.signal.aborted) handlers.onError?.("The AI agent stream was interrupted.", false);
    }
  })();

  return () => controller.abort();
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
