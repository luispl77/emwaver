/*
 * Auth/account HTTP endpoints, mounted on the relay's HTTP server so the /air
 * page and these routes share one origin (no CORS, cookies "just work").
 *
 *   POST /api/auth/firebase   { idToken }  -> verify, upsert core.users, set cookie
 *   POST /api/auth/signout                 -> clear cookie
 *   GET  /api/session                      -> { user | null }
 *   GET  /api/wallet                       -> { wallet, entitlement } (auth required)
 *
 * Standalone Firebase login: the browser does the Firebase sign-in itself and
 * sends us the ID token; we never redirect to the Continual platform. SSO via
 * the platform's auth_handoffs table can be layered on later without changing
 * the session/cookie format.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { verifyFirebaseIdToken } from "./firebase.ts";
import {
  buildClearedSessionCookie,
  buildSessionCookie,
  createSessionToken,
  getSessionUserFromCookieHeader,
  type SessionUser,
} from "./session.ts";
import { ensureCoreUser, getEmwaverEntitlement, getWalletSummary } from "../db/core.ts";
import { ensureWorkspace } from "../files/seed.ts";
import { getPublicFirebaseConfig, isAuthRequired } from "../server-env.ts";

function sendJson(res: ServerResponse, status: number, body: unknown, extraHeaders: Record<string, string> = {}): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extraHeaders });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage, maxBytes = 64 * 1024): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function publicUser(user: SessionUser) {
  return { uid: user.uid, email: user.email, name: user.name, picture: user.picture };
}

async function handleFirebaseSignIn(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let body: { idToken?: unknown };
  try {
    body = (await readJsonBody(req)) as { idToken?: unknown };
  } catch (error) {
    sendJson(res, 400, { error: error instanceof Error ? error.message : "bad request" });
    return;
  }
  const idToken = typeof body.idToken === "string" ? body.idToken : "";
  if (!idToken) {
    sendJson(res, 400, { error: "idToken is required" });
    return;
  }

  const verified = await verifyFirebaseIdToken(idToken);
  if (!verified) {
    sendJson(res, 401, { error: "invalid Firebase token" });
    return;
  }

  let coreUser;
  try {
    coreUser = await ensureCoreUser({
      firebaseUid: verified.uid,
      email: verified.email,
      displayName: verified.displayName,
      avatarUrl: verified.picture,
      identities: [
        {
          provider: "firebase",
          providerUserId: verified.uid,
          email: verified.email,
          displayName: verified.displayName,
        },
      ],
    });
  } catch (error) {
    console.error("[emwaver auth] ensureCoreUser failed", error);
    sendJson(res, 503, { error: "account store unavailable" });
    return;
  }

  const sessionUser: SessionUser = {
    uid: coreUser.id,
    firebaseUid: verified.uid,
    email: coreUser.email ?? verified.email,
    name: coreUser.display_name ?? verified.displayName,
    picture: coreUser.avatar_url ?? verified.picture,
  };
  // Provision the user's file workspace (seed defaults + migrate legacy rows)
  // in the background; the /api/files choke point retries any failure.
  void ensureWorkspace(coreUser.id).catch((error) => {
    console.error("[emwaver auth] workspace provisioning failed", error);
  });
  const token = createSessionToken(sessionUser);
  sendJson(res, 200, { user: publicUser(sessionUser) }, { "set-cookie": buildSessionCookie(token) });
}

function handleSignOut(res: ServerResponse): void {
  sendJson(res, 200, { ok: true }, { "set-cookie": buildClearedSessionCookie() });
}

function handleRuntimeConfig(res: ServerResponse): void {
  // The static /air bundle has no build-time env, so it learns the public
  // Firebase config (and whether auth is on) from here at runtime. A null
  // firebase config is how the client decides sign-in is unavailable.
  const firebase = getPublicFirebaseConfig();
  sendJson(res, 200, {
    authEnabled: firebase !== null,
    authRequired: isAuthRequired(),
    firebase,
  });
}

function handleSession(req: IncomingMessage, res: ServerResponse): void {
  const user = getSessionUserFromCookieHeader(req.headers.cookie);
  sendJson(res, 200, { user: user ? publicUser(user) : null });
}

async function handleWallet(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const user = getSessionUserFromCookieHeader(req.headers.cookie);
  if (!user) {
    sendJson(res, 401, { error: "not signed in" });
    return;
  }
  try {
    const [wallet, entitlement] = await Promise.all([
      getWalletSummary(user.uid),
      getEmwaverEntitlement(user.uid),
    ]);
    sendJson(res, 200, { wallet, entitlement });
  } catch (error) {
    console.error("[emwaver auth] wallet lookup failed", error);
    sendJson(res, 503, { error: "wallet unavailable" });
  }
}

/**
 * Dispatch /api/* auth routes. Returns true if the request was handled (so the
 * relay's HTTP server should stop), false to fall through to static serving.
 */
export function handleAuthHttp(req: IncomingMessage, res: ServerResponse): boolean {
  const method = (req.method ?? "GET").toUpperCase();
  const path = (req.url ?? "").split("?")[0].replace(/\/$/, "") || "/";

  if (path === "/api/auth/firebase") {
    if (method !== "POST") {
      sendJson(res, 405, { error: "method not allowed" });
      return true;
    }
    void handleFirebaseSignIn(req, res);
    return true;
  }
  if (path === "/api/auth/signout") {
    if (method !== "POST") {
      sendJson(res, 405, { error: "method not allowed" });
      return true;
    }
    handleSignOut(res);
    return true;
  }
  if (path === "/api/runtime-config") {
    handleRuntimeConfig(res);
    return true;
  }
  if (path === "/api/session") {
    handleSession(req, res);
    return true;
  }
  if (path === "/api/wallet") {
    void handleWallet(req, res);
    return true;
  }
  return false;
}
