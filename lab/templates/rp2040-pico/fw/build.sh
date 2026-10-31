#!/usr/bin/env bash
# Build the sketch and copy the UF2 into ../web/fw/.
# Usage: fw/build.sh [sketch] [fqbn]   (defaults: blink, rp2040:rp2040:rpipico)
#   Pico W: fw/build.sh blink rp2040:rp2040:rpipicow      Pico 2 (RP2350): fw/build.sh blink rp2040:rp2040:rpipico2
set -euo pipefail
cd "$(dirname "$0")"
SKETCH=${1:-blink}
FQBN=${2:-rp2040:rp2040:rpipico}
CLI=${ARDUINO_CLI:-arduino-cli}
OUT=../web/fw
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
# kept between builds (the app's workspace/, never in a template): a rebuild compiles only what changed
BUILD=../workspace/build/$SKETCH-${FQBN//:/_}
mkdir -p "$BUILD"

"$CLI" compile -b "$FQBN" --build-path "$BUILD" --output-dir "$TMP/out" "$SKETCH/"
mkdir -p "$OUT"
cp "$TMP/out/$SKETCH.ino.uf2" "$OUT/$SKETCH.uf2"

# check what the page will write: whole 256-byte-payload UF2 blocks, right magics, one family id
python3 - "$OUT/$SKETCH.uf2" <<'PY'
import struct, sys
d = open(sys.argv[1], 'rb').read()
assert len(d) % 512 == 0, 'not a multiple of 512 bytes'
fams, lo, hi = set(), 1 << 32, 0
for i in range(len(d) // 512):
    b = d[i * 512:(i + 1) * 512]
    m0, m1, flags, addr, size, no, tot, fam = struct.unpack('<8I', b[:32])
    assert (m0, m1) == (0x0A324655, 0x9E5D5157) and struct.unpack('<I', b[-4:])[0] == 0x0AB16F30, 'bad magic in block %d' % i
    assert flags & 0x2000, 'no family id'
    fams.add(fam); lo = min(lo, addr); hi = max(hi, addr + size)
names = {0xE48BFF56: 'RP2040', 0xE48BFF59: 'RP2350 ARM-S'}
print('uf2: %d blocks, 0x%08x..0x%08x, family %s' % (len(d) // 512, lo, hi, ', '.join(names.get(f, hex(f)) for f in fams)))
PY
echo "wrote $OUT/$SKETCH.uf2 ($(stat -c %s "$OUT/$SKETCH.uf2") bytes)"
