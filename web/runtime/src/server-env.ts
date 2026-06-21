/*
 * Server-side env access for the EMWaver Air container (relay + auth + DB).
 *
 * EMWaver shares the Continual Postgres and the same Firebase project as the
 * `mdl` app, so the env var names mirror mdl/lib/env.ts deliberately: the same
 * DATABASE_URL and FIREBASE_* secrets configure both products. The one EMWaver-
 * specific secret is EMWAVER_SESSION_SECRET — the session cookie is independent
 * from mdl's so the two products' sessions never depend on each other.
 *
 * These getters only run in the Node server (server.ts/relay.ts), never in the
 * static /air bundle.
 */
import type { ConnectionOptions } from "node:tls";

function readEnv(name: string): string {
  return (process.env[name] ?? "").trim();
}

function readRequiredEnv(name: string): string {
  const value = readEnv(name);
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

function parseBoolean(value: string, fallback: boolean): boolean {
  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return fallback;
}

// ---- Postgres (shared Continual database) ----

export function getPostgresConnectionString(): string {
  return readRequiredEnv("DATABASE_URL");
}

function isLocalDatabaseHost(hostname: string): boolean {
  return ["localhost", "127.0.0.1", "::1"].includes(hostname);
}

export function getPostgresSslConfig(): boolean | ConnectionOptions {
  const mode = readEnv("PGSSLMODE").toLowerCase();
  if (mode === "disable") return false;
  if (["require", "prefer", "verify-ca", "verify-full"].includes(mode)) {
    return { rejectUnauthorized: parseBoolean(readEnv("PGSSL_REJECT_UNAUTHORIZED"), mode.startsWith("verify")) };
  }
  try {
    const url = new URL(getPostgresConnectionString());
    const sslmode = url.searchParams.get("sslmode")?.toLowerCase();
    if (sslmode === "disable") return false;
    if (["require", "verify-ca", "verify-full"].includes(sslmode ?? "")) {
      return { rejectUnauthorized: parseBoolean(readEnv("PGSSL_REJECT_UNAUTHORIZED"), true) };
    }
    if (!isLocalDatabaseHost(url.hostname)) {
      return { rejectUnauthorized: parseBoolean(readEnv("PGSSL_REJECT_UNAUTHORIZED"), false) };
    }
  } catch {
    return process.env.NODE_ENV === "production" ? { rejectUnauthorized: true } : false;
  }
  return false;
}

// ---- Firebase (same project as Continual) ----

export function getFirebaseApiKey(): string {
  return readRequiredEnv("FIREBASE_API_KEY");
}

export function getFirebaseProjectId(): string {
  return readRequiredEnv("FIREBASE_PROJECT_ID");
}

/**
 * Public Firebase web config served to the browser via /api/runtime-config.
 * These values are not secret (they ship in any Firebase web app). Returns null
 * unless the full set is present, which is how the client decides auth is off.
 */
export type PublicFirebaseConfig = {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
};

export function getPublicFirebaseConfig(): PublicFirebaseConfig | null {
  const apiKey = readEnv("FIREBASE_API_KEY");
  const authDomain = readEnv("FIREBASE_AUTH_DOMAIN");
  const projectId = readEnv("FIREBASE_PROJECT_ID");
  const appId = readEnv("FIREBASE_APP_ID");
  if (!apiKey || !authDomain || !projectId || !appId) return null;
  return { apiKey, authDomain, projectId, appId };
}

export function hasFirebaseAdminCredentials(): boolean {
  return Boolean(
    readEnv("FIREBASE_ADMIN_JSON_B64")
      || readEnv("FIREBASE_SERVICE_ACCOUNT_JSON")
      || (readEnv("FIREBASE_CLIENT_EMAIL") && readEnv("FIREBASE_PRIVATE_KEY")),
  );
}

export type FirebaseServiceAccount = {
  projectId: string;
  clientEmail: string;
  privateKey: string;
};

export function getFirebaseAdminServiceAccount(): FirebaseServiceAccount {
  const rawBase64 = readEnv("FIREBASE_ADMIN_JSON_B64");
  if (rawBase64) {
    return JSON.parse(Buffer.from(rawBase64, "base64").toString("utf8")) as FirebaseServiceAccount;
  }
  const rawJson = readEnv("FIREBASE_SERVICE_ACCOUNT_JSON");
  if (rawJson) {
    return JSON.parse(rawJson) as FirebaseServiceAccount;
  }
  return {
    projectId: getFirebaseProjectId(),
    clientEmail: readRequiredEnv("FIREBASE_CLIENT_EMAIL"),
    privateKey: readRequiredEnv("FIREBASE_PRIVATE_KEY").replace(/\\n/g, "\n"),
  };
}

// ---- AI agent (MGPT proxy) ----

/**
 * Trusted-service config for reaching the MGPT inference backend — the same
 * OpenAI-compatible generation backend the `mdl` platform gateway forwards to
 * (`/api/mgpt/chat/completions`). EMWaver is first-party: it authenticates as a
 * service with the shared secret (never a per-user API key) and attributes the
 * spend to the signed-in user itself via `debitUsageCredits`. Read at request
 * time so the secret never ships in the client bundle or the repo. Returns
 * empty strings when unconfigured — the endpoint degrades to a clear 503.
 */
export function getMgptBackendConfig(): { baseUrl: string; secret: string } {
  return {
    baseUrl: readEnv("MGPT_GENERATION_BACKEND_URL").trim().replace(/\/$/, ""),
    secret: readEnv("MGPT_GENERATION_BACKEND_SECRET").trim(),
  };
}

/**
 * Optional system-prompt override for the agent, loaded from the environment so
 * any proprietary prompt pack stays out of the committed repo. When unset, the
 * endpoint falls back to a minimal, generic prompt defined in code.
 */
export function getAgentSystemPrompt(): string {
  return readEnv("EMWAVER_AGENT_SYSTEM_PROMPT");
}

// ---- Session ----

export function getEmwaverSessionSecret(): string {
  return readRequiredEnv("EMWAVER_SESSION_SECRET");
}

export function getEmwaverSessionMaxAgeSeconds(): number {
  const raw = Number.parseInt(readEnv("EMWAVER_SESSION_MAX_AGE_SECONDS"), 10);
  if (Number.isFinite(raw) && raw > 0) return raw;
  return 60 * 60 * 24 * 30; // 30 days
}

export function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

/**
 * Whether auth is enforced. Off by default for local bench work so the existing
 * /air flows keep working without a database; turn on in deploy.
 */
export function isAuthRequired(): boolean {
  return parseBoolean(readEnv("EMWAVER_AUTH_REQUIRED"), false);
}
