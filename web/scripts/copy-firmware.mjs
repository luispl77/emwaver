/*
 * Copy the committed STM32 image into the static export, and write a manifest
 * describing it.
 *
 *   firmware/emwaver.bin  ->  web/public/firmware/emwaver.bin
 *                         ->  web/public/firmware/emwaver.json
 *
 * `firmware/emwaver.bin` is the ONLY committed copy. The copy under public/ is
 * generated at build time and gitignored, because two committed blobs cannot be
 * diffed: nothing would catch the stale one, and a stale firmware image is
 * indistinguishable from a good one until it is on somebody's board.
 *
 * The manifest is derived from the bytes, never hand-maintained. The page shows
 * the SHA-256 and re-checks it against what the browser actually downloaded, so
 * "is this the image the repo ships?" is answerable rather than asserted.
 *
 * Missing source is a hard failure. Shipping /flash with a primary button that
 * 404s would be worse than not building at all.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.join(here, "..");
const repoRoot = path.join(webRoot, "..");

const source = path.join(repoRoot, "firmware", "emwaver.bin");
const outDir = path.join(webRoot, "public", "firmware");

let bytes;
try {
  bytes = await readFile(source);
} catch (error) {
  if (error?.code === "ENOENT") {
    console.error(
      `\ncopy-firmware: ${path.relative(repoRoot, source)} is missing.\n` +
        `  /flash offers this image as its primary path, so building without it would\n` +
        `  ship a page whose main button 404s. Rebuild it — see firmware/README.md.\n`,
    );
    process.exit(1);
  }
  throw error;
}

const sha256 = createHash("sha256").update(bytes).digest("hex");

// The commit that last touched the image — i.e. the one it was COMMITTED IN,
// which is deliberately not the same as the commit it was BUILT FROM (see
// firmware/README.md: the build necessarily predates the commit adding it).
// The manifest field and the page label both say "committed in" for that
// reason; conflating the two would put a false provenance claim on a public
// page. Derived, never typed: a hand-written version string would be a claim
// nothing checks, and this file exists so the page states only what the bytes
// can back up.
let committedIn = null;
try {
  committedIn = execFileSync("git", ["log", "-1", "--format=%h", "--", source], {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim() || null;
} catch {
  // Not a git checkout, or git is unavailable — the manifest simply omits it.
}

await mkdir(outDir, { recursive: true });
await writeFile(path.join(outDir, "emwaver.bin"), bytes);
await writeFile(
  path.join(outDir, "emwaver.json"),
  JSON.stringify({ bytes: bytes.byteLength, sha256, committedIn }, null, 2) + "\n",
);

console.log(
  `copy-firmware: emwaver.bin -> public/firmware (${bytes.byteLength} bytes, sha256 ${sha256.slice(0, 12)}…${committedIn ? `, committed in ${committedIn}` : ""})`,
);
