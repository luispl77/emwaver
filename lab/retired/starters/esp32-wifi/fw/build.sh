#!/usr/bin/env bash
# Build the sketch and copy exactly what the page flashes into ../web/fw/, with manifest.json.
# Usage: fw/build.sh [sketch]   (default: wifi_scan; the sketch is fw/<sketch>/<sketch>.ino)
set -euo pipefail
cd "$(dirname "$0")"
SKETCH=${1:-wifi_scan}
FQBN=esp32:esp32:esp32
CLI=${ARDUINO_CLI:-arduino-cli}
OUT=../web/fw
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
# kept between builds (the app's workspace/, never in a template): a rebuild compiles only what changed
BUILD=../workspace/build/$SKETCH-${FQBN//:/_}
mkdir -p "$BUILD"

"$CLI" compile -b "$FQBN" --build-path "$BUILD" --output-dir "$TMP/out" "$SKETCH/"
# core 3.3.x also "exports" ~22 MB (elf, map, merged image, sdkconfig) into <sketch>/build/: not wanted here.
rm -rf "$SKETCH/build"

CORE=$("$CLI" core list | awk '$1=="esp32:esp32"{print $2}')
# flash_args is written by the core: first line flash options, then "<offset> <file>" per part.
# It is the same list the Arduino IDE's upload uses (bootloader 0x1000, partitions 0x8000, boot_app0 0xe000, app 0x10000).
ARGS="$BUILD/flash_args"
[ -f "$ARGS" ] || { echo "no flash_args in the build (core changed?)" >&2; exit 1; }

mkdir -p "$OUT"
rm -f "$OUT"/*.bin "$OUT/manifest.json"
parts=""
while read -r addr file; do
  case "$addr" in 0x*) ;; *) continue ;; esac
  src="$BUILD/$file"
  [ -f "$src" ] || { echo "missing $src" >&2; exit 1; }
  name=${file#"$SKETCH.ino."}
  [ "$name" = "bin" ] && name=app.bin
  cp "$src" "$OUT/$name"
  size=$(stat -c %s "$src"); md5=$(md5sum "$src" | cut -d' ' -f1)
  parts="$parts${parts:+,
}    {\"file\": \"$name\", \"offset\": \"$addr\", \"size\": $size, \"md5\": \"$md5\"}"
done < "$ARGS"

cat > "$OUT/manifest.json" <<EOF
{
  "chip": "ESP32",
  "fqbn": "$FQBN",
  "core": "esp32:esp32 $CORE",
  "sketch": "$SKETCH",
  "built": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "flashMode": "keep", "flashFreq": "keep", "flashSize": "keep",
  "parts": [
$parts
  ]
}
EOF
echo "wrote $OUT:"; ls -l "$OUT"
