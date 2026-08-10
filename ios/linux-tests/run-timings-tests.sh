#!/usr/bin/env bash
#
# EMWaver
# Copyright (c) 2026 Luís Marnoto
# All rights reserved.
#
# Run ios/EMWaverTests/TimingsConformanceTests.swift on Linux, with no Mac and
# no Xcode.
#
#     ios/linux-tests/run-timings-tests.sh
#
# This exists so `docs/timings-vectors.json` is a claim the repo can re-derive.
# The fixture is shared with the Android suite and records the iOS half as
# green; without a runner in the tree, that half was reproducible only from a
# throwaway script in a session scratchpad, and a fixture asserting a result
# nothing can reproduce is a fixture that rots.
#
# It works because Timings.swift imports only Foundation — no UIKit, no
# CoreMIDI — so it builds against swift-corelibs on Linux unmodified. Nothing
# else in ios/ does, and this runner is deliberately not a general iOS test
# harness: it is the conformance suite and nothing more.
#
# Three stages, plus a guard:
#   0. check the hand-written XCTMain list in main.swift still covers every test
#   1. build Timings.swift as a module named EMWaver, with -enable-testing
#   2. compile the test file IN PLACE against that module
#   3. run it
#
# Stage 2 compiles the test where it sits, and must keep doing so. The test
# locates the fixture by walking up from #filePath (EMWaverTests → ios → repo
# root → docs/timings-vectors.json); compile a copy from a build directory and
# that walk lands somewhere else, so the run fails for a reason that has
# nothing to do with the code under test.
#
# If the suite comes out red, fix Timings.swift. Java is the reference for
# every expected value in the fixture — do not edit the vectors or soften the
# assertions to get a green run.

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
OUT="$HERE/build"

# Every Foundation-only source that the conformance suites cover. Adding one
# here and to main.swift is all it takes; anything importing UIKit or CoreMIDI
# cannot join, which is why this is a list rather than a glob over Managers/.
SOURCES=(
    "$REPO/ios/EMWaver/Managers/Timings.swift"
    "$REPO/ios/EMWaver/Managers/IrProtocol.swift"
    "$REPO/ios/EMWaver/Managers/IrKeyColor.swift"
)
TESTS=(
    "$REPO/ios/EMWaverTests/TimingsConformanceTests.swift"
    "$REPO/ios/EMWaverTests/IrProtocolConformanceTests.swift"
    "$REPO/ios/EMWaverTests/IrKeyColorTests.swift"
)
FIXTURES=(
    "$REPO/docs/timings-vectors.json"
    "$REPO/docs/ir-protocol-vectors.json"
)
MAIN="$HERE/main.swift"

fail() { printf 'FAILED: %s\n' "$*" >&2; exit 1; }

# --- inputs -----------------------------------------------------------------

command -v swiftc >/dev/null 2>&1 \
    || fail "swiftc is not on PATH. Install a Swift toolchain (6.x) with swift-corelibs-xctest."

[ -f "$MAIN" ] || fail "missing $MAIN"
for f in "${SOURCES[@]}" "${TESTS[@]}"; do
    [ -f "$f" ] || fail "missing $f"
done
for f in "${FIXTURES[@]}"; do
    [ -f "$f" ] || fail "missing $f — a shared conformance fixture. A missing fixture is a failure, not a skip."
done

# --- toolchain --------------------------------------------------------------
#
# Asked of the compiler rather than hardcoded, so this is not pinned to one
# box's install prefix or to x86_64.

TARGET_INFO="$(swiftc -print-target-info 2>/dev/null)" \
    || fail "swiftc -print-target-info failed; the toolchain looks broken"

json_field() {
    printf '%s\n' "$TARGET_INFO" \
        | sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p" | head -1
}

RESOURCE_DIR="$(json_field runtimeResourcePath)"
TRIPLE="$(json_field triple)"
ARCH="${TRIPLE%%-*}"
SWIFTLIB="$RESOURCE_DIR/linux"

[ -n "$RESOURCE_DIR" ] || fail "could not read runtimeResourcePath from swiftc -print-target-info"
[ -d "$SWIFTLIB" ]     || fail "no Swift Linux runtime at $SWIFTLIB"
[ -f "$SWIFTLIB/libXCTest.so" ] \
    || fail "no libXCTest.so in $SWIFTLIB — this toolchain was built without swift-corelibs-xctest."

echo "swift:  $(swiftc --version 2>/dev/null | head -1)"
echo "target: $TRIPLE"
echo "repo:   $REPO"
echo

rm -rf "$OUT" && mkdir -p "$OUT" || fail "could not create $OUT"

# --- 0/3: the XCTMain list ---------------------------------------------------
#
# corelibs XCTest on Linux has no ObjC runtime discovery, so main.swift lists
# the cases by hand. A test added to the suite and not to that list does not
# fail — it silently never runs. That is a suite rotting while it reports
# green, so the mismatch is a build error here rather than a comment nobody
# reads.

echo "=== 0/3 checking main.swift lists every test ==="

declared="$(cat "${TESTS[@]}" | grep -oE '\bfunc (test[A-Za-z0-9_]*)' | sed 's/^func //' | sort -u)"
listed="$(grep -oE '[A-Za-z0-9_]+Tests\.(test[A-Za-z0-9_]*)' "$MAIN" \
    | sed 's/^[A-Za-z0-9_]*Tests\.//' | sort -u)"

[ -n "$declared" ] || fail "found no 'func test…' in the suites — have they moved?"

missing="$(comm -23 <(printf '%s\n' "$declared") <(printf '%s\n' "$listed"))"
extra="$(comm -13 <(printf '%s\n' "$declared") <(printf '%s\n' "$listed"))"

if [ -n "$missing" ] || [ -n "$extra" ]; then
    echo >&2
    [ -n "$missing" ] && {
        echo "  in the suite but NOT in main.swift (these would silently not run):" >&2
        printf '    %s\n' $missing >&2
    }
    [ -n "$extra" ] && {
        echo "  in main.swift but no longer in the suite (renamed or deleted?):" >&2
        printf '    %s\n' $extra >&2
    }
    echo >&2
    fail "main.swift is out of sync with the suites. Update the \`cases\` lists in $MAIN."
fi

expected_count="$(printf '%s\n' "$declared" | wc -l | tr -d ' ')"
echo "    $expected_count tests, all listed"

# --- 1/3: the module under test ---------------------------------------------
#
# Built as a module actually named EMWaver so the test's `@testable import
# EMWaver` resolves without touching the test file; -enable-testing is what
# makes @testable legal.

echo "=== 1/3 building the EMWaver module (${#SOURCES[@]} sources) ==="
swiftc -emit-module -emit-library -enable-testing \
    -module-name EMWaver \
    -emit-module-path "$OUT/EMWaver.swiftmodule" \
    -o "$OUT/libEMWaver.so" \
    "${SOURCES[@]}" 2>&1 | tail -20
[ -f "$OUT/libEMWaver.so" ] || fail "no libEMWaver.so — the module sources did not build"

# --- 2/3: the test binary ----------------------------------------------------
#
# The tests are passed at their real paths on purpose. See the #filePath note above.

echo "=== 2/3 compiling the tests in place ==="
swiftc -o "$OUT/timings-tests" \
    -I "$OUT" -L "$OUT" -lEMWaver \
    -I "$SWIFTLIB" -I "$SWIFTLIB/$ARCH" -L "$SWIFTLIB" -lXCTest \
    -Xlinker -rpath -Xlinker "$OUT" \
    -Xlinker -rpath -Xlinker "$SWIFTLIB" \
    "${TESTS[@]}" \
    "$MAIN" 2>&1 | tail -30
[ -x "$OUT/timings-tests" ] || fail "test binary not built"

# --- 3/3: run ----------------------------------------------------------------

echo "=== 3/3 running ==="
LD_LIBRARY_PATH="$OUT:$SWIFTLIB" "$OUT/timings-tests"
status=$?

echo
if [ "$status" -eq 0 ]; then
    echo "PASS — $expected_count tests, 0 failures."
else
    echo "FAIL — exit $status. Java is the reference: fix Timings.swift, not the vectors." >&2
fi
exit "$status"
