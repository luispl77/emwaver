# Linux conformance runner

Runs `ios/EMWaverTests/TimingsConformanceTests.swift` without a Mac:

```bash
ios/linux-tests/run-timings-tests.sh
```

Expected output ends with `Executed 11 tests, with 0 failures`.

It exists so `docs/timings-vectors.json` records nothing the repo cannot
re-derive. The fixture is shared with the Android suite and Java is its
reference — when Swift and Java disagree, **fix `Timings.swift`**, never the
vectors.

This is the conformance suite only, not a general iOS test harness. It works
because `Timings.swift` imports nothing but Foundation, so it builds against
swift-corelibs on Linux unmodified; the rest of `ios/` needs Xcode.

## Two things to know before editing

- **`main.swift` lists the test cases by hand**, because corelibs XCTest on
  Linux has no ObjC runtime discovery. A test missing from that list does not
  fail — it silently never runs. The runner diffs the list against the suite
  before compiling and refuses to build on a mismatch.
- **The test compiles in place.** It finds the fixture by walking up from
  `#filePath`, so building a copy from somewhere else looks for
  `docs/timings-vectors.json` in the wrong tree.

`main.swift` sits here rather than in `ios/EMWaverTests/` on purpose: that
folder is a `PBXFileSystemSynchronizedRootGroup`, so Xcode would sweep a
`main.swift` into the test bundle and break the Mac build.
