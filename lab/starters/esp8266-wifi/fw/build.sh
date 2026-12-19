#!/usr/bin/env bash
# Build the sketch and copy exactly what the page flashes into ../web/fw/, with manifest.json.
# Usage: fw/build.sh [sketch]   (default: wifi_scan; the sketch is fw/<sketch>/<sketch>.ino)
#        FQBN=esp8266:esp8266:d1_mini fw/build.sh     (Wemos D1 mini; default is NodeMCU v2/v3)
set -euo pipefail
cd "$(dirname "$0")"
SKETCH=${1:-wifi_scan}
FQBN=${FQBN:-esp8266:esp8266:nodemcuv2}
CLI=${ARDUINO_CLI:-arduino-cli}
OUT=../web/fw
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
# kept between builds (the app's workspace/, never in a template): a rebuild compiles only what changed
BUILD=../workspace/build/$SKETCH-${FQBN//:/_}
mkdir -p "$BUILD"

"$CLI" compile -b "$FQBN" --build-path "$BUILD" --output-dir "$TMP/out" "$SKETCH/"
rm -rf "$SKETCH/build"   # never keep an export inside the sketch

CORE=$("$CLI" core list | awk '$1=="esp8266:esp8266"{print $2}')
# What the Arduino IDE uploads, from the core's own upload recipe (platform.txt tools.esptool.upload.pattern):
# for esp8266:esp8266 3.1.x it is ONE image, "write_flash 0x0 <build>/<sketch>.ino.bin" (eboot in its first 4 KB,
# the app image at 0x1000 inside it, a CRC over the whole file at 0x1010).
PROPS=$("$CLI" compile --show-properties -b "$FQBN" --build-path "$BUILD" "$SKETCH/")
prop() { printf '%s\n' "$PROPS" | sed -n "s/^$1=//p" | head -1; }
PATTERN=$(prop tools.esptool.upload.pattern)
FMODE=$(prop build.flash_mode); FFREQ=$(prop build.flash_freq); FSIZE=$(prop build.flash_size)
PAIRS=$(printf '%s\n' "$PATTERN" | grep -o 'write_flash.*' | grep -oE '0x[0-9a-fA-F]+ +"[^"]+"' || true)
[ -n "$PAIRS" ] || { echo "no 'write_flash <offset> <file>' in the core's upload recipe (core changed?): $PATTERN" >&2; exit 1; }

mkdir -p "$OUT"
rm -f "$OUT"/*.bin "$OUT/manifest.json"
parts=""
while read -r addr file; do
  file=${file//\"/}
  src="$BUILD/$(basename "$file")"
  [ -f "$src" ] || { echo "missing $src" >&2; exit 1; }
  name=${file##*/}; name=${name#"$SKETCH.ino."}
  [ "$name" = "bin" ] && name=app.bin
  cp "$src" "$OUT/$name"
  size=$(stat -c %s "$src"); md5=$(md5sum "$src" | cut -d' ' -f1)
  parts="$parts${parts:+,
}    {\"file\": \"$name\", \"offset\": \"$addr\", \"size\": $size, \"md5\": \"$md5\"}"
done <<< "$PAIRS"

cat > "$OUT/manifest.json" <<EOF
{
  "chip": "ESP8266",
  "fqbn": "$FQBN",
  "core": "esp8266:esp8266 $CORE",
  "sketch": "$SKETCH",
  "built": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "image": {"flashMode": "$FMODE", "flashFreq": "${FFREQ}m", "flashSize": "${FSIZE}B"},
  "flashMode": "keep", "flashFreq": "keep", "flashSize": "keep",
  "parts": [
$parts
  ]
}
EOF
echo "wrote $OUT:"; ls -l "$OUT"
