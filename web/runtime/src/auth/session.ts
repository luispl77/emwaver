/*
 * Stateless EMWaver session cookie.
 *
 * After a Firebase ID token is verified and mapped to a shared core.users row,
 * we mint an HMAC-signed cookie holding the canonical Continual user id. No
 * server-side session store: the signature is the trust anchor. Mirrors mdl's
 * lib/auth-session.ts (issuer "emwaver", separate secret) but trimmed to what
 * the standalone-login flow needs — no remembered-accounts / multi-domain logic.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { getEmwaverSessionMaxAgeSeconds, getEmwaverSessionSecret, isProduction } from "../server-env.ts";

export const EMWAVER_SESSION_COOKIE_NAME = "emwaver_session";

export type SessionUser = {
  /** Canonical Continual user id (core.users.id). */
  uid: string;
  firebaseUid: string | null;
  email: string | null;
  name: string | null;
  picture: string | null;
};

type SessionPayload = SessionUser & {
  iss: "emwaver";
  iat: number;
  exp: number;
};

function encode(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

function decode(value: string): string {
  return Buffer.from(value, "base64url").toString("utf8");
}

function sign(encodedPayload: string): string {
  return createHmac("sha256", getEmwaverSessionSecret()).update(encodedPayload).digest("base64url");
}

export function createSessionToken(user: SessionUser): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    iss: "emwaver",
    uid: user.uid,
    firebaseUid: user.firebaseUid,
    email: user.email,
    name: user.name,
    picture: user.picture,
    iat: now,
    exp: now + getEmwaverSessionMaxAgeSeconds(),
  };
  const encodedPayload = encode(JSON.stringify(payload));
  return `${encodedPayload}.${sign(encodedPayload)}`;
}

export function verifySessionToken(token: string | null | undefined): SessionUser | null {
  if (!token) return null;
  const [encodedPayload, encodedSignature] = token.split(".", 2);
  if (!encodedPayload || !encodedSignature) return null;

  const expected = Buffer.from(sign(encodedPayload));
  const actual = Buffer.from(encodedSignature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;

  try {
    const payload = JSON.parse(decode(encodedPayload)) as SessionPayload;
    const now = Math.floor(Date.now() / 1000);
    if (payload.iss !== "emwaver" || payload.exp <= now) return null;
    return {
      uid: payload.uid,
      firebaseUid: payload.firebaseUid ?? null,
      email: payload.email ?? null,
      name: payload.name ?? null,
      picture: payload.picture ?? null,
    };
  } catch {
    return null;
  }
}

function readCookie(cookieHeader: string | null | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const entry of cookieHeader.split(/;\s*/)) {
    const sep = entry.indexOf("=");
    if (sep < 0) continue;
    if (entry.slice(0, sep).trim() !== name) continue;
    const value = entry.slice(sep + 1).trim();
    if (value) return value;
  }
  return null;
}

export function getSessionUserFromCookieHeader(cookieHeader: string | null | undefined): SessionUser | null {
  return verifySessionToken(readCookie(cookieHeader, EMWAVER_SESSION_COOKIE_NAME));
}

/** Set-Cookie value that establishes the session. */
export function buildSessionCookie(token: string): string {
  const maxAge = getEmwaverSessionMaxAgeSeconds();
  const parts = [
    `${EMWAVER_SESSION_COOKIE_NAME}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (isProduction()) parts.push("Secure");
  return parts.join("; ");
}

/** Set-Cookie value that clears the session. */
export function buildClearedSessionCookie(): string {
  const parts = [`${EMWAVER_SESSION_COOKIE_NAME}=`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"];
  if (isProduction()) parts.push("Secure");
  return parts.join("; ");
}
