/*
 * Container entrypoint for the EMWaver Air deployment: one Node process that
 * serves the static /air export AND runs the pairing relay on a single origin.
 *
 * Same origin keeps cross-origin isolation (COOP/COEP) under our control and
 * avoids CORS between the page and the relay. Bundled by scripts/build-server.mjs
 * into dist/server.js and run in the container as `node dist/server.js`.
 *
 *   PORT       listen port            (default 8080)
 *   HOST       bind address           (default 0.0.0.0)
 *   STATIC_DIR static export to serve  (default ./static)
 *
 * NOTE: the relay pairs device+app in process memory, so the Container App must
 * run a single replica (max-replicas=1). min-replicas may be 0 (scale to zero).
 */
import { mkdirSync } from "node:fs";
import { startRelay } from "./relay.ts";
import { getUserFilesRoot } from "./files/store.ts";

const port = Number(process.env.PORT ?? 8080);
const host = process.env.HOST ?? "0.0.0.0";
const staticDir = process.env.STATIC_DIR ?? "./static";

// Per-user workspace root (EMWAVER_USER_FILES_DIR; a mounted volume in
// production). Created up front so a missing mount fails loudly at boot.
const userFilesRoot = getUserFilesRoot();
mkdirSync(userFilesRoot, { recursive: true });

startRelay(port, host, staticDir).then((h) => {
  console.log(`[server] EMWaver Air on :${h.port} — static ${staticDir}, relay /device + /app, user files ${userFilesRoot}`);
});
