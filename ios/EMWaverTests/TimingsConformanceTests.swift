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

    /// How many vectors each conformance section must contain — pinned exactly,
    /// never as a lower bound.
    ///
    /// The original guard was `XCTAssertFalse(vectors.isEmpty)`, which let 13 of
    /// the 27 vectors be deleted from the fixture while the suite still reported
    /// `Executed 11 tests, with 0 failures`. A section quietly losing vectors is
    /// precisely the drift this suite exists to catch, so "not empty" was never
    /// enough: the fixture is shared with Android, and a suite that cannot tell
    /// 27 vectors from 14 cannot back the claim that both platforms ran the same
    /// ones.
    ///
    /// Adding or removing a vector therefore means updating the count **in both
    /// suites** — here and in the Android `TimingsConformanceTest.java`. That
    /// friction is the point; it is what keeps the two provably over one fixture.
    private enum ExpectedCount {
        static let toBytes = 8
        static let fromBytes = 6
        static let parse = 9
        static let format = 4
    }

    /// Asserts a section's vector count, with the both-suites reminder attached
    /// to the failure rather than left in a comment somebody has to go and find.
    private func assertCount<Vector>(
        _ vectors: [Vector],
        _ expected: Int,
        _ section: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        XCTAssertEqual(
            vectors.count, expected,
            "`\(section)` has \(vectors.count) vectors, expected \(expected).\n"
                + "  If you added or removed one, update the count in BOTH suites — "
                + "ios/EMWaverTests/TimingsConformanceTests.swift and the Android "
                + "TimingsConformanceTest.java. If you did not, the shared fixture "
                + "docs/timings-vectors.json has lost vectors and this suite is no "
                + "longer testing what it reports.",
            file: file, line: line
        )
    }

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
        assertCount(vectors, ExpectedCount.toBytes, "toBytes")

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
        assertCount(vectors, ExpectedCount.fromBytes, "fromBytes")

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
        assertCount(vectors, ExpectedCount.parse, "parse")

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
        assertCount(vectors, ExpectedCount.format, "format")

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
