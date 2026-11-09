/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import Foundation

/// A remote is a named set of keys.
///
/// A key is one of exactly two kinds, and never a script:
///
///   ir   — a {protocol, code} pair: the real captured frame, rendered to pulses
///          on the device by ``IrProtocol`` at press time.
///   raw  — a captured bitstream, transmitted straight back out.
///
/// The {device, subdevice, function} decomposition is **gone**, not migrated.
/// It was an IRDB abstraction, and IRDB is no longer the source: a code is the
/// frame as captured, so there is nothing to take apart. Keys written in the old
/// shape decode with an empty `code` and simply do not transmit — deliberately,
/// since inventing a frame from a function number is the kind of plausible-wrong
/// waveform the renderer refuses to emit. Raw keys are untouched.
struct Remote: Codable, Identifiable {
    var id: String { name }
    var name: String
    var buttons: [Key] = []

    struct Key: Codable, Identifiable, Hashable {
        var id: String { "\(name)/\(protocolName)/\(code)" }
        var name: String
        var kind: String = Remote.kindIr
        var color: String = ""

        // IR keys: the protocol name and the frame, as stored hex.
        var protocolName: String = ""
        var code: String = ""

        // Raw keys: signed microsecond timings (positive = mark, negative = space)
        var timingsUs: [Int] = []
        var carrierHz: Int = 38000

        var isRaw: Bool { kind == Remote.kindRaw }

        private enum CodingKeys: String, CodingKey {
            case name, kind, color
            case protocolName = "protocol"
            case code, timingsUs, carrierHz
        }

        init(name: String) {
            self.name = name
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            name = (try? c.decode(String.self, forKey: .name)) ?? "key"
            color = (try? c.decode(String.self, forKey: .color)) ?? ""
            protocolName = (try? c.decode(String.self, forKey: .protocolName)) ?? ""
            code = (try? c.decode(String.self, forKey: .code)) ?? ""
            timingsUs = (try? c.decode([Int].self, forKey: .timingsUs)) ?? []
            carrierHz = (try? c.decode(Int.self, forKey: .carrierHz)) ?? 38000

            // Files written before the pivot have no "kind": infer it. A key
            // with a protocol is an IR key; anything else with timings is raw.
            let stored = (try? c.decode(String.self, forKey: .kind)) ?? ""
            let inferred = protocolName.isEmpty && !timingsUs.isEmpty ? Remote.kindRaw : Remote.kindIr
            // "irdb" is the old spelling of the same kind; keys keep working, it
            // is only the tuple inside them that is gone.
            kind = stored.isEmpty ? inferred : (stored == "irdb" ? Remote.kindIr : stored)
        }
    }

    static let kindIr = "ir"
    static let kindRaw = "raw"

    init(name: String) {
        self.name = name
    }
}

/// Remotes on disk: one JSON file per remote in the app's Documents directory,
/// which is where the buttons screen always kept them. Nothing leaves the device.
final class RemoteStore {

    private let directory: URL

    init() {
        let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        directory = documents.appendingPathComponent("remotes", isDirectory: true)
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    func names() -> [String] {
        let files = (try? FileManager.default.contentsOfDirectory(atPath: directory.path)) ?? []
        return files
            .filter { $0.hasSuffix(".json") }
            .map { String($0.dropLast(5)) }
            .sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }
    }

    func load(_ name: String) throws -> Remote {
        let data = try Data(contentsOf: url(for: name))
        return try JSONDecoder().decode(Remote.self, from: data)
    }

    func save(_ remote: Remote) throws {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        try encoder.encode(remote).write(to: url(for: remote.name), options: .atomic)
    }

    func delete(_ name: String) {
        try? FileManager.default.removeItem(at: url(for: name))
    }

    func exists(_ name: String) -> Bool {
        FileManager.default.fileExists(atPath: url(for: name).path)
    }

    /// Remote names come from IRDB and from users, so keep them filesystem-safe.
    private func url(for name: String) -> URL {
        let safe = name
            .replacingOccurrences(of: "[^a-zA-Z0-9 ._-]", with: "_", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
        return directory.appendingPathComponent("\(safe).json")
    }
}
