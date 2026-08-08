/*
 * Bundle the container server (the static site plus the IR API) into a single
 * dist/server.mjs so the runtime image only needs Node + the bundle, with no
 * node_modules.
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
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  legalComments: "none",
});

console.log("built dist/server.mjs");
