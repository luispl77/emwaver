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
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

// The app-partition image is what OTA streams (just the app, not bootloader /
// partition table). It is the same artifact as the 0x20000 part above.
const OTA_APP_PART = "emwaveresp.bin";

// Read the firmware version the build was cut from, so the web app can compare
// the bundled "latest" against the device's reported running version.
function readFirmwareVersion() {
  const header = join(here, "../../esp/main/libraries/firmware_version.h");
  const text = readFileSync(header, "utf8");
  const pick = (name) => {
    const m = text.match(new RegExp(`EMWAVER_FIRMWARE_VERSION_${name}\\s+(\\d+)`));
    return m ? Number(m[1]) : 0;
  };
  return { major: pick("MAJOR"), minor: pick("MINOR"), patch: pick("PATCH") };
}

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

// OTA descriptor: the app image, its size and SHA-256 (the device verifies this
// SHA at `ota end` before flipping the boot slot), plus the version this build
// carries. The /air page checks `version` against the device's running fwver and
// streams `path` over the relay's ota-data lane when an update is available.
const appBytes = readFileSync(join(buildDir, OTA_APP_PART));
const version = readFirmwareVersion();
const ota = {
  path: OTA_APP_PART,
  size: appBytes.length,
  sha256: createHash("sha256").update(appBytes).digest("hex"),
};

const manifest = {
  name: "EMWaver Air",
  chipFamily: "ESP32-S3",
  flashMode: "dio",
  flashFreq: "80m",
  flashSize: "8MB",
  version,
  parts: parts.map(({ path, offset }) => ({ path, offset })),
  ota,
};
writeFileSync(join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(
  `wrote ${outDir}/manifest.json + ${parts.length} bin files ` +
    `(v${version.major}.${version.minor}.${version.patch}, ota ${ota.size} bytes)`,
);
