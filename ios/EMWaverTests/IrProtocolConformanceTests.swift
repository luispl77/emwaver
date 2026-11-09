/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import Foundation
import XCTest
@testable import EMWaver

/// Pins the Swift `IrProtocol` to the same vectors the Android `IrProtocol.java`
/// is tested against, so the two copies cannot drift apart in silence.
///
/// The vectors live at `docs/ir-protocol-vectors.json` at the repo root — shared
/// with the Android suite on purpose, because a fixture each would defeat the
/// point. Java is the reference implementation for every expected value there:
/// when Swift and Java disagree, the fixture is right and Swift is wrong.
///
/// A missing or unreadable fixture is a **failure**, not a skip. Skipping would
/// mean deleting the file turns the conformance suite green, which is the exact
/// state this test exists to end.
///
/// The `reject` vectors matter as much as the renders: emitting a plausible wrong
/// waveform is worse than refusing, so "this must throw" is part of the contract.
final class IrProtocolConformanceTests: XCTestCase {

    // MARK: - Fixture

    private struct Vectors: Decodable {
        var render: [RenderVector]?
        var reject: [RejectVector]?
    }

    private struct RenderVector: Decodable {
        let `protocol`: String
        let code: String
        let carrierHz: Int
        let pulsesUs: [Int]
    }

    private struct RejectVector: Decodable {
        let `protocol`: String
        let code: String
        let reason: String
    }

    /// How many vectors each section must contain — pinned exactly, never as a
    /// lower bound, for the same reason the `Timings` counts are: a section
    /// quietly losing vectors is precisely the drift this suite exists to catch,
    /// and "not empty" cannot tell 45 from 3.
    ///
    /// Adding a vector means updating the count **in both suites** — here and in
    /// the Android `IrProtocolConformanceTest`.
    private enum ExpectedCount {
        static let render = 45
        static let reject = 7
    }

    /// `docs/ir-protocol-vectors.json`, resolved from this source file rather
    /// than a bundle resource — it lives outside `ios/`, so it is not a target
    /// member.
    private static let fixtureURL: URL = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent()   // EMWaverTests
        .deletingLastPathComponent()   // ios
        .deletingLastPathComponent()   // repo root
        .appendingPathComponent("docs/ir-protocol-vectors.json")

    private enum FixtureError: Error { case missing }

    private func loadVectors(file: StaticString = #filePath, line: UInt = #line) throws -> Vectors {
        let url = Self.fixtureURL
        guard FileManager.default.fileExists(atPath: url.path) else {
            XCTFail(
                "IR protocol vector fixture missing at \(url.path). "
                    + "It is shared with the Android suite and Java is its reference; "
                    + "do not weaken this test to a skip.",
                file: file, line: line
            )
            throw FixtureError.missing
        }
        return try JSONDecoder().decode(Vectors.self, from: try Data(contentsOf: url))
    }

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
                + "  If you added or removed one, update the count in BOTH suites. If you did "
                + "not, the shared fixture docs/ir-protocol-vectors.json has lost vectors and "
                + "this suite is no longer testing what it reports.",
            file: file, line: line
        )
    }

    // MARK: - Conformance

    func testRenderMatchesVectors() throws {
        let vectors = try XCTUnwrap(try loadVectors().render, "fixture has no `render` section")
        assertCount(vectors, ExpectedCount.render, "render")

        for vector in vectors {
            let name = "\(vector.protocol)/\(vector.code)"
            do {
                let rendered = try IrProtocol.render(vector.protocol, code: vector.code)

                XCTAssertEqual(
                    rendered.carrierHz, vector.carrierHz,
                    "[\(name)] carrier\n"
                        + "  got      \(rendered.carrierHz)\n"
                        + "  expected \(vector.carrierHz)  (Java is the reference)"
                )
                XCTAssertEqual(
                    rendered.pulsesUs, vector.pulsesUs,
                    "[\(name)] pulses differ\n"
                        + "  got      \(Self.summarize(rendered.pulsesUs))\n"
                        + "  expected \(Self.summarize(vector.pulsesUs))\n"
                        + "  \(Self.firstDifference(rendered.pulsesUs, vector.pulsesUs))"
                )
            } catch {
                XCTFail("[\(name)] threw, but the fixture expects a waveform: \(error)")
            }
        }
    }

    func testRejectVectorsThrow() throws {
        let vectors = try XCTUnwrap(try loadVectors().reject, "fixture has no `reject` section")
        assertCount(vectors, ExpectedCount.reject, "reject")

        for vector in vectors {
            let name = "\(vector.protocol)/\(vector.code)"
            XCTAssertThrowsError(
                try IrProtocol.render(vector.protocol, code: vector.code),
                "[\(name)] rendered a waveform, but the fixture requires a refusal — "
                    + "expected because: \(vector.reason). Emitting a plausible wrong waveform "
                    + "is worse than refusing."
            )
        }
    }

    /// `isSupported` must agree with `render` on every vector, in both
    /// directions. The shipped bundle has unrenderable keys stripped out
    /// already, so nothing in the UI depends on this today — it is here because
    /// the two entry points share a contract, and a divergence between them
    /// would be invisible until something outside the bundle used it.
    func testIsSupportedAgreesWithRender() throws {
        let vectors = try loadVectors()
        for vector in vectors.render ?? [] {
            XCTAssertTrue(
                IrProtocol.isSupported(vector.protocol, code: vector.code),
                "[\(vector.protocol)/\(vector.code)] renders but isSupported says no"
            )
        }
        for vector in vectors.reject ?? [] {
            XCTAssertFalse(
                IrProtocol.isSupported(vector.protocol, code: vector.code),
                "[\(vector.protocol)/\(vector.code)] refuses but isSupported says yes"
            )
        }
    }

    // MARK: - Edge paths, without the fixture
    //
    // The floor that still holds if the fixture is unreadable, so a green run
    // cannot mean "the file was missing". Every value checked against the Java.

    func testEmptyCodeIsRejected() {
        XCTAssertThrowsError(try IrProtocol.render("NEC", code: ""))
        XCTAssertThrowsError(try IrProtocol.render("NEC", code: nil))
    }

    func testNonHexCodeIsRejected() {
        XCTAssertThrowsError(try IrProtocol.render("NEC", code: "9B28B64G"))
        XCTAssertThrowsError(try IrProtocol.render("NEC", code: "0x9B28B649"))
    }

    func testLowercaseCodeIsAccepted() throws {
        // The Java uppercases before matching, so lowercase hex is valid input.
        let lower = try IrProtocol.render("NEC", code: "9b28b649")
        let upper = try IrProtocol.render("NEC", code: "9B28B649")
        XCTAssertEqual(lower.pulsesUs, upper.pulsesUs)
    }

    func testWrongWidthIsRejected() {
        // NEC is 32 bits; 16 must not be padded into something plausible.
        XCTAssertThrowsError(try IrProtocol.render("NEC", code: "A25D"))
    }

    func testUnknownProtocolIsRejected() {
        XCTAssertThrowsError(try IrProtocol.render("RCC2026", code: "CE018FC23DC"))
    }

    func testPulsesAlternateInSign() throws {
        // The builder merges same-sign runs, which is what makes RC6 round-trip
        // through Timings at all. Assert the invariant directly.
        for (proto, code) in [("RC6", "0001"), ("NEC", "9B28B649"), ("Samsung36", "0E0E0E0")] {
            let pulses = try IrProtocol.render(proto, code: code).pulsesUs
            XCTAssertFalse(pulses.contains(0), "[\(proto)] emitted a zero-length pulse")
            for i in 1..<pulses.count {
                XCTAssertNotEqual(
                    pulses[i] > 0, pulses[i - 1] > 0,
                    "[\(proto)] two adjacent pulses share a sign at index \(i)"
                )
            }
        }
    }

    // MARK: - Diagnostics

    private static func summarize(_ pulses: [Int]) -> String {
        let head = pulses.prefix(8).map(String.init).joined(separator: ", ")
        return pulses.count > 8 ? "[\(head), … ] (\(pulses.count))" : "[\(head)] (\(pulses.count))"
    }

    private static func firstDifference(_ got: [Int], _ expected: [Int]) -> String {
        if got.count != expected.count {
            return "lengths differ: \(got.count) vs \(expected.count)"
        }
        for (i, pair) in zip(got, expected).enumerated() where pair.0 != pair.1 {
            return "first difference at index \(i): \(pair.0) vs \(pair.1)"
        }
        return "same values"
    }
}
