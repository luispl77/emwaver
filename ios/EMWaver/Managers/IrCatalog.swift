/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import Foundation

/// The bundled remote database, read from `Resources/ir/`.
///
/// This replaces the IRDB network API. Everything is local: `index.json` is
/// loaded once and is what search runs on, and a shard of keys is read only when
/// a remote is actually opened. That split is the whole reason the format is
/// shaped this way — 14,847 remotes is 1.5 MB of index, but all their keys
/// together are 8 MB, and no screen ever needs all of them.
///
/// Names and protocols are interned: a key on disk is `[nameIdx, code, protoIdx]`
/// and the strings live in tables in the index. Resolving them here means the
/// rest of the app never sees an index.
///
/// Unrenderable keys were stripped when the bundle was generated, so anything
/// this returns can be transmitted — there is no "supported" flag to check.
actor IrCatalog {

    // MARK: - On-disk shapes

    private struct Index: Decodable {
        let version: Int
        let brands: [String]
        let names: [String]
        let protocols: [String]
        let remotes: [Entry]
    }

    private struct Entry: Decodable {
        let b: Int      // brand index, or -1 when the remote has no brand
        let l: String   // label
        let n: Int      // key count
        let s: Int      // shard
        let i: Int      // index within the shard
    }

    /// `[nameIdx, "A05FA25D", protoIdx]` — a triple, not an object.
    private struct StoredKey: Decodable {
        let nameIdx: Int
        let code: String
        let protoIdx: Int

        init(from decoder: Decoder) throws {
            var c = try decoder.unkeyedContainer()
            nameIdx = try c.decode(Int.self)
            code = try c.decode(String.self)
            protoIdx = try c.decode(Int.self)
        }
    }

    // MARK: - What callers see

    /// One remote in the catalog, without its keys.
    struct Listing: Identifiable, Hashable {
        let id: Int          // position in the index, stable for the session
        let brand: String    // "" when unbranded
        let label: String
        let keyCount: Int
        fileprivate let shard: Int
        fileprivate let indexInShard: Int

        /// What the row shows and what search matches on.
        var displayName: String { brand.isEmpty ? label : "\(brand) \(label)" }
    }

    struct Key: Identifiable, Hashable {
        var id: String { "\(name)/\(protocolName)/\(code)" }
        let name: String
        let code: String
        let protocolName: String
    }

    enum CatalogError: LocalizedError {
        case missing(String)

        var errorDescription: String? {
            switch self {
            case let .missing(what):
                return "The remote database is missing from this build (\(what))."
            }
        }
    }

    // MARK: - State

    private var index: Index?
    private var shardCache: [Int: [[StoredKey]]] = [:]

    /// Overrides the bundle lookup with a plain directory. Only the conformance
    /// harness passes this — it is what lets the decoding be exercised against
    /// the real generated assets on a machine with no app bundle.
    private let overrideDirectory: URL?

    init(resourceDirectory: URL? = nil) {
        self.overrideDirectory = resourceDirectory
    }

    /// Where the generated assets live inside the app bundle.
    private static let directory = "ir"

    /// Find a bundled asset whether or not `ir/` survived as a real directory.
    ///
    /// **Both lookups are load-bearing; do not delete the second as redundant.**
    /// Whether `Resources/ir/` reaches the bundle as a subdirectory or is copied
    /// flat into the bundle root depends on how the folder is added in Xcode — a
    /// folder reference keeps the directory, a group flattens it. With
    /// filesystem-synchronised groups that is not something this file can see or
    /// control, and getting it wrong is not a subtle failure: every lookup
    /// returns nil and the app reports the database as missing the first time
    /// anyone opens Remotes.
    ///
    /// Trying both costs one extra call on a path that runs a handful of times
    /// per session, and removes a whole class of "works on my machine".
    private func url(for file: String) throws -> URL {
        if let overrideDirectory {
            return overrideDirectory.appendingPathComponent(file)
        }
        let name = (file as NSString).deletingPathExtension
        let ext = (file as NSString).pathExtension

        if let nested = Bundle.main.url(forResource: name,
                                        withExtension: ext,
                                        subdirectory: Self.directory) {
            return nested
        }
        if let flat = Bundle.main.url(forResource: name, withExtension: ext) {
            return flat
        }
        throw CatalogError.missing(file)
    }

    private func loadedIndex() throws -> Index {
        if let index { return index }
        let decoded = try JSONDecoder().decode(Index.self, from: Data(contentsOf: url(for: "index.json")))
        index = decoded
        return decoded
    }

    // MARK: - Browsing

    /// Every brand that has at least one remote, sorted. Unbranded remotes are
    /// deliberately absent — they are reached by typing, not by browsing, since
    /// there are 8,041 of them and no name to file them under.
    func brands() throws -> [String] {
        let index = try loadedIndex()
        var seen = Set<Int>()
        for remote in index.remotes where remote.b >= 0 {
            seen.insert(remote.b)
        }
        return seen.compactMap { index.brands.indices.contains($0) ? index.brands[$0] : nil }
            .sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }
    }

    /// The remotes for one brand.
    func remotes(brand: String) throws -> [Listing] {
        let index = try loadedIndex()
        guard let brandIdx = index.brands.firstIndex(of: brand) else { return [] }
        return listings(from: index) { $0.b == brandIdx }
    }

    /// Free-text search across brand and label together.
    ///
    /// One field covers both because the alternative is asking someone to know
    /// in advance whether their remote is filed under a brand — and for 8,041 of
    /// them it is not. Matching on `displayName` means "sony" finds the branded
    /// ones and typing a model number finds the rest.
    func search(_ query: String, limit: Int = 200) throws -> [Listing] {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !needle.isEmpty else { return [] }
        let index = try loadedIndex()

        var out: [Listing] = []
        for (position, remote) in index.remotes.enumerated() {
            let brand = remote.b >= 0 && index.brands.indices.contains(remote.b)
                ? index.brands[remote.b] : ""
            let display = brand.isEmpty ? remote.l : "\(brand) \(remote.l)"
            guard display.range(of: needle, options: .caseInsensitive) != nil else { continue }
            out.append(Listing(id: position,
                               brand: brand,
                               label: remote.l,
                               keyCount: remote.n,
                               shard: remote.s,
                               indexInShard: remote.i))
            if out.count >= limit { break }
        }
        return out
    }

    /// The keys of one remote, resolved against the intern tables.
    func keys(for listing: Listing) throws -> [Key] {
        let index = try loadedIndex()
        let shard = try loadedShard(listing.shard)
        guard shard.indices.contains(listing.indexInShard) else { return [] }

        return shard[listing.indexInShard].map { stored in
            Key(name: index.names.indices.contains(stored.nameIdx)
                    ? index.names[stored.nameIdx] : "KEY",
                code: stored.code,
                protocolName: index.protocols.indices.contains(stored.protoIdx)
                    ? index.protocols[stored.protoIdx] : "")
        }
    }

    private func loadedShard(_ shard: Int) throws -> [[StoredKey]] {
        if let cached = shardCache[shard] { return cached }
        let decoded = try JSONDecoder().decode([[StoredKey]].self,
                                               from: Data(contentsOf: url(for: "keys-\(shard).json")))
        shardCache[shard] = decoded
        return decoded
    }

    private func listings(from index: Index, where matches: (Entry) -> Bool) -> [Listing] {
        index.remotes.enumerated().compactMap { position, remote in
            guard matches(remote) else { return nil }
            let brand = remote.b >= 0 && index.brands.indices.contains(remote.b)
                ? index.brands[remote.b] : ""
            return Listing(id: position,
                           brand: brand,
                           label: remote.l,
                           keyCount: remote.n,
                           shard: remote.s,
                           indexInShard: remote.i)
        }
        .sorted { $0.label.localizedCaseInsensitiveCompare($1.label) == .orderedAscending }
    }
}
