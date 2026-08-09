/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import Foundation

/// The Sub-GHz radio, as the views see it.
///
/// This used to send CLI text ("cc1101 read --reg=0x10\n") and reassemble the
/// answers. The firmware speaks binary opcodes now and owns the register maths
/// itself, so this is a thin facade over ``EmwDevice``: each call below is one
/// opcode, and the mantissa/exponent encoders and per-band PA tables that used
/// to live in the view are gone.
final class CC1101Service {

    private let device: EmwDevice

    init(bleManager: USBManager) {
        self.device = EmwDevice(usb: bleManager)
    }

    /// Kept as a distinct error type because the views catch it by name.
    enum CC1101Error: LocalizedError {
        case notConnected
        case deviceError
        case invalidResponse

        var errorDescription: String? {
            switch self {
            case .notConnected: return "Not connected to EMWaver."
            case .deviceError: return "The radio did not answer."
            case .invalidResponse: return "Invalid response from device."
            }
        }
    }

    // MARK: - Bring-up

    /// Probe the radio. Throws when the board has no CC1101 fitted, which is
    /// how an Infrared Waver is told apart from an ISM Waver.
    func initialize(timeoutMs: Int = 1500) throws {
        let id = try mapErrors { try device.cc1101Init() }
        guard id.partnum == 0x00, id.version == 0x14 else {
            throw CC1101Error.deviceError
        }
    }

    func openDevice(timeoutMs: Int = 1500) throws {
        try initialize(timeoutMs: timeoutMs)
    }

    // MARK: - Registers

    func strobe(_ value: UInt8, timeoutMs: Int = 1000) throws {
        _ = try mapErrors { try device.cc1101Strobe(value) }
    }

    func writeReg(_ reg: UInt8, value: UInt8, timeoutMs: Int = 1000) throws {
        try mapErrors { try device.cc1101Write(reg, value) }
    }

    func readReg(_ reg: UInt8, timeoutMs: Int = 1000) throws -> UInt8 {
        try mapErrors { try device.cc1101Read(reg) }
    }

    func writeBurst(_ reg: UInt8, bytes: [UInt8], timeoutMs: Int = 1000) throws {
        try mapErrors {
            for (offset, byte) in bytes.enumerated() {
                try device.cc1101Write(reg &+ UInt8(offset), byte)
            }
        }
    }

    func readBurst(_ reg: UInt8, len: Int, timeoutMs: Int = 1000) throws -> [UInt8] {
        try mapErrors {
            try (0..<len).map { try device.cc1101Read(reg &+ UInt8($0)) }
        }
    }

    // MARK: - RF parameters
    //
    // One opcode each. The frequency-word arithmetic, the data-rate and
    // bandwidth and deviation encoders, and the per-band PA tables all run on
    // the device, so there is no second copy here to drift from.

    /// Everything the RF panel shows, in one round trip.
    func radioState() throws -> EmwDevice.RadioState {
        try mapErrors { try device.cc1101RadioState() }
    }

    func setFrequencyMHz(_ mhz: Double, timeoutMs: Int = 1000) throws {
        try mapErrors { try device.cc1101SetFrequency(hz: UInt32((mhz * 1e6).rounded())) }
    }

    func setDataRate(_ bps: Int, timeoutMs: Int = 1000) throws {
        try mapErrors { try device.cc1101SetDataRate(bps: UInt32(max(0, bps))) }
    }

    func setBandwidthKHz(_ khz: Double, timeoutMs: Int = 1000) throws {
        try mapErrors { try device.cc1101SetBandwidth(hz: UInt32((khz * 1000).rounded())) }
    }

    func setDeviationHz(_ hz: Int, timeoutMs: Int = 1000) throws {
        try mapErrors { try device.cc1101SetDeviation(hz: UInt32(max(0, hz))) }
    }

    func setModulationAndPower(modulation: Int, dbm: Int, timeoutMs: Int = 1000) throws {
        guard let index = EmwDevice.powerLevelsDbm.firstIndex(of: dbm) else {
            throw CC1101Error.invalidResponse
        }
        try mapErrors {
            // Order matters: the modulation decides which PA table slot the
            // power level lands in, so set it first.
            try device.cc1101SetModulation(UInt8(modulation))
            try device.cc1101SetPower(index: index)
        }
    }

    // MARK: - Presets and packets

    func applyPreset(_ preset: UInt8) throws {
        try mapErrors { try device.cc1101Preset(preset) }
    }

    func packetSend(_ payload: [UInt8]) throws {
        try mapErrors { try device.cc1101PacketSend(payload) }
    }

    func packetReceive() throws -> EmwDevice.Packet? {
        try mapErrors { try device.cc1101PacketReceive() }
    }

    /// Route the demodulated OOK bitstream to GDO0 so the sampler can read it.
    func gdoAsync(_ on: Bool) throws {
        try mapErrors { try device.cc1101GdoAsync(on) }
    }

    /// Drive GDO0 (PA2) high or low — manual OOK keying, so high is carrier on.
    /// Rejected by the device unless the OOK TX preset has handed over the pin.
    func gdo0Drive(_ high: Bool) throws {
        try mapErrors { try device.cc1101Gdo0Drive(high) }
    }

    // MARK: - Error mapping

    private func mapErrors<T>(_ body: () throws -> T) throws -> T {
        do {
            return try body()
        } catch EmwDevice.DeviceError.notConnected {
            throw CC1101Error.notConnected
        } catch EmwDevice.DeviceError.rejected {
            throw CC1101Error.deviceError
        } catch is EmwDevice.DeviceError {
            throw CC1101Error.invalidResponse
        }
    }
}
