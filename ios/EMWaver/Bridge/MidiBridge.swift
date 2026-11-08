/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import CoreMIDI
import Foundation
import WebKit

/// Web MIDI for the web view, over Core MIDI.
///
/// JS side: MidiPolyfill.swift defines navigator.requestMIDIAccess and talks
/// to this object through the "emwmidi" script message handler (with reply).
///
/// JS → Swift (window.webkit.messageHandlers.emwmidi.postMessage, returns a Promise):
///   {op:"open",  t:<frame token>, sysex:Bool}        → {ports:{inputs:[Port], outputs:[Port]}}
///   {op:"send",  t, id:<output port id>, d:<base64>} → true
///   {op:"close", t}                                  → true
///   Port = {id, name, manufacturer, version}; ids are "in-<uid>" / "out-<uid>"
///   (Core MIDI kMIDIPropertyUniqueID). Errors reject the Promise with a message.
///
/// Swift → JS (callAsyncJavaScript in the frame that opened, page world):
///   window.__emwmidi.push(t, {events:[{p:<input port id>, d:<base64 message>}]})
///   window.__emwmidi.push(t, {ports:{inputs:[Port], outputs:[Port]}})   // hot-plug
///   push returns true while that frame's token is alive; false or an error
///   (frame gone, page navigated) drops the subscriber.
///
/// Every inbound event is one whole MIDI message (SysEx reassembled across
/// Core MIDI packets by MidiStreamParser). Only https pages on emwaver.ai and
/// its subdomains may use the bridge.
///
/// Threading: everything here runs on the main thread except the Core MIDI
/// read callback (Core MIDI's own thread) and parsing (parseQueue).
final class MidiBridge: NSObject, WKScriptMessageHandlerWithReply {
    static let shared = MidiBridge()

    weak var webView: WKWebView?

    private struct Port {
        let id: String
        let name: String
        let manufacturer: String
        let version: String
        let endpoint: MIDIEndpointRef

        var json: [String: Any] {
            ["id": id, "name": name, "manufacturer": manufacturer, "version": version]
        }
    }

    /// Passed as the connection refCon of each source so the read callback knows
    /// which port a packet came from. Kept alive forever in `sourceTags`.
    private final class SourceTag {
        let id: String
        init(_ id: String) { self.id = id }
    }

    private var client: MIDIClientRef = 0
    private var inPort: MIDIPortRef = 0
    private var outPort: MIDIPortRef = 0
    private var started = false

    private var inputs: [Port] = []
    private var outputs: [Port] = []
    private var connectedSources: [MIDIEndpointRef: String] = [:]
    private var sourceTags: [String: SourceTag] = [:]

    /// Frames that called requestMIDIAccess, by their JS token.
    private var subscribers: [String: WKFrameInfo] = [:]

    private var pendingEvents: [[String: Any]] = []
    private var flushScheduled = false

    private let parseQueue = DispatchQueue(label: "ai.emwaver.midi.parse", qos: .userInitiated)
    private var parsers: [String: MidiStreamParser] = [:]  // parseQueue only

    private override init() {
        super.init()
    }

    // MARK: - Installation

    /// Adds the polyfill (all frames, document start) and the message handler.
    func install(into controller: WKUserContentController) {
        let source = MidiPolyfill.source(shellVersion: ShellConfig.shortVersion)
        let script = WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: false, in: .page)
        controller.addUserScript(script)
        controller.addScriptMessageHandler(self, contentWorld: .page, name: ShellConfig.midiHandlerName)
    }

    // MARK: - WKScriptMessageHandlerWithReply

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        let origin = message.frameInfo.securityOrigin
        guard origin.`protocol` == "https", ShellConfig.isAppHost(origin.host) else {
            replyHandler(nil, "MIDI is only available to \(ShellConfig.appDomain) pages")
            return
        }
        guard let body = message.body as? [String: Any], let op = body["op"] as? String else {
            replyHandler(nil, "Malformed MIDI bridge message")
            return
        }
        let token = body["t"] as? String

        switch op {
        case "open":
            guard let token, !token.isEmpty else {
                replyHandler(nil, "Missing frame token")
                return
            }
            if let error = start() {
                replyHandler(nil, error)
                return
            }
            subscribers[token] = message.frameInfo
            replyHandler(["ports": portsJSON()], nil)

        case "send":
            guard let id = body["id"] as? String,
                  let b64 = body["d"] as? String,
                  let data = Data(base64Encoded: b64) else {
                replyHandler(nil, "Malformed send")
                return
            }
            guard started, let port = outputs.first(where: { $0.id == id }) else {
                replyHandler(nil, "MIDI output \(id) is not connected")
                return
            }
            let messages: [[UInt8]] = {
                var parser = MidiStreamParser()
                return parser.feed([UInt8](data))
            }()
            guard !messages.isEmpty else {
                replyHandler(nil, "No complete MIDI message to send")
                return
            }
            for m in messages {
                let status = send(m, to: port.endpoint)
                if status != noErr {
                    replyHandler(nil, "MIDISend failed (OSStatus \(status))")
                    return
                }
            }
            replyHandler(true, nil)

        case "close":
            if let token { subscribers.removeValue(forKey: token) }
            replyHandler(true, nil)

        default:
            replyHandler(nil, "Unknown MIDI bridge op \(op)")
        }
    }

    // MARK: - Core MIDI setup

    /// Creates the client and ports once. Must run on the main thread: Core MIDI
    /// delivers setup notifications (hot-plug) on the run loop of the thread that
    /// created the client.
    private func start() -> String? {
        if started { return nil }

        if client == 0 {
            let st = MIDIClientCreate("EMWaver" as CFString, Self.notifyProc, nil, &client)
            guard st == noErr else {
                client = 0
                return "MIDIClientCreate failed (OSStatus \(st))"
            }
        }
        if inPort == 0 {
            let st = MIDIInputPortCreate(client, "EMWaver In" as CFString, Self.readProc, nil, &inPort)
            guard st == noErr else {
                inPort = 0
                return "MIDIInputPortCreate failed (OSStatus \(st))"
            }
        }
        if outPort == 0 {
            let st = MIDIOutputPortCreate(client, "EMWaver Out" as CFString, &outPort)
            guard st == noErr else {
                outPort = 0
                return "MIDIOutputPortCreate failed (OSStatus \(st))"
            }
        }
        started = true
        rescan(notify: false)
        return nil
    }

    /// Re-enumerates endpoints, connects new sources, and tells the pages when
    /// the port list changed.
    private func rescan(notify: Bool) {
        guard started else { return }

        var newInputs: [Port] = []
        for i in 0..<MIDIGetNumberOfSources() {
            if let p = makePort(MIDIGetSource(i), prefix: "in-") { newInputs.append(p) }
        }
        var newOutputs: [Port] = []
        for i in 0..<MIDIGetNumberOfDestinations() {
            if let p = makePort(MIDIGetDestination(i), prefix: "out-") { newOutputs.append(p) }
        }

        // Disconnect sources that went away.
        let live = Set(newInputs.map { $0.endpoint })
        for (endpoint, _) in connectedSources where !live.contains(endpoint) {
            _ = MIDIPortDisconnectSource(inPort, endpoint)
            connectedSources.removeValue(forKey: endpoint)
        }
        // Connect new ones; the refCon tells readProc which port id it is.
        for p in newInputs where connectedSources[p.endpoint] == nil {
            let tag = sourceTags[p.id] ?? SourceTag(p.id)
            sourceTags[p.id] = tag
            let refCon = Unmanaged.passUnretained(tag).toOpaque()
            let st = MIDIPortConnectSource(inPort, p.endpoint, refCon)
            if st == noErr {
                connectedSources[p.endpoint] = p.id
            } else {
                print("EMWaver MIDI: MIDIPortConnectSource(\(p.id)) failed: \(st)")
            }
        }

        let changed = signature(inputs) != signature(newInputs) || signature(outputs) != signature(newOutputs)
        inputs = newInputs
        outputs = newOutputs
        if notify && changed {
            push(["ports": portsJSON()])
        }
    }

    private func signature(_ ports: [Port]) -> [String] {
        ports.map { "\($0.id)|\($0.name)|\($0.endpoint)" }
    }

    private func portsJSON() -> [String: Any] {
        ["inputs": inputs.map { $0.json }, "outputs": outputs.map { $0.json }]
    }

    private func makePort(_ endpoint: MIDIEndpointRef, prefix: String) -> Port? {
        guard endpoint != 0 else { return nil }
        let obj = MIDIObjectRef(endpoint)

        var offline: Int32 = 0
        if MIDIObjectGetIntegerProperty(obj, kMIDIPropertyOffline, &offline) == noErr, offline != 0 {
            return nil
        }

        var uid: Int32 = 0
        let id: String
        if MIDIObjectGetIntegerProperty(obj, kMIDIPropertyUniqueID, &uid) == noErr {
            id = "\(prefix)\(uid)"
        } else {
            id = "\(prefix)ref\(endpoint)"
        }

        let name = stringProperty(obj, kMIDIPropertyDisplayName)
            ?? stringProperty(obj, kMIDIPropertyName)
            ?? "MIDI \(endpoint)"
        let manufacturer = stringProperty(obj, kMIDIPropertyManufacturer) ?? ""
        var driverVersion: Int32 = 0
        let version = MIDIObjectGetIntegerProperty(obj, kMIDIPropertyDriverVersion, &driverVersion) == noErr
            ? String(driverVersion) : ""

        return Port(id: id, name: name, manufacturer: manufacturer, version: version, endpoint: endpoint)
    }

    private func stringProperty(_ obj: MIDIObjectRef, _ key: CFString) -> String? {
        var value: Unmanaged<CFString>?
        guard MIDIObjectGetStringProperty(obj, key, &value) == noErr, let value else { return nil }
        return value.takeRetainedValue() as String
    }

    // MARK: - Send

    /// Sends one whole MIDI message. A long SysEx is split over several packets
    /// of one packet list, which Core MIDI allows for SysEx.
    private func send(_ message: [UInt8], to destination: MIDIEndpointRef) -> OSStatus {
        let chunk = 256
        let capacity = message.count + 1024
        let raw = UnsafeMutableRawPointer.allocate(byteCount: capacity, alignment: MemoryLayout<MIDIPacketList>.alignment)
        defer { raw.deallocate() }
        let list = raw.bindMemory(to: MIDIPacketList.self, capacity: 1)

        var packet: UnsafeMutablePointer<MIDIPacket>? = MIDIPacketListInit(list)
        message.withUnsafeBufferPointer { buf in
            guard let base = buf.baseAddress else { return }
            var offset = 0
            while offset < buf.count, let current = packet {
                let n = min(chunk, buf.count - offset)
                packet = MIDIPacketListAdd(list, capacity, current, 0, n, base + offset)
                offset += n
            }
        }
        guard packet != nil else { return -1 }  // ran out of room in the list
        return MIDISend(outPort, destination, list)
    }

    // MARK: - Receive

    private func ingest(_ chunks: [Data], from portId: String) {
        var parser = parsers[portId] ?? MidiStreamParser()
        var events: [[String: Any]] = []
        for chunk in chunks {
            for m in parser.feed([UInt8](chunk)) {
                events.append(["p": portId, "d": Data(m).base64EncodedString()])
            }
        }
        parsers[portId] = parser
        guard !events.isEmpty else { return }
        DispatchQueue.main.async { self.enqueue(events) }
    }

    /// Batches bursts into one JS call per main-loop turn.
    private func enqueue(_ events: [[String: Any]]) {
        pendingEvents.append(contentsOf: events)
        guard !flushScheduled else { return }
        flushScheduled = true
        DispatchQueue.main.async {
            let batch = self.pendingEvents
            self.pendingEvents = []
            self.flushScheduled = false
            if !batch.isEmpty { self.push(["events": batch]) }
        }
    }

    private func push(_ payload: [String: Any]) {
        guard let webView else { return }
        for (token, frame) in subscribers {
            webView.callAsyncJavaScript(
                "return window.__emwmidi ? window.__emwmidi.push(t, m) : false;",
                arguments: ["t": token, "m": payload],
                in: frame,
                in: .page
            ) { [weak self] result in
                switch result {
                case .success(let value):
                    if (value as? Bool) != true { self?.subscribers.removeValue(forKey: token) }
                case .failure:
                    self?.subscribers.removeValue(forKey: token)
                }
            }
        }
    }

    // MARK: - Core MIDI callbacks

    private static let notifyProc: MIDINotifyProc = { _, _ in
        DispatchQueue.main.async {
            MidiBridge.shared.rescan(notify: true)
        }
    }

    /// Runs on Core MIDI's thread; the packet list is only valid during the call,
    /// so the bytes are copied out before hopping to parseQueue.
    private static let readProc: MIDIReadProc = { packetList, _, srcConnRefCon in
        guard let srcConnRefCon else { return }
        let tag = Unmanaged<SourceTag>.fromOpaque(srcConnRefCon).takeUnretainedValue()
        let chunks = MidiBridge.copyPackets(packetList)
        guard !chunks.isEmpty else { return }
        let bridge = MidiBridge.shared
        let portId = tag.id
        bridge.parseQueue.async {
            bridge.ingest(chunks, from: portId)
        }
    }

    /// Copies every packet's bytes. Reads lengths and data through raw pointers
    /// (never `pointee` of a whole MIDIPacket, whose fixed 256-byte array can
    /// run past the end of the list or truncate a longer packet).
    private static func copyPackets(_ list: UnsafePointer<MIDIPacketList>) -> [Data] {
        let rawList = UnsafeRawPointer(list)
        let count = Int(rawList.loadUnaligned(as: UInt32.self))  // numPackets
        guard count > 0 else { return [] }

        let firstOffset = MemoryLayout<MIDIPacketList>.offset(of: \MIDIPacketList.packet) ?? 4
        let lengthOffset = MemoryLayout<MIDIPacket>.offset(of: \MIDIPacket.length) ?? 8
        let dataOffset = MemoryLayout<MIDIPacket>.offset(of: \MIDIPacket.data) ?? 10

        var out: [Data] = []
        out.reserveCapacity(count)
        var packet = rawList.advanced(by: firstOffset).assumingMemoryBound(to: MIDIPacket.self)
        for i in 0..<count {
            let rawPacket = UnsafeRawPointer(packet)
            let length = Int(rawPacket.loadUnaligned(fromByteOffset: lengthOffset, as: UInt16.self))
            if length > 0 {
                out.append(Data(bytes: rawPacket.advanced(by: dataOffset), count: length))
            }
            if i + 1 < count {
                packet = UnsafePointer(MIDIPacketNext(packet))
            }
        }
        return out
    }
}
