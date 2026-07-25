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
///   irdb — a {protocol, device, subdevice, function} tuple, rendered to pulses
///          by the IR API at press time.
///   raw  — a captured bitstream, transmitted straight back out.
///
/// The old buttons screen already persisted the protocol tuple alongside the
/// script it generated, so dropping the script field is subtractive: existing
/// remote files still load.
struct Remote: Codable, Identifiable {
    var id: String { name }
    var name: String
    var buttons: [Key] = []

    struct Key: Codable, Identifiable, Hashable {
        var id: String { "\(name)/\(protocolName)/\(function)" }
        var name: String
        var kind: String = Remote.kindIrdb
        var color: String = ""

        // IRDB keys
        var protocolName: String = ""
        var device: Int = -1
        var subdevice: Int = -1
        var function: Int = -1

        // Raw keys: signed microsecond timings (positive = mark, negative = space)
        var timingsUs: [Int] = []
        var carrierHz: Int = 38000

        var isRaw: Bool { kind == Remote.kindRaw }

        private enum CodingKeys: String, CodingKey {
            case name, kind, color
            case protocolName = "protocol"
            case device, subdevice, function, timingsUs, carrierHz
        }

        init(name: String) {
            self.name = name
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            name = (try? c.decode(String.self, forKey: .name)) ?? "key"
            color = (try? c.decode(String.self, forKey: .color)) ?? ""
            protocolName = (try? c.decode(String.self, forKey: .protocolName)) ?? ""
            device = (try? c.decode(Int.self, forKey: .device)) ?? -1
            subdevice = (try? c.decode(Int.self, forKey: .subdevice)) ?? -1
            function = (try? c.decode(Int.self, forKey: .function)) ?? -1
            timingsUs = (try? c.decode([Int].self, forKey: .timingsUs)) ?? []
            carrierHz = (try? c.decode(Int.self, forKey: .carrierHz)) ?? 38000

            // Files written before the pivot have no "kind": infer it. A key
            // with a protocol is an IRDB key; anything else with timings is raw.
            let stored = (try? c.decode(String.self, forKey: .kind)) ?? ""
            kind = stored.isEmpty
                ? (protocolName.isEmpty && !timingsUs.isEmpty ? Remote.kindRaw : Remote.kindIrdb)
                : stored
        }
    }

    static let kindIrdb = "irdb"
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
