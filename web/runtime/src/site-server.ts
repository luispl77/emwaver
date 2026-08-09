/*
 * emwaver.ai — the site server.
 *
 * One Node process doing two jobs:
 *
 *   1. Serve the Next.js static export (the marketing pages, the docs, and the
 *      /flash WebUSB recovery tool).
 *   2. Front the IR API at /api/ir/* — IRDB browsing over the jsDelivr CDN, and
 *      render/decode proxied to the IrpTransmogrifier sidecar. This is the one
 *      network dependency the iOS and Android apps have.
 *
 * There is no pairing relay and no WebSocket any more. The product is the phone
 * apps talking to a board over USB-MIDI, so nothing needs a server in the
 * middle. That also makes this container stateless: no database, no session
 * cookie, no user-files volume, and no single-replica constraint.
 *
 *   PORT       listen port           (default 8080)
 *   HOST       bind address          (default 0.0.0.0)
 *   STATIC_DIR static export to serve (default ./static)
 */

import { createServer, type IncomingMessage, type ServerResponse, type Server } from "node:http";
import { readFile, stat } from "node:fs";
import { join, normalize, extname, resolve } from "node:path";
import { handleIrHttp } from "./ir/http.ts";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
};

// Serve the Next.js static export (out-emwaver/) from the same origin as the
// relay, so a single Container App serves the page and the relay on one origin.
// The site no longer uses SharedArrayBuffer, so no cross-origin isolation
// (COOP/COEP) headers are set — which also keeps the Firebase sign-in popup able
// to message its opener back.
function serveStatic(req: IncomingMessage, res: ServerResponse, staticDir: string): void {
  let urlPath = decodeURIComponent((req.url ?? "/").split("?")[0]);
  // Map directory routes (trailingSlash export) to their index.html.
  if (urlPath.endsWith("/")) urlPath += "index.html";
  // Resolve safely inside staticDir; reject path traversal.
  //
  // `root` must be absolute before the containment check, because join() strips
  // a leading "./": with the documented default of "./static", join() returns
  // "static/index.html", which does not start with "./static" and 403s every
  // single request. The container always passed an absolute STATIC_DIR, so that
  // default was documented and never once executed until the dockerless move on
  // 2026-08-09 ran it for the first time.
  const root = resolve(staticDir);
  const resolved = normalize(join(root, urlPath));
  if (!resolved.startsWith(root)) {
    res.writeHead(403);
    res.end();
    return;
  }

  const sendFile = (filePath: string): void => {
    readFile(filePath, (err, data) => {
      if (err) {
        // Fall back to the directory's index.html (e.g. /air -> /air/index.html).
        if (!filePath.endsWith("index.html")) {
          sendFile(join(filePath, "index.html"));
          return;
        }
        res.writeHead(404, { "content-type": "text/plain" });
        res.end("404");
        return;
      }
      const ext = extname(filePath).toLowerCase();
      const headers: Record<string, string> = {
        "content-type": MIME[ext] ?? "application/octet-stream",
      };
      if (ext === ".html") {
        headers["cache-control"] = "no-cache";
      } else {
        headers["cache-control"] = "public, max-age=3600";
      }
      res.writeHead(200, headers);
      res.end(data);
    });
  };

  stat(resolved, (err, st) => {
    if (!err && st.isDirectory()) {
      sendFile(join(resolved, "index.html"));
    } else {
      sendFile(resolved);
    }
  });
}

export interface SiteServerHandle {
  port: number;
  close: () => Promise<void>;
}

export function startSiteServer(
  port = 8080,
  host = "0.0.0.0",
  staticDir?: string,
): Promise<SiteServerHandle> {
  const httpServer: Server = createServer((req, res) => {
    const path = (req.url ?? "").split("?")[0];

    if (path === "/healthz") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("ok");
      return;
    }

    // Returns true once it has taken over the response.
    if (path.startsWith("/api/") && handleIrHttp(req, res)) {
      return;
    }

    if (staticDir) {
      serveStatic(req, res, staticDir);
      return;
    }

    res.writeHead(404);
    res.end();
  });

  return new Promise((resolve) => {
    httpServer.listen(port, host, () => {
      const address = httpServer.address();
      const actualPort = typeof address === "object" && address ? address.port : port;
      resolve({
        port: actualPort,
        close: () =>
          new Promise((done) => {
            httpServer.close(() => done());
          }),
      });
    });
  });
}
