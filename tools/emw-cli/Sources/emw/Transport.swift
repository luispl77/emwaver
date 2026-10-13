/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import CoreMIDI
import Foundation

/// USB-MIDI SysEx transport to an EMWaver board. Same framing as the apps
/// (`UsbMidiSysex.swift`, `usbd_midi_if.c`):
///   F0 7D 'E' 'M' 'W' <42 encoded bytes> F7  ->  36 raw bytes = 18B cmd lane + 18B stream lane.
final class Transport {
    static let laneSize = 18
    static let frameSize = 36
    static let ok: UInt8 = 0x80
    static let err: UInt8 = 0x81

    private var client = MIDIClientRef()
    private var inPort = MIDIPortRef()
    private var outPort = MIDIPortRef()
    private var destination = MIDIEndpointRef()

    private let lock = NSCondition()
    private var frames: [[UInt8]] = []
    private var sysex: [UInt8] = []

    struct Failure: Error, CustomStringConvertible {
        let description: String
    }

    // MARK: - Discovery

    private static func name(_ ep: MIDIEndpointRef) -> String {
        var u: Unmanaged<CFString>?
        for key in [kMIDIPropertyDisplayName, kMIDIPropertyName] {
            if MIDIObjectGetStringProperty(ep, key, &u) == noErr, let u { return u.takeRetainedValue() as String }
        }
        return "endpoint \(ep)"
    }

    static func ports() -> [(name: String, source: MIDIEndpointRef, destination: MIDIEndpointRef)] {
        var out: [(String, MIDIEndpointRef, MIDIEndpointRef)] = []
        for i in 0..<min(MIDIGetNumberOfSources(), MIDIGetNumberOfDestinations()) {
            let s = MIDIGetSource(i), d = MIDIGetDestination(i)
            if s != 0 && d != 0 { out.append((name(d), s, d)) }
        }
        return out
    }

    init(match: String?) throws {
        let needle = (match ?? "emwaver").lowercased()
        let all = Transport.ports()
        guard let port = all.first(where: { $0.name.lowercased().contains(needle) })
            ?? all.first(where: { !$0.name.lowercased().contains("network") }) else {
            throw Failure(description: "no MIDI device found (is the board plugged in? try `emw ports`)")
        }
        destination = port.destination

        guard MIDIClientCreate("emw-cli" as CFString, nil, nil, &client) == noErr else {
            throw Failure(description: "MIDIClientCreate failed")
        }
        let st = MIDIInputPortCreateWithBlock(client, "emw-in" as CFString, &inPort) { [weak self] list, _ in
            self?.receive(list)
        }
        guard st == noErr, MIDIOutputPortCreate(client, "emw-out" as CFString, &outPort) == noErr,
              MIDIPortConnectSource(inPort, port.source, nil) == noErr else {
            throw Failure(description: "could not open MIDI ports")
        }
    }

    // MARK: - RX

    private func receive(_ list: UnsafePointer<MIDIPacketList>) {
        var packet = list.pointee.packet
        for _ in 0..<list.pointee.numPackets {
            withUnsafeBytes(of: &packet.data) { raw in
                for b in raw.prefix(Int(packet.length)) { feed(b) }
            }
            packet = MIDIPacketNext(&packet).pointee
        }
    }

    private func feed(_ b: UInt8) {
        if b == 0xF0 { sysex.removeAll(keepingCapacity: true) }
        sysex.append(b)
        guard b == 0xF7 else { return }
        defer { sysex.removeAll(keepingCapacity: true) }
        guard sysex.count == 49, sysex[1] == 0x7D, Array(sysex[2..<5]) == Array("EMW".utf8),
              let raw = Transport.decode(Array(sysex[5..<48])) else { return }
        lock.lock(); frames.append(raw); lock.signal(); lock.unlock()
    }

    // MARK: - 7-bit codec (36 raw <-> 42 encoded)

    static func encode(_ raw: [UInt8]) -> [UInt8] {
        var out: [UInt8] = []
        var i = 0
        while i < raw.count {
            let chunk = raw[i..<min(i + 7, raw.count)]
            var prefix: UInt8 = 0
            for (j, b) in chunk.enumerated() where b & 0x80 != 0 { prefix |= 1 << UInt8(j) }
            out.append(prefix)
            out.append(contentsOf: chunk.map { $0 & 0x7F })
            i += 7
        }
        return out
    }

    static func decode(_ enc: [UInt8]) -> [UInt8]? {
        var out: [UInt8] = []
        var i = 0
        while i < enc.count && out.count < frameSize {
            let prefix = enc[i] & 0x7F
            i += 1
            for j in 0..<7 where out.count < frameSize {
                guard i < enc.count else { return nil }
                out.append((enc[i] & 0x7F) | ((prefix >> UInt8(j)) & 1) << 7)
                i += 1
            }
        }
        return out.count == frameSize ? out : nil
    }

    // MARK: - Commands

    /// Send `[opcode, args...]` in the command lane and wait for the response lane.
    /// Returns (status, payload). Stream-only frames (no status) are skipped.
    func send(_ request: [UInt8], timeout: TimeInterval = 2.0, drain: Bool = true) throws -> (status: UInt8, payload: [UInt8]) {
        guard request.count <= Transport.laneSize else {
            throw Failure(description: "request is \(request.count) bytes, command lane holds \(Transport.laneSize)")
        }
        if drain { lock.lock(); frames.removeAll(); lock.unlock() }

        var frame = [UInt8](repeating: 0, count: Transport.frameSize)
        frame.replaceSubrange(0..<request.count, with: request)
        var msg: [UInt8] = [0xF0, 0x7D] + Array("EMW".utf8) + Transport.encode(frame) + [0xF7]

        let raw = UnsafeMutableRawPointer.allocate(byteCount: 256, alignment: MemoryLayout<MIDIPacketList>.alignment)
        defer { raw.deallocate() }
        let list = raw.assumingMemoryBound(to: MIDIPacketList.self)
        let pkt = MIDIPacketListInit(list)
        _ = MIDIPacketListAdd(list, 256, pkt, 0, msg.count, &msg)
        guard MIDISend(outPort, destination, list) == noErr else {
            throw Failure(description: "MIDISend failed")
        }

        let deadline = Date().addingTimeInterval(timeout)
        lock.lock(); defer { lock.unlock() }
        while true {
            while let f = frames.first {
                frames.removeFirst()
                if f[0] >= Transport.ok { return (f[0], Array(f[1..<Transport.laneSize])) }
            }
            if !lock.wait(until: deadline) { throw Failure(description: "no response (timeout)") }
        }
    }
}
