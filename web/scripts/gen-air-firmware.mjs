/*
 * Copy the EMWaver Air build artifacts into web/public/firmware/air/ and write a
 * manifest the browser flasher (esptool-js) consumes.
 *
 * The .bin files are large build outputs and are git-ignored; run this after a
 * firmware build to refresh them:
 *
 *   (cd ../esp && idf.py -B build-air build)
 *   node scripts/gen-air-firmware.mjs
 *
 * Offsets mirror esp/build-air/flasher_args.json (ESP32-S3, 8MB, OTA layout).
 */
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const buildDir = join(here, "../../esp/build-air");
const outDir = join(here, "../public/firmware/air");

const parts = [
  { path: "bootloader.bin", src: "bootloader/bootloader.bin", offset: 0x0 },
  { path: "partition-table.bin", src: "partition_table/partition-table.bin", offset: 0x8000 },
  { path: "ota_data_initial.bin", src: "ota_data_initial.bin", offset: 0x10000 },
  { path: "emwaveresp.bin", src: "emwaveresp.bin", offset: 0x20000 },
];

if (!existsSync(buildDir)) {
  console.error(`build dir not found: ${buildDir}\nBuild the Air firmware first (see esp/AIR.md).`);
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

for (const p of parts) {
  const src = join(buildDir, p.src);
  if (!existsSync(src)) {
    console.error(`missing artifact: ${src}`);
    process.exit(1);
  }
  copyFileSync(src, join(outDir, p.path));
}

const manifest = {
  name: "EMWaver Air",
  chipFamily: "ESP32-S3",
  flashMode: "dio",
  flashFreq: "80m",
  flashSize: "8MB",
  parts: parts.map(({ path, offset }) => ({ path, offset })),
};
writeFileSync(join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`wrote ${outDir}/manifest.json + ${parts.length} bin files`);
