/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

// Test entry point for the Linux runner, and *only* for the Linux runner.
//
// swift-corelibs-xctest has no ObjC runtime to discover tests with, so on Linux
// the cases have to be listed by hand. On a Mac the same test file is
// discovered automatically by the EMWaverTests target and this file is never
// involved — it lives in `ios/linux-tests/`, outside every
// PBXFileSystemSynchronizedRootGroup, so Xcode does not sweep it into the test
// bundle. Moving it under `ios/EMWaverTests/` would break the Mac build.
//
// The file must be named exactly `main.swift`: Swift only permits top-level
// code in a file with that name, and anything else fails to compile with
// "expressions are not allowed at the top level".
//
// ⚠️  ADDING A TEST? ADD IT TO THIS LIST TOO.
// A `func test…` in TimingsConformanceTests.swift that is missing here does not
// fail — it silently does not run, and the suite quietly rots while staying
// green. `run-timings-tests.sh` diffs the two before it compiles anything and
// refuses to build on a mismatch, so a forgotten entry is a hard error rather
// than a slow leak. Keep the guard; do not skip it.

import XCTest

let cases: [(String, (TimingsConformanceTests) -> () throws -> Void)] = [
    ("testToBytesMatchesVectors", TimingsConformanceTests.testToBytesMatchesVectors),
    ("testFromBytesMatchesVectors", TimingsConformanceTests.testFromBytesMatchesVectors),
    ("testParseMatchesVectors", TimingsConformanceTests.testParseMatchesVectors),
    ("testFormatMatchesVectors", TimingsConformanceTests.testFormatMatchesVectors),
    ("testEmptyBufferYieldsNoPulses", TimingsConformanceTests.testEmptyBufferYieldsNoPulses),
    ("testEmptyPulsesYieldNoBytes", TimingsConformanceTests.testEmptyPulsesYieldNoBytes),
    ("testMaxBytesTruncatesRatherThanOverruns", TimingsConformanceTests.testMaxBytesTruncatesRatherThanOverruns),
    ("testZeroMaxBytesYieldsNoBytes", TimingsConformanceTests.testZeroMaxBytesYieldsNoBytes),
    ("testNonPositivePeriodClampsToOne", TimingsConformanceTests.testNonPositivePeriodClampsToOne),
    ("testParseDropsZeros", TimingsConformanceTests.testParseDropsZeros),
    ("testFormatOfEmptyIsEmptyString", TimingsConformanceTests.testFormatOfEmptyIsEmptyString),
]

let irCases: [(String, (IrProtocolConformanceTests) -> () throws -> Void)] = [
    ("testRenderMatchesVectors", IrProtocolConformanceTests.testRenderMatchesVectors),
    ("testRejectVectorsThrow", IrProtocolConformanceTests.testRejectVectorsThrow),
    ("testIsSupportedAgreesWithRender", IrProtocolConformanceTests.testIsSupportedAgreesWithRender),
    ("testEmptyCodeIsRejected", IrProtocolConformanceTests.testEmptyCodeIsRejected),
    ("testNonHexCodeIsRejected", IrProtocolConformanceTests.testNonHexCodeIsRejected),
    ("testLowercaseCodeIsAccepted", IrProtocolConformanceTests.testLowercaseCodeIsAccepted),
    ("testWrongWidthIsRejected", IrProtocolConformanceTests.testWrongWidthIsRejected),
    ("testUnknownProtocolIsRejected", IrProtocolConformanceTests.testUnknownProtocolIsRejected),
    ("testPulsesAlternateInSign", IrProtocolConformanceTests.testPulsesAlternateInSign),
]

let colorCases: [(String, (IrKeyColorTests) -> () throws -> Void)] = [
    ("testPower", IrKeyColorTests.testPower),
    ("testPowerWinsOverLaterRows", IrKeyColorTests.testPowerWinsOverLaterRows),
    ("testTeletextColours", IrKeyColorTests.testTeletextColours),
    ("testMuteAndRecord", IrKeyColorTests.testMuteAndRecord),
    ("testVolumeIsAPrefix", IrKeyColorTests.testVolumeIsAPrefix),
    ("testChannelDoesNotSwallowChapter", IrKeyColorTests.testChannelDoesNotSwallowChapter),
    ("testConfirmNavigationTransport", IrKeyColorTests.testConfirmNavigationTransport),
    ("testDigits", IrKeyColorTests.testDigits),
    ("testKnownGapsInTheChannelRow", IrKeyColorTests.testKnownGapsInTheChannelRow),
    ("testCyrillic", IrKeyColorTests.testCyrillic),
    ("testNormalisation", IrKeyColorTests.testNormalisation),
    ("testInnerWhitespaceIsCollapsed", IrKeyColorTests.testInnerWhitespaceIsCollapsed),
    ("testUnknownIsNeutral", IrKeyColorTests.testUnknownIsNeutral),
]

XCTMain([testCase(cases), testCase(irCases), testCase(colorCases)])
