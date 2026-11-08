/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import XCTest
@testable import EMWaver

final class MidiStreamParserTests: XCTestCase {

    func testSysexSplitAcrossPackets() {
        var p = MidiStreamParser()
        let r1 = p.feed([0xF0, 0x7D, 0x45])
        XCTAssertEqual(r1, [])
        let r2 = p.feed([0x4D, 0x57])
        XCTAssertEqual(r2, [])
        let r3 = p.feed([0x01, 0xF7])
        XCTAssertEqual(r3, [[0xF0, 0x7D, 0x45, 0x4D, 0x57, 0x01, 0xF7]])
    }

    func testSeveralMessagesInOnePacket() {
        var p = MidiStreamParser()
        let r4 = p.feed([0x90, 60, 100, 0x80, 60, 0, 0xC0, 5])
        XCTAssertEqual(r4, [[0x90, 60, 100], [0x80, 60, 0], [0xC0, 5]])
    }

    func testRunningStatus() {
        var p = MidiStreamParser()
        let r5 = p.feed([0x90, 60, 100, 62, 100])
        XCTAssertEqual(r5, [[0x90, 60, 100], [0x90, 62, 100]])
    }

    func testRealTimeInsideSysexDoesNotBreakIt() {
        var p = MidiStreamParser()
        let r6 = p.feed([0xF0, 0x01, 0xF8, 0x02, 0xF7])
        XCTAssertEqual(r6, [[0xF8], [0xF0, 0x01, 0x02, 0xF7]])
    }

    func testUnterminatedSysexIsDroppedByNextStatus() {
        var p = MidiStreamParser()
        let r7 = p.feed([0xF0, 0x01, 0x02, 0x90, 60, 1])
        XCTAssertEqual(r7, [[0x90, 60, 1]])
    }

    func testStrayDataAndEndBytesAreIgnored() {
        var p = MidiStreamParser()
        let r8 = p.feed([0x10, 0x20, 0xF7])
        XCTAssertEqual(r8, [])
    }
}
