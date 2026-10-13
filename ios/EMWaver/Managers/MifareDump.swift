/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import Foundation

/// A MIFARE Classic 1K dump, in the JSON both apps write
/// (docs/rfid-gpio-waver.md, "Dump file"). `blocks` has 64 entries: 32
/// uppercase hex digits, or nil (JSON null) for a block that was not read.
struct MifareDump: Codable, Equatable {
    static let formatName = "emwaver-mifare-1k"

    var format = MifareDump.formatName
    var version = 1
    var name: String
    var uid: String
    var atqa: String
    var sak: String
    var created: Date
    var keyType: String
    var key: String
    var blocks: [String?]

    var blocksRead: Int { blocks.filter { $0 != nil }.count }

    var isValid: Bool {
        format == MifareDump.formatName && blocks.count == MifareLogic.blockCount
    }
}

/// A dump on disk: `Documents/rfid/<id>.json`.
struct SavedDump: Identifiable {
    let id: String
    let url: URL
    var dump: MifareDump
}

/// Everything about a dump that needs no device and no view, so it can be
/// held to the same table on both platforms.
enum MifareLogic {
    static let blockCount = 64
    static let sectorCount = 16
    static let defaultKey = "FFFFFFFFFFFF"

    static func isTrailer(_ block: Int) -> Bool { block % 4 == 3 }

    static func hex(_ bytes: [UInt8]) -> String {
        bytes.map { String(format: "%02X", $0) }.joined()
    }

    /// Exactly `count` bytes from hex digits; spaces are ignored. Nil otherwise.
    static func bytes(fromHex text: String, count: Int) -> [UInt8]? {
        let digits = Array(text.filter { !$0.isWhitespace }.uppercased())
        guard digits.count == count * 2 else { return nil }
        var out: [UInt8] = []
        out.reserveCapacity(count)
        for i in stride(from: 0, to: digits.count, by: 2) {
            guard let byte = UInt8(String(digits[i...i + 1]), radix: 16) else { return nil }
            out.append(byte)
        }
        return out
    }

    /// `08` 1K, `18` 4K (only the first 1K is read), `09` Mini.
    static func typeText(sak: UInt8) -> String {
        switch sak {
        case 0x08: return "MIFARE Classic 1K"
        case 0x18: return "MIFARE Classic 4K (only the first 1K is read)"
        case 0x09: return "MIFARE Mini"
        default: return "Unknown card (SAK \(String(format: "%02X", sak)))"
        }
    }

    /// The firmware's ERR code, as the user reads it. Nil or 0 means the
    /// device sent no code: there is no reader on this board.
    static func errorText(code: UInt8?) -> String {
        switch code {
        case 1: return "No card in the field"
        case 2: return "Communication error"
        case 3: return "UID check failed"
        case 4: return "7- and 10-byte UID cards are not supported"
        case 5: return "Authentication failed (wrong key)"
        case 6: return "The card refused the write"
        default: return "No RFID reader answered"
        }
    }

    /// A trailer reads back with key A as zeros. Put the key that opened the
    /// sector into bytes 0-5 of every trailer that was read, so writing the
    /// dump back cannot lock the user out. Only valid for a key-A read.
    static func fillTrailerKeys(_ blocks: [String?], keyHex: String) -> [String?] {
        var out = blocks
        for b in 0..<out.count where isTrailer(b) {
            if let trailer = out[b], trailer.count == 32 {
                out[b] = keyHex.uppercased() + String(trailer.dropFirst(12))
            }
        }
        return out
    }

    /// Blocks to write, ascending, which puts each sector's trailer after its
    /// data blocks. Unread blocks are always skipped.
    static func writePlan(blocks: [String?], includeBlock0: Bool, includeTrailers: Bool) -> [Int] {
        (0..<min(blocks.count, blockCount)).filter { b in
            blocks[b] != nil && (b != 0 || includeBlock0) && (!isTrailer(b) || includeTrailers)
        }
    }

    /// "52 of 64 blocks read; sectors 3, 7 locked with this key".
    static func readSummary(read: Int, lockedSectors: [Int]) -> String {
        var text = "\(read) of \(blockCount) blocks read"
        if !lockedSectors.isEmpty {
            text += "; sectors \(lockedSectors.map(String.init).joined(separator: ", ")) locked with this key"
        }
        return text
    }

    static func leftFieldText(block: Int) -> String { "The card left the field at block \(block)" }

    /// "Wrote 45 blocks; 2 failed: 8 (Authentication failed (wrong key)), …".
    static func writeSummary(written: Int, failures: [(block: Int, code: UInt8)], leftAt: Int?) -> String {
        var text = "Wrote \(written) blocks"
        if !failures.isEmpty {
            let list = failures.map { "\($0.block) (\(errorText(code: $0.code)))" }.joined(separator: ", ")
            text += "; \(failures.count) failed: \(list)"
        }
        if let leftAt { text += "; the card left the field at block \(leftAt)" }
        return text
    }
}

/// Dumps on disk: one JSON file per dump in the app's Documents directory.
/// The id is the file name, `<UID>-<created as epoch seconds>`.
final class MifareStore {

    private let directory: URL

    init() {
        let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        directory = documents.appendingPathComponent("rfid", isDirectory: true)
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    /// Newest first. Files that are not a 64-block 1K dump are skipped.
    func list() -> [SavedDump] {
        let files = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
        return files
            .filter { $0.pathExtension == "json" }
            .compactMap { url -> SavedDump? in
                guard let data = try? Data(contentsOf: url),
                      let dump = try? Self.decoder().decode(MifareDump.self, from: data),
                      dump.isValid else { return nil }
                return SavedDump(id: url.deletingPathExtension().lastPathComponent, url: url, dump: dump)
            }
            .sorted { $0.dump.created > $1.dump.created }
    }

    @discardableResult
    func save(_ dump: MifareDump) throws -> SavedDump {
        let id = "\(dump.uid)-\(Int(dump.created.timeIntervalSince1970))"
        let url = directory.appendingPathComponent("\(id).json")
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        try encoder.encode(dump).write(to: url, options: .atomic)
        return SavedDump(id: id, url: url, dump: dump)
    }

    func delete(_ saved: SavedDump) {
        try? FileManager.default.removeItem(at: saved.url)
    }

    private static func decoder() -> JSONDecoder {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return decoder
    }
}
