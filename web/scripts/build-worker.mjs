/*
 * Bundle the .emw engine worker into a standalone /public/engine-worker.js.
 *
 * Next's webpack does not reliably emit `new Worker(new URL(...))`, so we
 * pre-bundle the worker (engine + transpiler + embedded module sources) with
 * esbuild and load it as a same-origin classic worker at runtime. Re-run after
 * editing the engine or regenerating emwModuleSources.ts.
 */
import { build } from "esbuild";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

await build({
  entryPoints: [join(here, "../runtime/src/engine/engine-worker.ts")],
  outfile: join(here, "../public/engine-worker.js"),
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2022",
  legalComments: "none",
});

console.log("built public/engine-worker.js");
