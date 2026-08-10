/*
 * Container entrypoint for emwaver.ai.
 *
 * Bundled by scripts/build-server.mjs into dist/server.mjs and run in the
 * container as `node dist/server.mjs`. The process is stateless — it holds no
 * sessions, no pairing state, and no user data — so it can scale freely.
 *
 *   PORT       listen port            (default 8080)
 *   HOST       bind address           (default 0.0.0.0)
 *   STATIC_DIR static export to serve  (default ./static)
 *
 * That is the whole configuration. IR_SERVICE_URL went with the IR API: remote
 * codes are bundled in the apps and rendered on-device, so there is no sidecar
 * to point at and nothing here for the apps to call.
 */
import { startSiteServer } from "./site-server.ts";

const port = Number(process.env.PORT ?? 8080);
const host = process.env.HOST ?? "0.0.0.0";
const staticDir = process.env.STATIC_DIR ?? "./static";

startSiteServer(port, host, staticDir).then((h) => {
  console.log(`[server] emwaver.ai on :${h.port} — static ${staticDir}`);
});
