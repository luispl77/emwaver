/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import Foundation

/// Splits a raw MIDI 1.0 byte stream into whole messages, the unit Web MIDI
/// delivers in a `midimessage` event.
///
/// Core MIDI hands us packets that may carry several messages, or only part of
/// a SysEx (a long SysEx arrives split across packets and callbacks). Same rule
/// the old native app used for the board's SysEx frames (UsbMidiSysexAccumulator):
/// F0 starts a buffer, F7 closes it, a SysEx is only delivered whole. On top of
/// that: channel messages (with running status), system common, and real-time
/// bytes (F8–FF), which may appear in the middle of a SysEx and are delivered
/// on their own without breaking it.
///
/// Keep one parser per source: a SysEx in flight belongs to the port it came from.
struct MidiStreamParser {
    private var sysex: [UInt8] = []
    private var inSysex = false
    private var message: [UInt8] = []
    private var expected = 0
    private var runningStatus: UInt8 = 0

    /// Largest SysEx we keep buffering before dropping it as garbage (1 MiB).
    static let maxSysexBytes = 1 << 20

    init() {}

    mutating func feed(_ bytes: [UInt8]) -> [[UInt8]] {
        var out: [[UInt8]] = []
        for b in bytes {
            // Real-time messages are single bytes and may interleave anything.
            if b >= 0xF8 {
                if b != 0xF9 && b != 0xFD { out.append([b]) }  // F9/FD are undefined
                continue
            }

            if inSysex {
                if b < 0x80 {
                    if sysex.count < Self.maxSysexBytes {
                        sysex.append(b)
                    } else {
                        sysex.removeAll()
                        inSysex = false
                    }
                    continue
                }
                if b == 0xF7 {
                    sysex.append(b)
                    out.append(sysex)
                    sysex.removeAll()
                    inSysex = false
                    continue
                }
                // Any other status byte aborts the unterminated SysEx; handle it below.
                sysex.removeAll()
                inSysex = false
            }

            if b == 0xF0 {
                inSysex = true
                sysex = [b]
                message.removeAll()
                expected = 0
                runningStatus = 0
                continue
            }

            if b >= 0x80 {
                message.removeAll()
                expected = 0
                if b < 0xF0 {
                    runningStatus = b
                } else {
                    runningStatus = 0  // system common cancels running status
                }
                if b == 0xF7 || b == 0xF4 || b == 0xF5 { continue }  // stray end / undefined
                let len = Self.length(ofStatus: b)
                if len == 1 {
                    out.append([b])  // F6 tune request
                } else {
                    message = [b]
                    expected = len
                }
                continue
            }

            // Data byte.
            if expected == 0 {
                guard runningStatus != 0 else { continue }  // stray data byte
                message = [runningStatus]
                expected = Self.length(ofStatus: runningStatus)
            }
            message.append(b)
            if message.count == expected {
                out.append(message)
                message.removeAll()
                expected = 0
            }
        }
        return out
    }

    /// Total length in bytes (status included) of a non-SysEx message.
    static func length(ofStatus status: UInt8) -> Int {
        switch status & 0xF0 {
        case 0x80, 0x90, 0xA0, 0xB0, 0xE0: return 3
        case 0xC0, 0xD0: return 2
        default: break
        }
        switch status {
        case 0xF1, 0xF3: return 2
        case 0xF2: return 3
        default: return 1
        }
    }
}
