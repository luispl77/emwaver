/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import Foundation

/// Typed access to the firmware's binary opcode protocol.
///
/// Every screen talks to the device through this type rather than assembling
/// command bytes itself. The CC1101 register maths lives in firmware now
/// (Core/Src/emw_cc1101.c), so what used to be a line of CLI text or a
/// screenful of SPI header fiddling per operation is a single call here.
///
/// Frame shape, unchanged from the transport the apps have always spoken:
///   request  [opcode, args...]      in the 18-byte command lane
///   response [status, payload...]   status 0x80 = OK, 0x81 = error
final class EmwDevice {

    // MARK: - Core

    static let opVersion: UInt8 = 0x01
    static let opReset: UInt8 = 0x02
    static let opNameGet: UInt8 = 0x04
    static let opNameSet: UInt8 = 0x05
    static let opEnterDfu: UInt8 = 0x06
    static let opUidGet: UInt8 = 0x08
    static let opBoardGet: UInt8 = 0x09

    // MARK: - CC1101 (ISM Waver only)

    static let opCC1101: UInt8 = 0x50
    static let ccInit: UInt8 = 0x00
    static let ccRead: UInt8 = 0x01
    static let ccWrite: UInt8 = 0x02
    static let ccStrobe: UInt8 = 0x03
    static let ccReadAll: UInt8 = 0x04
    static let ccGetRf: UInt8 = 0x05
    static let ccSetFreq: UInt8 = 0x06
    static let ccSetMod: UInt8 = 0x07
    static let ccSetDrate: UInt8 = 0x08
    static let ccSetBw: UInt8 = 0x09
    static let ccSetDev: UInt8 = 0x0A
    static let ccSetPower: UInt8 = 0x0B
    static let ccPreset: UInt8 = 0x0C
    static let ccPktSend: UInt8 = 0x0D
    static let ccPktRecv: UInt8 = 0x0E
    static let ccGdoAsync: UInt8 = 0x0F
    static let ccGdo0Drive: UInt8 = 0x10

    // MARK: - Capture / replay

    static let opSample: UInt8 = 0x60
    static let sampleStart: UInt8 = 0x00
    static let sampleStop: UInt8 = 0x01

    static let opPwm: UInt8 = 0x70
    static let pwmFreq: UInt8 = 0x00
    static let pwmWrite: UInt8 = 0x01
    static let pwmStop: UInt8 = 0x02

    static let opTransmit: UInt8 = 0x80
    static let transmitStart: UInt8 = 0x00
    static let transmitStop: UInt8 = 0x01

    // MARK: - RFID (RFID Waver only)

    static let opRfid: UInt8 = 0x90
    static let rfidOpInit: UInt8 = 0x00
    static let rfidOpField: UInt8 = 0x01
    static let rfidOpSelect: UInt8 = 0x02
    static let rfidOpRead: UInt8 = 0x03
    static let rfidOpStage: UInt8 = 0x04
    static let rfidOpWrite: UInt8 = 0x05
    static let rfidKeyA: UInt8 = 0x60
    static let rfidKeyB: UInt8 = 0x61

    static let statusOk: UInt8 = 0x80
    static let statusErr: UInt8 = 0x81

    /// Stream-lane tag for a chunked CC1101 register snapshot.
    static let streamTagSnapshot: UInt8 = 0xC1

    /// 47 config + 14 status + 8 PATABLE.
    static let snapshotSize = 69

    /// Bounded by the 18-byte command lane.
    static let packetMax = 14

    // MARK: - Presets

    static let presetOokRx: UInt8 = 0
    static let presetOokTx: UInt8 = 1
    static let presetPktRx: UInt8 = 2
    static let presetPktTx: UInt8 = 3
    static let presetIdle: UInt8 = 4

    // MARK: - Modulation (MDMCFG2 bits 6:4)

    static let mod2FSK: UInt8 = 0
    static let modGFSK: UInt8 = 1
    static let modASK: UInt8 = 3
    static let mod4FSK: UInt8 = 4
    static let modMSK: UInt8 = 7

    /// Selectable TX levels; the index is what SET_POWER takes.
    static let powerLevelsDbm: [Int] = [-30, -20, -15, -10, 0, 5, 7, 10]

    // MARK: - Board pins (0...15 = PA0...PA15, 16...31 = PB0...PB15)

    static let pinIrRx: UInt8 = 1   // PA1
    static let pinIrTx: UInt8 = 2   // PA2, TIM2 CH3 on the Infrared Waver
    static let pinIrTxEmwaver: UInt8 = 0 // PA0, TIM2 CH1 — PA2 is GDO0 there
    static let pinGdo0: UInt8 = 2   // PA2 on the ISM Waver
    static let pinGdo2: UInt8 = 3   // PA3

    static let boardIsm = "ism-waver"
    static let boardInfrared = "infrared-waver"
    static let boardEmwaver = "emwaver"
    static let boardRfid = "rfid-waver"

    enum DeviceError: LocalizedError {
        case notConnected
        case noResponse
        case rejected
        case unexpectedStatus(UInt8)
        case shortResponse(String)

        var errorDescription: String? {
            switch self {
            case .notConnected: return "Not connected to EMWaver."
            case .noResponse: return "No response from device."
            case .rejected: return "Device rejected the command."
            case .unexpectedStatus(let s): return String(format: "Unexpected status 0x%02X", s)
            case .shortResponse(let what): return "Short \(what) response."
            }
        }
    }

    /// An ERR response from the 0x90 group. ``DeviceError/rejected`` drops the
    /// ERR payload; here its first byte is the MFRC522 status, and `code` 0
    /// means the device sent none (no reader on this board).
    struct RfidError: LocalizedError {
        let code: UInt8

        var errorDescription: String? { MifareLogic.errorText(code: code) }
    }

    /// What ``rfidSelect()`` returns: the card in the field.
    struct RfidCard {
        var atqa: [UInt8]
        var uid: [UInt8]
        var sak: UInt8
    }

    /// Decoded radio state, as returned by GET_RF.
    struct RadioState {
        var frequencyHz: UInt32 = 0
        var dataRateBps: UInt32 = 0
        var bandwidthKHz: UInt16 = 0
        var deviationHz: Int = 0
        var modulation: UInt8 = 0
        var powerDbm: Int = 0
        var marcState: UInt8 = 0

        var modulationLabel: String {
            switch modulation {
            case EmwDevice.mod2FSK: return "2-FSK"
            case EmwDevice.modGFSK: return "GFSK"
            case EmwDevice.modASK: return "ASK/OOK"
            case EmwDevice.mod4FSK: return "4-FSK"
            case EmwDevice.modMSK: return "MSK"
            default: return "mod \(modulation)"
            }
        }
    }

    /// A received packet.
    struct Packet {
        var data: [UInt8]
        var rssi: UInt8
        var lqi: UInt8
    }

    private let usb: USBManager
    private let defaultTimeoutMs = 2000

    init(usb: USBManager) {
        self.usb = usb
    }

    // MARK: - Transport

    /// Send a command and return its payload (the response minus the status
    /// byte). Throws when the device reports an error or does not answer.
    @discardableResult
    func call(_ command: [UInt8]) throws -> [UInt8] {
        let bytes = try exchange(command)
        switch bytes[0] {
        case EmwDevice.statusOk:
            return Array(bytes.dropFirst())
        case EmwDevice.statusErr:
            throw DeviceError.rejected
        default:
            throw DeviceError.unexpectedStatus(bytes[0])
        }
    }

    /// One round trip: the whole response, status byte included, never empty.
    private func exchange(_ command: [UInt8]) throws -> [UInt8] {
        guard usb.isConnected else { throw DeviceError.notConnected }
        guard let response = usb.sendCommand(Data(command), timeout: defaultTimeoutMs),
              !response.isEmpty else {
            throw DeviceError.noResponse
        }
        return [UInt8](response)
    }

    /// Like ``call(_:)``, but an ERR response keeps its payload byte as an ``RfidError``.
    @discardableResult
    private func callRfid(_ command: [UInt8]) throws -> [UInt8] {
        let bytes = try exchange(command)
        switch bytes[0] {
        case EmwDevice.statusOk:
            return Array(bytes.dropFirst())
        case EmwDevice.statusErr:
            throw RfidError(code: bytes.count > 1 ? bytes[1] : 0)
        default:
            throw DeviceError.unexpectedStatus(bytes[0])
        }
    }

    /// Little-endian u32, the argument encoding every SET_* opcode uses.
    private static func u32(_ value: UInt32) -> [UInt8] {
        [UInt8(value & 0xFF),
         UInt8((value >> 8) & 0xFF),
         UInt8((value >> 16) & 0xFF),
         UInt8((value >> 24) & 0xFF)]
    }

    private static func readU32(_ b: [UInt8], _ offset: Int) -> UInt32 {
        UInt32(b[offset]) | (UInt32(b[offset + 1]) << 8)
            | (UInt32(b[offset + 2]) << 16) | (UInt32(b[offset + 3]) << 24)
    }

    private static func readU16(_ b: [UInt8], _ offset: Int) -> UInt16 {
        UInt16(b[offset]) | (UInt16(b[offset + 1]) << 8)
    }

    // MARK: - Core

    func version() throws -> String {
        let p = try call([EmwDevice.opVersion])
        guard p.count >= 3 else { throw DeviceError.shortResponse("version") }
        return "\(p[0]).\(p[1]).\(p[2])"
    }

    /// `emwaver`, `ism-waver`, `infrared-waver` or `rfid-waver`. Every board runs the same
    /// firmware; the slug comes from boot-time probes (CC1101, then a PA0 strap).
    func board() throws -> String {
        let p = try call([EmwDevice.opBoardGet])
        let trimmed = p.prefix { $0 != 0 }
        return String(decoding: trimmed, as: UTF8.self)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    func hasRadio() -> Bool {
        let b = try? board()
        return b == EmwDevice.boardIsm || b == EmwDevice.boardEmwaver
    }

    func irTxPin() throws -> UInt8 {
        try board() == EmwDevice.boardEmwaver ? EmwDevice.pinIrTxEmwaver : EmwDevice.pinIrTx
    }

    func name() throws -> String {
        let p = try call([EmwDevice.opNameGet])
        let trimmed = p.prefix { $0 != 0 }
        return String(decoding: trimmed, as: UTF8.self)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    func setName(_ name: String) throws {
        let raw = Array(name.utf8.prefix(16))
        try call([EmwDevice.opNameSet, UInt8(raw.count)] + raw)
    }

    func hardwareUid() throws -> String {
        let p = try call([EmwDevice.opUidGet])
        return p.map { String(format: "%02X", $0) }.joined()
    }

    func reset() throws {
        try call([EmwDevice.opReset])
    }

    /// Enter the ROM DFU bootloader. Destructive: this erases the start of
    /// flash so the ROM empty-check falls through, and the device stays in DFU
    /// until it is re-flashed. iOS cannot perform that step -- recovery runs
    /// from the web flasher on a desktop or an Android phone.
    func enterDfu() throws {
        try call([EmwDevice.opEnterDfu])
    }

    // MARK: - CC1101

    /// Returns (partnum, version); a healthy CC1101 answers (0x00, 0x14).
    func cc1101Init() throws -> (partnum: UInt8, version: UInt8) {
        let p = try call([EmwDevice.opCC1101, EmwDevice.ccInit])
        guard p.count >= 2 else { throw DeviceError.shortResponse("CC1101 identity") }
        return (p[0], p[1])
    }

    func cc1101Read(_ addr: UInt8) throws -> UInt8 {
        let p = try call([EmwDevice.opCC1101, EmwDevice.ccRead, addr])
        guard let value = p.first else { throw DeviceError.shortResponse("register") }
        return value
    }

    func cc1101Write(_ addr: UInt8, _ value: UInt8) throws {
        try call([EmwDevice.opCC1101, EmwDevice.ccWrite, addr, value])
    }

    @discardableResult
    func cc1101Strobe(_ cmd: UInt8) throws -> UInt8 {
        let p = try call([EmwDevice.opCC1101, EmwDevice.ccStrobe, cmd])
        return p.first ?? 0
    }

    func cc1101SetFrequency(hz: UInt32) throws {
        try call([EmwDevice.opCC1101, EmwDevice.ccSetFreq] + EmwDevice.u32(hz))
    }

    func cc1101SetModulation(_ mod: UInt8) throws {
        try call([EmwDevice.opCC1101, EmwDevice.ccSetMod, mod])
    }

    func cc1101SetDataRate(bps: UInt32) throws {
        try call([EmwDevice.opCC1101, EmwDevice.ccSetDrate] + EmwDevice.u32(bps))
    }

    func cc1101SetBandwidth(hz: UInt32) throws {
        try call([EmwDevice.opCC1101, EmwDevice.ccSetBw] + EmwDevice.u32(hz))
    }

    func cc1101SetDeviation(hz: UInt32) throws {
        try call([EmwDevice.opCC1101, EmwDevice.ccSetDev] + EmwDevice.u32(hz))
    }

    /// `index` is into ``powerLevelsDbm``.
    func cc1101SetPower(index: Int) throws {
        try call([EmwDevice.opCC1101, EmwDevice.ccSetPower, UInt8(index)])
    }

    func cc1101Preset(_ preset: UInt8) throws {
        try call([EmwDevice.opCC1101, EmwDevice.ccPreset, preset])
    }

    /// Route the demodulated OOK bitstream to GDO0 so the sampler can read it.
    func cc1101GdoAsync(_ on: Bool) throws {
        try call([EmwDevice.opCC1101, EmwDevice.ccGdoAsync, on ? 1 : 0])
    }

    /// Drive GDO0 (PA2) high or low — manual OOK keying, so high is carrier on.
    ///
    /// Only valid once the OOK TX preset has handed the pin to the MCU. In RX
    /// the CC1101 is driving that net, and the firmware answers with an error
    /// rather than fighting it, so a failure here means "Init TX first".
    func cc1101Gdo0Drive(_ high: Bool) throws {
        try call([EmwDevice.opCC1101, EmwDevice.ccGdo0Drive, high ? 1 : 0])
    }

    func cc1101RadioState() throws -> RadioState {
        let p = try call([EmwDevice.opCC1101, EmwDevice.ccGetRf])
        guard p.count >= 15 else { throw DeviceError.shortResponse("RF state") }
        var s = RadioState()
        s.frequencyHz = EmwDevice.readU32(p, 0)
        s.dataRateBps = EmwDevice.readU32(p, 4)
        s.bandwidthKHz = EmwDevice.readU16(p, 8)
        s.deviationHz = Int(EmwDevice.readU16(p, 10)) * 100
        s.modulation = p[12]
        s.powerDbm = Int(Int8(bitPattern: p[13]))
        s.marcState = p[14]
        return s
    }

    /// Ask for the full register snapshot. The command lane answers with
    /// (total, chunkCount) and the bytes themselves arrive over the stream
    /// lane, so the caller collects them through ``assembleSnapshot``.
    ///
    /// - Returns: the number of stream chunks to expect.
    func cc1101RequestSnapshot() throws -> Int {
        let p = try call([EmwDevice.opCC1101, EmwDevice.ccReadAll])
        guard p.count >= 2 else { throw DeviceError.shortResponse("snapshot header") }
        return Int(p[1])
    }

    /// Fold one stream-lane frame into a snapshot buffer.
    ///
    /// - Returns: true when the frame was a snapshot chunk and was consumed.
    static func assembleSnapshot(streamLane: [UInt8], into buffer: inout [UInt8]) -> Bool {
        guard streamLane.count >= 2, streamLane[0] == streamTagSnapshot else { return false }
        let offset = Int(streamLane[1]) * 16
        guard offset >= 0, offset < buffer.count else { return false }
        let available = min(streamLane.count - 2, buffer.count - offset)
        guard available > 0 else { return false }
        for i in 0..<available {
            buffer[offset + i] = streamLane[2 + i]
        }
        return true
    }

    func cc1101PacketSend(_ payload: [UInt8]) throws {
        let bytes = Array(payload.prefix(EmwDevice.packetMax))
        try call([EmwDevice.opCC1101, EmwDevice.ccPktSend, UInt8(bytes.count)] + bytes)
    }

    /// Returns nil when nothing was waiting.
    func cc1101PacketReceive() throws -> Packet? {
        let p = try call([EmwDevice.opCC1101, EmwDevice.ccPktRecv])
        guard p.count >= 3 else { return nil }
        let length = Int(p[0])
        guard length > 0 else { return nil }
        let data = Array(p.dropFirst(3).prefix(length))
        return Packet(data: data, rssi: p[1], lqi: p[2])
    }

    // MARK: - RFID

    /// The MFRC522 version byte (0x91, 0x92 or 0xB2).
    func rfidInit() throws -> UInt8 {
        let p = try callRfid([EmwDevice.opRfid, EmwDevice.rfidOpInit])
        guard let version = p.first else { throw DeviceError.shortResponse("RFID version") }
        return version
    }

    func rfidField(_ on: Bool) throws {
        try callRfid([EmwDevice.opRfid, EmwDevice.rfidOpField, on ? 1 : 0])
    }

    func rfidSelect() throws -> RfidCard {
        let p = try callRfid([EmwDevice.opRfid, EmwDevice.rfidOpSelect])
        guard p.count >= 7 else { throw DeviceError.shortResponse("RFID select") }
        return RfidCard(atqa: Array(p[0..<2]), uid: Array(p[2..<6]), sak: p[6])
    }

    /// `keyType` is ``rfidKeyA`` or ``rfidKeyB``; `key` is 6 bytes.
    func rfidRead(block: UInt8, keyType: UInt8, key: [UInt8]) throws -> [UInt8] {
        let p = try callRfid([EmwDevice.opRfid, EmwDevice.rfidOpRead, block, keyType] + key)
        guard p.count >= 16 else { throw DeviceError.shortResponse("RFID block") }
        return Array(p.prefix(16))
    }

    /// Two frames: STAGE carries the 16 data bytes, WRITE the address and key
    /// (26 bytes of arguments do not fit one 18-byte lane).
    func rfidWrite(block: UInt8, keyType: UInt8, key: [UInt8], data: [UInt8]) throws {
        try callRfid([EmwDevice.opRfid, EmwDevice.rfidOpStage] + data)
        try callRfid([EmwDevice.opRfid, EmwDevice.rfidOpWrite, block, keyType] + key)
    }

    // MARK: - Capture / replay

    /// Start sampling `pin` at `tickUs` per bit; samples arrive on the stream lane.
    func sampleStart(pin: UInt8, tickUs: UInt8) throws {
        try call([EmwDevice.opSample, EmwDevice.sampleStart, pin, tickUs])
    }

    func sampleStop() throws {
        try call([EmwDevice.opSample, EmwDevice.sampleStop])
    }

    /// Open a replay window. The reply carries the device's TX ring size, which
    /// paces how much data may be pushed before waiting for credit.
    @discardableResult
    func transmitStart(pin: UInt8, dutyPercent: UInt8, carrierHz: UInt32, tickUs: UInt8) throws -> UInt32 {
        let cmd = [EmwDevice.opTransmit, EmwDevice.transmitStart, pin, dutyPercent]
            + EmwDevice.u32(carrierHz) + [tickUs]
        let p = try call(cmd)
        return p.count >= 4 ? EmwDevice.readU32(p, 0) : 0
    }

    func transmitStop() throws {
        try call([EmwDevice.opTransmit, EmwDevice.transmitStop])
    }

    func pwmFrequency(hz: UInt32, dutyPercent: UInt8) throws {
        try call([EmwDevice.opPwm, EmwDevice.pwmFreq] + EmwDevice.u32(hz) + [dutyPercent])
    }

    func pwmStop(pin: UInt8) throws {
        try call([EmwDevice.opPwm, EmwDevice.pwmStop, pin])
    }
}
