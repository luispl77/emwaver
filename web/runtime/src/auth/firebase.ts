/*
 * Firebase ID-token verification for the EMWaver Air server.
 *
 * The browser signs in with the Firebase client SDK against the SAME Firebase
 * project as Continual, then POSTs the resulting ID token to /api/auth/firebase.
 * Here we verify it server-side and resolve the canonical identity, which the
 * caller maps onto a shared core.users row. Ported from mdl/lib/firebase-admin.ts
 * with the Next.js coupling removed.
 */
import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import {
  getFirebaseAdminServiceAccount,
  getFirebaseApiKey,
  getFirebaseProjectId,
  hasFirebaseAdminCredentials,
} from "../server-env.ts";

export type VerifiedFirebaseUser = {
  uid: string;
  email: string | null;
  displayName: string | null;
  picture: string | null;
};

function getFirebaseAdminApp(): App {
  if (getApps().length > 0) return getApps()[0]!;
  const serviceAccount = getFirebaseAdminServiceAccount();
  return initializeApp({
    credential: cert({
      projectId: serviceAccount.projectId,
      clientEmail: serviceAccount.clientEmail,
      privateKey: serviceAccount.privateKey,
    }),
    projectId: getFirebaseProjectId() || serviceAccount.projectId,
  });
}

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser | null> {
  if (!idToken) return null;
  try {
    if (hasFirebaseAdminCredentials()) {
      const auth = getAuth(getFirebaseAdminApp());
      const decoded = await auth.verifyIdToken(idToken);
      const userRecord = await auth.getUser(decoded.uid).catch(() => null);
      return {
        uid: decoded.uid,
        email: decoded.email ?? userRecord?.email ?? null,
        displayName: (typeof decoded.name === "string" ? decoded.name : null) ?? userRecord?.displayName ?? null,
        picture: (typeof decoded.picture === "string" ? decoded.picture : null) ?? userRecord?.photoURL ?? null,
      };
    }

    // Fallback when only the public API key is configured (no admin service
    // account): verify by exchanging the token at Google's identity toolkit.
    const response = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(getFirebaseApiKey())}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ idToken }),
        cache: "no-store",
      },
    );
    if (!response.ok) return null;
    const json = (await response.json()) as {
      users?: Array<{ localId?: string; email?: string; displayName?: string; photoUrl?: string }>;
    };
    const user = json.users?.[0];
    if (!user?.localId) return null;
    return {
      uid: user.localId,
      email: user.email ?? null,
      displayName: user.displayName ?? null,
      picture: user.photoUrl ?? null,
    };
  } catch {
    return null;
  }
}
