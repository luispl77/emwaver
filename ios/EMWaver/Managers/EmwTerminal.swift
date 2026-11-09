/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import Foundation

/// The terminal on the Home screen.
///
/// The firmware speaks binary only -- there is no command parser on the device
/// any more. This type is the whole terminal: it accepts a small fixed
/// vocabulary, emits the matching opcode, and pretty-prints the response. The
/// command set is deliberately closed; anything outside it is rejected rather
/// than forwarded, so the terminal can never put the device in a state the rest
/// of the app does not understand.
///
/// Kept in step with the Android EmwTerminal.java.
struct EmwTerminal {

    let device: EmwDevice

    static let help = """
    version                     firmware version
    board                       board type
    name [<new name>]           read or set the device name
    uid                         MCU unique id
    reset                       restart the device
    dfu                         enter ROM DFU (destructive; needs a re-flash)

    cc1101 init                 probe the radio
    cc1101 read <addr>          read a register (hex or decimal)
    cc1101 write <addr> <val>   write a register
    cc1101 strobe <cmd>         issue a command strobe
    cc1101 rf                   decoded radio state
    cc1101 freq <hz|mhz>        set the carrier
    cc1101 mod <2fsk|gfsk|ask|4fsk|msk>
    cc1101 drate <bps>          set the data rate
    cc1101 bw <hz>              set RX bandwidth
    cc1101 dev <hz>             set deviation
    cc1101 power <dbm>          -30 -20 -15 -10 0 5 7 10
    cc1101 async <on|off>       route demodulated OOK to GDO0
    cc1101 gdo0 <high|low>      key GDO0 by hand (after preset ook_tx)

    preset <ook_rx|ook_tx|pkt_rx|pkt_tx|idle>
    sample start [pin] [tickUs] / sample stop
    help
    """

    private struct BadInput: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    /// Run one line and return what should be printed. Never throws.
    func run(_ line: String) -> String {
        let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "" }

        let parts = trimmed.split(separator: " ", omittingEmptySubsequences: true).map(String.init)
        let verb = parts[0].lowercased()

        do {
            switch verb {
            case "help", "?":
                return EmwTerminal.help
            case "version":
                return try device.version()
            case "board":
                return try device.board()
            case "uid":
                return try device.hardwareUid()
            case "name":
                if parts.count == 1 {
                    let name = try device.name()
                    return name.isEmpty ? "(unset)" : name
                }
                try device.setName(parts.dropFirst().joined(separator: " "))
                return "ok"
            case "reset":
                try device.reset()
                return "resetting"
            case "dfu":
                try device.enterDfu()
                return "entering DFU — the device now needs a re-flash from the web flasher"
            case "cc1101":
                return try cc1101(parts)
            case "preset":
                return try preset(parts)
            case "sample":
                return try sample(parts)
            default:
                return "unknown command: \(verb) (try 'help')"
            }
        } catch {
            return "error: \(error.localizedDescription)"
        }
    }

    private func cc1101(_ parts: [String]) throws -> String {
        guard parts.count >= 2 else {
            return "usage: cc1101 <init|read|write|strobe|rf|freq|mod|drate|bw|dev|power|async|gdo0>"
        }
        switch parts[1].lowercased() {
        case "init":
            let id = try device.cc1101Init()
            let ok = id.partnum == 0x00 && id.version == 0x14
            return String(format: "partnum 0x%02X  version 0x%02X  %@",
                          id.partnum, id.version, ok ? "(ok)" : "(unexpected)")
        case "read":
            try require(parts, 3, "cc1101 read <addr>")
            let addr = try number(parts[2])
            return String(format: "0x%02X = 0x%02X", addr, try device.cc1101Read(UInt8(addr)))
        case "write":
            try require(parts, 4, "cc1101 write <addr> <value>")
            try device.cc1101Write(UInt8(try number(parts[2])), UInt8(try number(parts[3])))
            return "ok"
        case "strobe":
            try require(parts, 3, "cc1101 strobe <cmd>")
            let status = try device.cc1101Strobe(UInt8(try number(parts[2])))
            return String(format: "status 0x%02X", status)
        case "rf":
            let s = try device.cc1101RadioState()
            return String(format: "%.5f MHz  %@  %u bps  bw %u kHz  dev %.1f kHz  %+d dBm  marc 0x%02X",
                          Double(s.frequencyHz) / 1e6, s.modulationLabel, s.dataRateBps,
                          s.bandwidthKHz, Double(s.deviationHz) / 1000.0, s.powerDbm, s.marcState)
        case "freq":
            try require(parts, 3, "cc1101 freq <hz|mhz>")
            try device.cc1101SetFrequency(hz: try frequencyHz(parts[2]))
            return "ok"
        case "mod":
            try require(parts, 3, "cc1101 mod <2fsk|gfsk|ask|4fsk|msk>")
            try device.cc1101SetModulation(try modulation(parts[2]))
            return "ok"
        case "drate":
            try require(parts, 3, "cc1101 drate <bps>")
            try device.cc1101SetDataRate(bps: UInt32(try number(parts[2])))
            return "ok"
        case "bw":
            try require(parts, 3, "cc1101 bw <hz>")
            try device.cc1101SetBandwidth(hz: UInt32(try number(parts[2])))
            return "ok"
        case "dev":
            try require(parts, 3, "cc1101 dev <hz>")
            try device.cc1101SetDeviation(hz: UInt32(try number(parts[2])))
            return "ok"
        case "power":
            try require(parts, 3, "cc1101 power <dbm>")
            try device.cc1101SetPower(index: try powerIndex(try number(parts[2])))
            return "ok"
        case "async":
            try require(parts, 3, "cc1101 async <on|off>")
            try device.cc1101GdoAsync(try onOff(parts[2]))
            return "ok"
        case "gdo0":
            try require(parts, 3, "cc1101 gdo0 <high|low>")
            try device.cc1101Gdo0Drive(try highLow(parts[2]))
            return "ok"
        default:
            return "unknown cc1101 subcommand: \(parts[1])"
        }
    }

    private func preset(_ parts: [String]) throws -> String {
        try require(parts, 2, "preset <ook_rx|ook_tx|pkt_rx|pkt_tx|idle>")
        let id: UInt8
        switch parts[1].lowercased() {
        case "ook_rx": id = EmwDevice.presetOokRx
        case "ook_tx": id = EmwDevice.presetOokTx
        case "pkt_rx": id = EmwDevice.presetPktRx
        case "pkt_tx": id = EmwDevice.presetPktTx
        case "idle": id = EmwDevice.presetIdle
        default: return "unknown preset: \(parts[1])"
        }
        try device.cc1101Preset(id)
        return "ok"
    }

    private func sample(_ parts: [String]) throws -> String {
        try require(parts, 2, "sample <start|stop>")
        switch parts[1].lowercased() {
        case "stop":
            try device.sampleStop()
            return "ok"
        case "start":
            let pin = parts.count > 2 ? UInt8(try number(parts[2])) : EmwDevice.pinGdo0
            let tick = parts.count > 3 ? UInt8(try number(parts[3])) : 5
            try device.sampleStart(pin: pin, tickUs: tick)
            return "sampling pin \(pin) at \(tick) us/bit"
        default:
            return "usage: sample <start|stop>"
        }
    }

    // MARK: - Parsing

    private func require(_ parts: [String], _ needed: Int, _ usage: String) throws {
        if parts.count < needed { throw BadInput(message: "usage: \(usage)") }
    }

    /// Accepts decimal or 0x-prefixed hex.
    private func number(_ token: String) throws -> Int {
        var t = token.lowercased()
        let negative = t.hasPrefix("-")
        if negative { t.removeFirst() }

        let value: Int?
        if t.hasPrefix("0x") {
            value = Int(t.dropFirst(2), radix: 16)
        } else {
            value = Int(t)
        }
        guard let parsed = value else { throw BadInput(message: "not a number: \(token)") }
        return negative ? -parsed : parsed
    }

    /// "433920000", "433.92", and "433.92mhz" all mean the same carrier.
    private func frequencyHz(_ token: String) throws -> UInt32 {
        var t = token.lowercased().replacingOccurrences(of: "hz", with: "")
        let isMhz = t.hasSuffix("m")
        if isMhz { t.removeLast() }
        guard let value = Double(t) else { throw BadInput(message: "not a frequency: \(token)") }
        // A bare number below 1000 is only sensible as MHz.
        return UInt32((isMhz || value < 1000.0) ? (value * 1e6).rounded() : value.rounded())
    }

    private func modulation(_ token: String) throws -> UInt8 {
        switch token.lowercased() {
        case "2fsk", "fsk": return EmwDevice.mod2FSK
        case "gfsk": return EmwDevice.modGFSK
        case "ask", "ook", "ask/ook": return EmwDevice.modASK
        case "4fsk": return EmwDevice.mod4FSK
        case "msk": return EmwDevice.modMSK
        default: throw BadInput(message: "unknown modulation: \(token)")
        }
    }

    /// Pin levels read as high/low rather than on/off, so the error says so.
    private func highLow(_ token: String) throws -> Bool {
        switch token.lowercased() {
        case "high", "1": return true
        case "low", "0": return false
        default: throw BadInput(message: "expected high or low, got: \(token)")
        }
    }

    private func onOff(_ token: String) throws -> Bool {
        switch token.lowercased() {
        case "on", "1", "true": return true
        case "off", "0", "false": return false
        default: throw BadInput(message: "expected on or off, got: \(token)")
        }
    }

    private func powerIndex(_ dbm: Int) throws -> Int {
        guard let index = EmwDevice.powerLevelsDbm.firstIndex(of: dbm) else {
            throw BadInput(message: "power must be one of -30 -20 -15 -10 0 5 7 10 dBm, got \(dbm)")
        }
        return index
    }
}
