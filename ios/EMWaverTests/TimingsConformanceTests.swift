/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import Foundation
import XCTest
@testable import EMWaver

/// Pins the Swift `Timings` to the same vectors the Android `Timings.java` is
/// tested against, so the two copies cannot drift apart in silence.
///
/// The vectors live at `docs/timings-vectors.json` at the repo root — shared
/// with the Android suite on purpose, because a fixture each would defeat the
/// point. Java is the reference implementation for every expected value there:
/// when Swift and Java disagree, the fixture is right and Swift is wrong.
///
/// A missing or unreadable fixture is a **failure**, not a skip. Skipping would
/// mean deleting the file turns the conformance suite green, which is the exact
/// state this test exists to end.
///
/// Two sections of the fixture are deliberately *not* asserted here:
/// `knownDivergences`, which records disagreements nobody has resolved yet, and
/// nothing else — every vector in the four conformance arrays is asserted, including
/// `parse/out-of-int32-token-skipped`, which fails today because `Timings.parse`
/// still accepts tokens Java rejects. That failure is the point; it is fixed by
/// bounding Swift's parse to `Int32`, not by softening the assertion.
final class TimingsConformanceTests: XCTestCase {

    // MARK: - Fixture

    private struct Vectors: Decodable {
        var toBytes: [ToBytesVector]?
        var fromBytes: [FromBytesVector]?
        var parse: [ParseVector]?
        var format: [FormatVector]?
    }

    private struct ToBytesVector: Decodable {
        let name: String
        let pulsesUs: [Int]
        let periodUs: Int
        let maxBytes: Int
        let expectedHex: String
        let why: String?
    }

    private struct FromBytesVector: Decodable {
        let name: String
        let bufferHex: String
        let periodUs: Int
        let expectedPulsesUs: [Int]
        let why: String?
    }

    private struct ParseVector: Decodable {
        let name: String
        let text: String
        let expectedPulsesUs: [Int]
        let why: String?
    }

    private struct FormatVector: Decodable {
        let name: String
        let pulsesUs: [Int]
        let expectedText: String
        let why: String?
    }

    /// `docs/timings-vectors.json`, resolved from this source file rather than a
    /// bundle resource — it lives outside `ios/`, so it is not a target member.
    private static let fixtureURL: URL = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent()   // EMWaverTests
        .deletingLastPathComponent()   // ios
        .deletingLastPathComponent()   // repo root
        .appendingPathComponent("docs/timings-vectors.json")

    private enum FixtureError: Error { case missing }

    private func loadVectors(file: StaticString = #filePath, line: UInt = #line) throws -> Vectors {
        let url = Self.fixtureURL
        guard FileManager.default.fileExists(atPath: url.path) else {
            XCTFail(
                "Timings vector fixture missing at \(url.path). "
                    + "It is shared with the Android suite and Java is its reference; "
                    + "do not weaken this test to a skip.",
                file: file, line: line
            )
            throw FixtureError.missing
        }
        return try JSONDecoder().decode(Vectors.self, from: try Data(contentsOf: url))
    }

    /// Failure text that carries the fixture's own explanation of the edge it pins.
    private func detail(_ name: String, _ why: String?) -> String {
        why.map { "[\(name)] \($0)" } ?? "[\(name)]"
    }

    // MARK: - Conformance

    func testToBytesMatchesVectors() throws {
        let vectors = try XCTUnwrap(try loadVectors().toBytes, "fixture has no `toBytes` section")
        XCTAssertFalse(vectors.isEmpty, "`toBytes` section is empty")

        for vector in vectors {
            let expected = try XCTUnwrap(
                Self.bytes(fromHex: vector.expectedHex),
                "[\(vector.name)] expectedHex is not valid hex: \(vector.expectedHex.debugDescription)"
            )
            let actual = Timings.toBytes(
                vector.pulsesUs,
                periodUs: vector.periodUs,
                maxBytes: vector.maxBytes
            )
            XCTAssertEqual(
                actual, expected,
                "\(detail(vector.name, vector.why))\n"
                    + "  got      \(Self.hex(from: actual))\n"
                    + "  expected \(Self.hex(from: expected))  (Java is the reference)"
            )
        }
    }

    func testFromBytesMatchesVectors() throws {
        let vectors = try XCTUnwrap(try loadVectors().fromBytes, "fixture has no `fromBytes` section")
        XCTAssertFalse(vectors.isEmpty, "`fromBytes` section is empty")

        for vector in vectors {
            let buffer = try XCTUnwrap(
                Self.bytes(fromHex: vector.bufferHex),
                "[\(vector.name)] bufferHex is not valid hex: \(vector.bufferHex.debugDescription)"
            )
            let actual = Timings.fromBytes(buffer, periodUs: vector.periodUs)
            XCTAssertEqual(
                actual, vector.expectedPulsesUs,
                "\(detail(vector.name, vector.why))\n"
                    + "  got      \(actual)\n"
                    + "  expected \(vector.expectedPulsesUs)  (Java is the reference)"
            )
        }
    }

    func testParseMatchesVectors() throws {
        let vectors = try XCTUnwrap(try loadVectors().parse, "fixture has no `parse` section")
        XCTAssertFalse(vectors.isEmpty, "`parse` section is empty")

        for vector in vectors {
            let actual = Timings.parse(vector.text)
            XCTAssertEqual(
                actual, vector.expectedPulsesUs,
                "\(detail(vector.name, vector.why))\n"
                    + "  input    \(vector.text.debugDescription)\n"
                    + "  got      \(actual)\n"
                    + "  expected \(vector.expectedPulsesUs)  (Java is the reference)"
            )
        }
    }

    func testFormatMatchesVectors() throws {
        let vectors = try XCTUnwrap(try loadVectors().format, "fixture has no `format` section")
        XCTAssertFalse(vectors.isEmpty, "`format` section is empty")

        for vector in vectors {
            let actual = Timings.format(vector.pulsesUs)
            XCTAssertEqual(
                actual, vector.expectedText,
                "\(detail(vector.name, vector.why))\n"
                    + "  got      \(actual.debugDescription)\n"
                    + "  expected \(vector.expectedText.debugDescription)  (Java is the reference)"
            )
        }
    }

    // MARK: - Edge paths, without the fixture
    //
    // The two branches the brief called out — `maxBytes` truncation and the
    // empty-buffer guard — asserted directly as well as through the vectors.
    // The fixture is the authority on cross-platform agreement; this is the
    // floor that still holds if the fixture is unreadable, and it is what keeps
    // a green run from meaning "the file was missing". Every value below was
    // checked against the real `Timings.java` before it was written here.

    func testEmptyBufferYieldsNoPulses() {
        XCTAssertEqual(Timings.fromBytes([], periodUs: 10), [])
    }

    func testEmptyPulsesYieldNoBytes() {
        XCTAssertEqual(Timings.toBytes([], periodUs: 10, maxBytes: 8), [])
    }

    func testMaxBytesTruncatesRatherThanOverruns() {
        // 100000µs at 10µs/sample is 10000 samples; maxBytes 2 caps it at 16.
        XCTAssertEqual(Timings.toBytes([100_000], periodUs: 10, maxBytes: 2), [0xFF, 0xFF])
    }

    func testZeroMaxBytesYieldsNoBytes() {
        XCTAssertEqual(Timings.toBytes([9000], periodUs: 10, maxBytes: 0), [])
    }

    func testNonPositivePeriodClampsToOne() {
        // period 0 clamps to 1, so 3µs is three set bits in one byte.
        XCTAssertEqual(Timings.toBytes([3], periodUs: 0, maxBytes: 8), [0b0000_0111])
    }

    func testParseDropsZeros() {
        XCTAssertEqual(Timings.parse("9000 0 -4500"), [9000, -4500])
    }

    func testFormatOfEmptyIsEmptyString() {
        XCTAssertEqual(Timings.format([]), "")
    }

    // MARK: - Hex helpers

    private static func bytes(fromHex hex: String) -> [UInt8]? {
        let trimmed = hex.hasPrefix("0x") || hex.hasPrefix("0X")
            ? String(hex.dropFirst(2))
            : hex
        guard trimmed.count % 2 == 0 else { return nil }

        var out: [UInt8] = []
        out.reserveCapacity(trimmed.count / 2)
        var index = trimmed.startIndex
        while index < trimmed.endIndex {
            let next = trimmed.index(index, offsetBy: 2)
            guard let byte = UInt8(trimmed[index..<next], radix: 16) else { return nil }
            out.append(byte)
            index = next
        }
        return out
    }

    private static func hex(from bytes: [UInt8]) -> String {
        bytes.isEmpty ? "(empty)" : bytes.map { String(format: "%02x", $0) }.joined()
    }
}
