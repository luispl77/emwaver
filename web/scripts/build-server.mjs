/*
 * Bundle the container server (static /air export server + pairing relay) into a
 * single dist/server.mjs so the runtime image only needs Node + the bundle (no
 * node_modules; `ws` is bundled in). Mirrors scripts/build-worker.mjs.
 */
import { build } from "esbuild";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

await build({
  entryPoints: [join(here, "../runtime/src/server.ts")],
  outfile: join(here, "../dist/server.mjs"),
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
  // ws ships optional native acceleration addons; they're not required (ws falls
  // back to pure JS), so mark them external to avoid bundling/resolution noise.
  external: ["bufferutil", "utf-8-validate"],
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  legalComments: "none",
});

console.log("built dist/server.mjs");
