import type { PublicFirebaseConfig } from "@/lib/emwaver/clientAuth";

/*
 * Public Firebase web config for the shared Continual project (`continualmi`).
 *
 * These values are NOT secret — Firebase web API keys identify the project, they
 * don't authorize anything (access is gated by Firebase Auth + security rules),
 * and they ship verbatim in every web client. Baking them in means the account
 * UI is always present (like the Continual platform) without depending on the
 * relay's /api/runtime-config being reachable. The same project as `mdl`, so a
 * sign-in here resolves to the same core.users row.
 *
 * /api/runtime-config may still override this at runtime (e.g. to point a staging
 * deploy at a different project, or to disable auth).
 */
export const EMWAVER_FIREBASE_CONFIG: PublicFirebaseConfig = {
  apiKey: "AIzaSyCbilcl_yK0Qic5XkolZEM8nre3V2xpF_U",
  authDomain: "continualmi.firebaseapp.com",
  projectId: "continualmi",
  appId: "1:986567749871:web:143ef1caa3837814ff6b1a",
};
