# SCHEDULE

Short-term execution tracker.

## Current

- [x] `Timings` conformance — Java and Swift pinned to the shared fixture
      `docs/timings-vectors.json`, with exact per-section vector counts
      (`toBytes` 8, `fromBytes` 6, `parse` 9, `format` 4).
- [x] iOS conformance runnable without a Mac — `ios/linux-tests/run-timings-tests.sh`
      builds `Timings.swift` against swift-corelibs and runs the suite on Linux.
- [ ] Screen parity — bring the five screens (Home, Remotes, Sampler, Sub-GHz,
      Packet) to identical behaviour across iOS and Android.
- [ ] Firmware opcode coverage for the five screens, within the 32 KB flash /
      6 KB RAM budget on the STM32F042.
- [x] emwaver.ai copy — the public pages have been rewritten from the retired
      browser + relay architecture to the STM32 board and the two apps. The
      hardware-catalog board data under `web/public/` is deliberately left as
      archive; it is unreferenced and is the only copy of some of it in the tree.
