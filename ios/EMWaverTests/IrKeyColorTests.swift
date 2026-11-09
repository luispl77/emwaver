/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import Foundation
import XCTest
@testable import EMWaver

/// Holds the key-colour rule to `docs/ir-key-colors.md`.
///
/// There is no generated fixture for this one — the spec is a table in prose, so
/// these cases are the table transcribed. Android implements the same table, and
/// the two are expected to agree name-for-name.
///
/// The order-dependent rows are the point: several names match more than one row
/// and the spec says the first wins.
final class IrKeyColorTests: XCTestCase {

    private func assertToken(_ name: String, _ expected: IrKeyColor.Token,
                             file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertEqual(
            IrKeyColor.token(for: name), expected,
            "\(name.debugDescription) should be \(expected.rawValue)",
            file: file, line: line
        )
    }

    func testPower() {
        for n in ["POWER", "PWR", "ON", "OFF", "ON/OFF", "POWER ON", "POWER OFF", "STANDBY"] {
            assertToken(n, .power)
        }
    }

    /// `POWER OFF` must not be claimed by anything matching `OFF`, and `ON` must
    /// not be swallowed by a prefix rule. This is the ordering the spec calls out.
    func testPowerWinsOverLaterRows() {
        assertToken("POWER OFF", .power)
        assertToken("POWER ON", .power)
        assertToken("ON/OFF", .power)
    }

    func testTeletextColours() {
        assertToken("RED", .teletextRed)
        assertToken("GREEN", .teletextGreen)
        assertToken("YELLOW", .teletextYellow)
        assertToken("BLUE", .teletextBlue)
    }

    func testMuteAndRecord() {
        assertToken("MUTE", .mute)
        assertToken("REC", .record)
        assertToken("RECORD", .record)
    }

    func testVolumeIsAPrefix() {
        for n in ["VOL", "VOL+", "VOL-", "VOLUME", "VOLUME UP", "VOL UP"] {
            assertToken(n, .volume)
        }
    }

    /// The trap the spec names explicitly: a bare `CH` prefix would swallow
    /// `CHAPTER`, which is not a channel key.
    func testChannelDoesNotSwallowChapter() {
        for n in ["CH", "CH+", "CH-", "CH UP", "CH DOWN", "CHANNEL", "CHANNEL UP", "PR+", "PR-"] {
            assertToken(n, .channel)
        }
        assertToken("CHAPTER", .neutral)
        assertToken("CHAT", .neutral)
    }

    func testConfirmNavigationTransport() {
        for n in ["OK", "ENTER", "SELECT"] { assertToken(n, .confirm) }
        for n in ["UP", "DOWN", "LEFT", "RIGHT"] { assertToken(n, .navigation) }
        for n in ["PLAY", "PAUSE", "STOP", "PLAY/PAUSE", "FF", "REW", "NEXT", "PREV"] {
            assertToken(n, .transport)
        }
    }

    func testDigits() {
        for n in ["0", "1", "7", "10", "12"] { assertToken(n, .digit) }
        // Not entirely digits.
        assertToken("1A", .neutral)
    }

    /// Names the spec's channel row does not reach, asserted as `neutral`
    /// because that is what the spec says today — not because it is right.
    ///
    /// Measured against the shipped `index.json` (56,606 distinct names):
    /// 28 names of the form `CH3`/`CH 3`, and 335 further `CH*` names outside
    /// the explicit list — including **`CH +` and `CH -`, spelled with a
    /// space**, which are obviously channel keys that `CH+`/`CH-` miss.
    ///
    /// Left uncoloured deliberately: the table is shared with Android, and
    /// widening it here alone would be exactly the divergence the single spec
    /// exists to prevent. If `docs/ir-key-colors.md` gains these rows, this test
    /// is the one that should fail first.
    func testKnownGapsInTheChannelRow() {
        assertToken("CH 1", .neutral)
        assertToken("CH3", .neutral)
        assertToken("CH +", .neutral)
        assertToken("CH -", .neutral)
    }

    /// 7,039 of 56,606 distinct names in the shipped database are Cyrillic. An
    /// English-only table looks finished on every remote we would think to test
    /// and leaves a large share of real ones grey, so these are not optional.
    func testCyrillic() {
        assertToken("ВКЛ", .power)
        assertToken("ВЫКЛ", .power)
        assertToken("ВКЛ ВЫКЛ", .power)
        assertToken("КРАСНЫЙ", .teletextRed)
        assertToken("ЗЕЛЁНЫЙ", .teletextGreen)
        assertToken("ЗЕЛЕНЫЙ", .teletextGreen)   // both ё and е spellings
        assertToken("ЖЁЛТЫЙ", .teletextYellow)
        assertToken("ЖЕЛТЫЙ", .teletextYellow)
        assertToken("СИНИЙ", .teletextBlue)
        assertToken("БЕЗ ЗВУКА", .mute)
        assertToken("ЗАПИСЬ", .record)
        assertToken("ГРОМКОСТЬ+", .volume)
        assertToken("КАНАЛ+", .channel)
        assertToken("ВВОД", .confirm)
        assertToken("ВВЕРХ", .navigation)
        assertToken("ВНИЗ", .navigation)
    }

    /// Lowercase input must reach the same row — the database is not consistent
    /// about case, and uppercasing is the first step of the rule.
    func testNormalisation() {
        assertToken("power", .power)
        assertToken("  Vol +  ", .volume)     // trimmed, but inner space kept
        assertToken("play/pause", .transport)
        assertToken("вкл", .power)            // Cyrillic uppercases too
        assertToken("Ok", .confirm)
    }

    func testInnerWhitespaceIsCollapsed() {
        assertToken("POWER    OFF", .power)
        assertToken("CH\tUP", .channel)
    }

    func testUnknownIsNeutral() {
        for n in ["", "AUX", "HDMI 3", "SOURCE", "菜单"] {
            assertToken(n, .neutral)
        }
    }
}
