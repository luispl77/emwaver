/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import Foundation

/// Renders a key's native protocol frame into signed-microsecond pulses.
///
/// This replaces the round trip to IrpTransmogrifier. A key is {protocol, code} —
/// the real captured frame — and rendering is always the same three steps: emit
/// the leader, shift the frame's bits out MSB-first with the protocol's own bit
/// timings, emit the trailer. The frame is never decomposed into address and
/// command, because the stored bits are already the air order; taking them apart
/// would rebuild the protocol/device/subdevice/function wrapper this product
/// deliberately removed.
///
/// Output is positive = mark, negative = space — the same representation
/// ``Timings`` consumes and that IrpTransmogrifier used to emit, so the transmit
/// path below this is unchanged.
///
/// Every timing here is quoted from IrpTransmogrifier's IrpProtocols.xml 1.2.14.
/// The sourcing, the identification of REC80 as Kaseikyo, and the measured
/// stored-versus-on-air bit widths are all in docs/ir-protocols.md — read that
/// before changing a number in this file.
///
/// Kept byte-identical in behaviour to the Android `IrProtocol.java`, and held to
/// the shared fixture docs/ir-protocol-vectors.json, where **the Java is the
/// reference**: when Swift and Java disagree, Swift is wrong. Change both
/// together.
///
/// Imports only Foundation on purpose — that is what lets the conformance suite
/// run on Linux without a Mac (see ios/linux-tests/).
public enum IrProtocol {

    /// A rendered frame, ready for `Timings.toBytes`.
    public struct Rendered: Equatable {
        public let pulsesUs: [Int]
        public let carrierHz: Int
    }

    /// Thrown for a protocol we do not render, or a code that does not fit it.
    public struct UnsupportedCodeError: Error, CustomStringConvertible {
        public let message: String
        public var description: String { message }
        init(_ message: String) { self.message = message }
    }

    // MARK: - Specs

    /// How the stored hex maps onto the bits that go on the air. Measured across
    /// the whole corpus; hex width times four is right for 92.5% of codes and
    /// wrong for the rest.
    private enum Align {
        /// The stored width is the on-air width.
        case asIs
        /// 15 bits stored left-aligned in 16: drop the low bit.
        case top15
    }

    /// A pulse-distance or pulse-width protocol: leader, bits, trailer. Times are
    /// in units of `unitUs` except the leader, which some protocols state in
    /// microseconds directly.
    private struct Spec {
        let carrierHz: Int
        let unitUs: Int
        let leadMarkUs: Int
        let leadSpaceUs: Int
        let zeroMark: Int
        let zeroSpace: Int
        let oneMark: Int
        let oneSpace: Int
        let trailerMark: Bool
        let bits: Int
        let align: Align

        init(_ carrierHz: Int, _ unitUs: Int, _ leadMarkUnits: Int, _ leadSpaceUnits: Int,
             _ zeroMark: Int, _ zeroSpace: Int, _ oneMark: Int, _ oneSpace: Int,
             _ trailerMark: Bool, _ bits: Int, _ align: Align) {
            self.carrierHz = carrierHz
            self.unitUs = unitUs
            self.leadMarkUs = leadMarkUnits * unitUs
            self.leadSpaceUs = leadSpaceUnits * unitUs
            self.zeroMark = zeroMark
            self.zeroSpace = zeroSpace
            self.oneMark = oneMark
            self.oneSpace = oneSpace
            self.trailerMark = trailerMark
            self.bits = bits
            self.align = align
        }
    }

    // {38.4k,564}<1,-1|1,-3>(16,-8,...,1) and the NECx pair with an 8,-8 leader.
    private static let nec = Spec(38400, 564, 16, 8, 1, 1, 1, 3, true, 32, .asIs)
    private static let necx = Spec(38400, 564, 8, 8, 1, 1, 1, 3, true, 32, .asIs)
    // {40k,564} — NEC's frame at Pioneer's carrier.
    private static let pioneer = Spec(40000, 564, 16, 8, 1, 1, 1, 3, true, 32, .asIs)
    // {37.9k,527,33%}<1,-1|1,-3>(16,-8,D:8,F:8,1)
    private static let jvc = Spec(37900, 527, 16, 8, 1, 1, 1, 3, true, 16, .asIs)
    // {40k,600}<1,-1|2,-1>(4,-1,...) — pulse-width, and no trailer mark.
    private static let sony15 = Spec(40000, 600, 4, 1, 1, 1, 2, 1, false, 15, .top15)
    private static let sony20 = Spec(40000, 600, 4, 1, 1, 1, 2, 1, false, 20, .asIs)
    // {38k,264}<1,-3|1,-7>(...) — no leader at all.
    private static let sharp = Spec(38000, 264, 0, 0, 1, 3, 1, 7, true, 15, .top15)
    private static let denon = Spec(38000, 264, 0, 0, 1, 3, 1, 7, true, 15, .top15)
    // {37k,432}<1,-1|1,-3>(8,-4,...,1) — REC80 in this database is Kaseikyo.
    private static let kaseikyo = Spec(37000, 432, 8, 4, 1, 1, 1, 3, true, 48, .asIs)

    // MARK: - Entry

    /// True when ``render(_:code:)`` can produce a waveform for this key.
    public static func isSupported(_ protocolName: String?, code codeHex: String?) -> Bool {
        do {
            _ = try render(protocolName, code: codeHex)
            return true
        } catch {
            return false
        }
    }

    /// Render `codeHex` as `protocolName`.
    ///
    /// Throws ``UnsupportedCodeError`` for RCC2026, for the truncated 32-bit
    /// REC80 captures, and for anything malformed. A remote that admits it cannot
    /// transmit beats one that emits a plausible wrong waveform, so this never
    /// falls back to a guess.
    public static func render(_ protocolName: String?, code codeHex: String?) throws -> Rendered {
        let name = (protocolName ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let hex = (codeHex ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .uppercased()
        guard !hex.isEmpty, hex.allSatisfy({ $0.isHexDigitUppercase }) else {
            throw UnsupportedCodeError("not a hex code: \(codeHex ?? "")")
        }

        switch name {
        case "NEC", "NEC2",
             "Medion":  // nine codes, all structurally valid NEC frames
            return try pulse(nec, hex)
        case "NECx1", "NECx2":
            return try pulse(necx, hex)
        case "Pioneer":
            return try pulse(pioneer, hex)
        case "JVC":
            return try pulse(jvc, hex)
        case "SONY15":
            return try pulse(sony15, hex)
        case "SONY20":
            return try pulse(sony20, hex)
        case "Sharp":
            return try pulse(sharp, hex)
        case "Denon":
            return try pulse(denon, hex)
        case "REC80":
            guard hex.count == 12 else {
                // Kaseikyo is a 48-bit frame; a 32-bit one is a truncated
                // capture, and none of them are valid NEC either.
                throw UnsupportedCodeError(
                    "REC80 code is \(hex.count * 4) bits, not a complete 48-bit Kaseikyo frame")
            }
            return try pulse(kaseikyo, hex)
        case "Proton":
            return try proton(hex)
        case "Samsung36":
            return try samsung36(hex)
        case "RC5":
            // 24 codes, and the stored values are not RC5 frames: an RC5 frame
            // opens with a 1 start bit, but these are small integers (0x0C, 0x0D,
            // 0x10) zero-padded into 32 bits, so the top bits are 0 and the frame
            // never decodes. Whatever they are, they are not something to guess
            // at for 0.01% of the corpus.
            throw UnsupportedCodeError("RC5 codes in this database are not RC5 frames")
        case "RC6":
            return try rc6(hex, toggle: 0)
        default:
            throw UnsupportedCodeError("unsupported protocol: \(name)")
        }
    }

    // MARK: - Generic

    /// Extract the on-air bits from the stored hex, per the protocol's rule.
    private static func bitsOf(_ spec: Spec, _ hex: String) throws -> UInt64 {
        guard let raw = UInt64(hex, radix: 16) else {
            throw UnsupportedCodeError("code does not fit: \(hex)")
        }
        switch spec.align {
        case .top15:
            guard hex.count == 4 else {
                throw UnsupportedCodeError("expected 4 hex digits, got \(hex.count)")
            }
            return raw >> 1
        case .asIs:
            guard hex.count * 4 == spec.bits else {
                throw UnsupportedCodeError("expected \(spec.bits) bits, got \(hex.count * 4)")
            }
            return raw
        }
    }

    /// Leader, bits MSB-first, trailer.
    private static func pulse(_ spec: Spec, _ hex: String) throws -> Rendered {
        let value = try bitsOf(spec, hex)
        var out = Pulses()

        if spec.leadMarkUs > 0 {
            out.mark(spec.leadMarkUs)
            out.space(spec.leadSpaceUs)
        }
        for i in stride(from: spec.bits - 1, through: 0, by: -1) {
            let one = (value >> UInt64(i)) & 1 != 0
            out.mark((one ? spec.oneMark : spec.zeroMark) * spec.unitUs)
            out.space((one ? spec.oneSpace : spec.zeroSpace) * spec.unitUs)
        }
        if spec.trailerMark {
            out.mark(spec.unitUs)
        }
        return Rendered(pulsesUs: out.toArray(), carrierHz: spec.carrierHz)
    }

    // MARK: - Special cases

    /// {38.5k,500}<1,-1|1,-3>(16,-8,D:8,1,-8,F:8,1) — a mid-frame gap splits the
    /// two payload bytes.
    private static func proton(_ hex: String) throws -> Rendered {
        guard hex.count == 4 else {
            throw UnsupportedCodeError("Proton expects 16 bits, got \(hex.count * 4)")
        }
        let unit = 500
        guard let value = UInt32(hex, radix: 16) else {
            throw UnsupportedCodeError("code does not fit: \(hex)")
        }
        var out = Pulses()

        out.mark(16 * unit)
        out.space(8 * unit)
        emitBits(&out, value >> 8, 8, unit, 1, 1, 1, 3)
        out.mark(unit)
        out.space(8 * unit)
        emitBits(&out, value & 0xFF, 8, unit, 1, 1, 1, 3)
        out.mark(unit)
        return Rendered(pulsesUs: out.toArray(), carrierHz: 38500)
    }

    /// {37.9k,560,33%}<1,-1|1,-3>(4500u,-4500u,D:8,S:8,1,-9,E:4,F:8,~F:8,1)
    ///
    /// 36 bits go on the air but only 28 are stored — the missing byte is the
    /// redundant ~F complement, recomputed here. That reading is an inference,
    /// not a proof; see docs/ir-protocols.md.
    private static func samsung36(_ hex: String) throws -> Rendered {
        guard hex.count == 7 else {
            throw UnsupportedCodeError("Samsung36 expects 28 stored bits, got \(hex.count * 4)")
        }
        let unit = 560
        guard let value = UInt32(hex, radix: 16) else {   // D:8 S:8 E:4 F:8
            throw UnsupportedCodeError("code does not fit: \(hex)")
        }
        let ds = (value >> 12) & 0xFFFF
        let e = (value >> 8) & 0x0F
        let f = value & 0xFF

        var out = Pulses()
        out.mark(4500)
        out.space(4500)
        emitBits(&out, ds, 16, unit, 1, 1, 1, 3)
        out.mark(unit)
        out.space(9 * unit)
        emitBits(&out, e, 4, unit, 1, 1, 1, 3)
        emitBits(&out, f, 8, unit, 1, 1, 1, 3)
        emitBits(&out, (~f) & 0xFF, 8, unit, 1, 1, 1, 3)
        out.mark(unit)
        return Rendered(pulsesUs: out.toArray(), carrierHz: 37900)
    }

    /// {36k,444,msb}<-1,1|1,-1>(6,-2,1:1,0:3,<-2,2|2,-2>(T:1),D:8,F:8)
    ///
    /// Only D:8,F:8 are stored, so the leader, the start bit, the three-bit mode
    /// field and the double-width toggle are synthesised. The toggle flips on
    /// each fresh press of a key — that is how an RC6 receiver tells a new press
    /// from a held one — so the caller owns it.
    private static func rc6(_ hex: String, toggle: Int) throws -> Rendered {
        guard hex.count == 4 else {
            throw UnsupportedCodeError("RC6 expects 16 bits, got \(hex.count * 4)")
        }
        let unit = 444
        guard let value = UInt32(hex, radix: 16) else {
            throw UnsupportedCodeError("code does not fit: \(hex)")
        }
        var out = Pulses()

        out.mark(6 * unit)
        out.space(2 * unit)
        manchester(&out, 1, unit)               // start bit
        for _ in 0..<3 {
            manchester(&out, 0, unit)           // mode 0
        }
        // The trailer bit is carried at double width.
        if toggle & 1 != 0 {
            out.mark(2 * unit)
            out.space(2 * unit)
        } else {
            out.space(2 * unit)
            out.mark(2 * unit)
        }
        for i in stride(from: 15, through: 0, by: -1) {
            manchester(&out, Int((value >> UInt32(i)) & 1), unit)
        }
        return Rendered(pulsesUs: out.toArray(), carrierHz: 36000)
    }

    /// RC6's convention: a one is mark-then-space.
    private static func manchester(_ out: inout Pulses, _ bit: Int, _ unit: Int) {
        if bit != 0 {
            out.mark(unit)
            out.space(unit)
        } else {
            out.space(unit)
            out.mark(unit)
        }
    }

    private static func emitBits(_ out: inout Pulses, _ value: UInt32, _ count: Int, _ unit: Int,
                                 _ zeroMark: Int, _ zeroSpace: Int, _ oneMark: Int, _ oneSpace: Int) {
        for i in stride(from: count - 1, through: 0, by: -1) {
            let one = (value >> UInt32(i)) & 1 != 0
            out.mark((one ? oneMark : zeroMark) * unit)
            out.space((one ? oneSpace : zeroSpace) * unit)
        }
    }

    // MARK: - Builder

    /// Accumulates signed µs, merging runs of the same sign so the output is a
    /// clean alternation — RC5 and RC6 produce adjacent same-sign halves at every
    /// bit boundary, and `Timings.fromBytes` would never round-trip them.
    private struct Pulses {
        private var buf: [Int] = []

        mutating func mark(_ us: Int) { add(us) }
        mutating func space(_ us: Int) { add(-us) }

        private mutating func add(_ us: Int) {
            if us == 0 { return }
            if let last = buf.last, (last > 0) == (us > 0) {
                buf[buf.count - 1] = last + us
                return
            }
            buf.append(us)
        }

        func toArray() -> [Int] { buf }
    }
}

private extension Character {
    /// Matches the Java reference's `[0-9A-F]+` — the code is uppercased first,
    /// so lowercase and non-ASCII digits must not slip through `isHexDigit`.
    var isHexDigitUppercase: Bool {
        ("0"..."9").contains(self) || ("A"..."F").contains(self)
    }
}
