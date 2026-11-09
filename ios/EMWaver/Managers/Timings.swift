/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import Foundation

/// The bridge between the device's packed capture buffer (1 bit per sample,
/// LSB-first, 8 samples per byte) and signed-microsecond pulse lists.
///
/// Positive = mark (carrier gated on), negative = space. This is the same
/// representation IrpTransmogrifier emits, so the IR path and the raw sub-GHz
/// path share one conversion.
///
/// Kept byte-identical to the Android `Timings.java` — change both together.
/// `TimingsConformanceTests` pins this copy to the shared vectors in
/// `docs/timings-vectors.json`, which Java is the reference for.
enum Timings {

    /// Quantise a signed-µs pulse list into packed sample bytes at `periodUs`
    /// per sample, bounded to `maxBytes`.
    static func toBytes(_ pulsesUs: [Int], periodUs: Int, maxBytes: Int) -> [UInt8] {
        let period = max(1, periodUs)
        let maxBits = maxBytes * 8

        var total = 0
        for us in pulsesUs {
            total += max(0, Int((Double(abs(us)) / Double(period)).rounded()))
            if total >= maxBits {
                total = maxBits
                break
            }
        }

        var out = [UInt8](repeating: 0, count: (total + 7) / 8)
        var bit = 0
        for us in pulsesUs {
            if bit >= total { break }
            let high = us > 0
            var run = max(0, Int((Double(abs(us)) / Double(period)).rounded()))
            run = min(run, total - bit)
            if high {
                for j in 0..<run {
                    let index = bit + j
                    out[index >> 3] |= UInt8(1 << (index & 7))
                }
            }
            bit += run
        }
        return out
    }

    /// Run-length encode a packed sample buffer back into signed-µs pulses.
    /// Lossy by the tick size, which is the inverse of ``toBytes(_:periodUs:maxBytes:)``.
    static func fromBytes(_ buffer: [UInt8], periodUs: Int) -> [Int] {
        let period = max(1, periodUs)
        guard !buffer.isEmpty else { return [] }

        let bitCount = buffer.count * 8
        var pulses: [Int] = []
        pulses.reserveCapacity(64)

        var current = Int(buffer[0] & 1)
        var run = 1
        for i in 1..<bitCount {
            let value = Int((buffer[i >> 3] >> (i & 7)) & 1)
            if value == current {
                run += 1
            } else {
                pulses.append(current == 1 ? run * period : -(run * period))
                current = value
                run = 1
            }
        }
        pulses.append(current == 1 ? run * period : -(run * period))
        return pulses
    }

    /// Parse "9000 -4500 560 -560" into signed µs, dropping zeros.
    ///
    /// Tokens are bounded to `Int32` rather than Swift's native 64-bit `Int`, to
    /// match the Java `Integer.parseInt`, which throws on anything wider and
    /// skips the token as if it were garbage. Without the bound the two apps
    /// disagree on input neither can use — `Int32.max` µs is over half an hour,
    /// so no real pulse is affected. Pinned by `parse/out-of-int32-token-skipped`.
    static func parse(_ text: String) -> [Int] {
        text.split(whereSeparator: { $0 == " " || $0 == "," || $0.isNewline || $0 == "\t" })
            .compactMap { Int32($0).map(Int.init) }
            .filter { $0 != 0 }
    }

    static func format(_ pulsesUs: [Int]) -> String {
        pulsesUs.map(String.init).joined(separator: " ")
    }
}
