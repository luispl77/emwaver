#!/usr/bin/env bash
# Build the sketch and copy the application HEX (never the with_bootloader one) into ../web/fw/.
# Usage: fw/build.sh [sketch] [fqbn]   (defaults: blink, arduino:avr:uno)
#   Nano with the old bootloader: fw/build.sh blink arduino:avr:nano:cpu=atmega328old
set -euo pipefail
cd "$(dirname "$0")"
SKETCH=${1:-blink}
FQBN=${2:-arduino:avr:uno}
CLI=${ARDUINO_CLI:-arduino-cli}
OUT=../web/fw
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
# kept between builds (the app's workspace/, never in a template): a rebuild compiles only what changed
BUILD=../workspace/build/$SKETCH-${FQBN//:/_}
mkdir -p "$BUILD"

"$CLI" compile -b "$FQBN" --build-path "$BUILD" --output-dir "$TMP/out" "$SKETCH/"
mkdir -p "$OUT"
cp "$TMP/out/$SKETCH.ino.hex" "$OUT/$SKETCH.ino.hex"
echo "wrote $OUT/$SKETCH.ino.hex ($(stat -c %s "$OUT/$SKETCH.ino.hex") bytes of HEX text)"
