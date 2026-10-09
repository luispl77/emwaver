/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import SwiftUI

/// Add keys to a remote from the bundled database.
///
/// Search field and brand list → the remotes for that brand → a preview of the
/// keys → add. Everything is local; there is no IR API any more.
///
/// The search field matches brand and label together on purpose. 8,041 of the
/// 14,847 remotes have no brand at all, so a brand-only list would simply hide
/// more than half the database — typing finds those by their label in the same
/// field, with no mode to switch.
struct IrBrowseView: View {
    let store: RemoteStore

    /// Enough that a broad brand query is usually complete, small enough that a
    /// one-letter query does not build a 14,847-row list on every keystroke.
    private static let searchLimit = 200

    @Environment(\.dismiss) private var dismiss

    @State private var catalog = IrCatalog()

    @State private var query = ""
    @State private var brands: [String] = []
    @State private var results: [IrCatalog.Listing] = []
    /// True when the search hit its cap, so the list is not the whole answer.
    @State private var truncated = false
    @State private var loading = true
    @State private var error: String?

    var body: some View {
        List {
            if let error {
                Section {
                    Text(error).foregroundStyle(EMWColor.danger)
                }
            }

            if query.isEmpty {
                Section("Brands") {
                    if loading {
                        HStack { ProgressView(); Text("Loading database…").emwMeta() }
                            .emwRow()
                    }
                    ForEach(brands, id: \.self) { brand in
                        NavigationLink {
                            BrandRemotesView(catalog: catalog, brand: brand, store: store, onAdded: dismiss.callAsFunction)
                        } label: {
                            Text(brand).emwBody()
                        }
                    }
                    .emwRow()
                }
            } else {
                Section {
                    ForEach(results) { listing in
                        NavigationLink {
                            RemoteKeysView(catalog: catalog, listing: listing, store: store, onAdded: dismiss.callAsFunction)
                        } label: {
                            ListingRow(listing: listing)
                        }
                    }
                    .emwRow()
                } header: {
                    Text(results.isEmpty ? "No matches" : "Results")
                } footer: {
                    // A capped list that does not say so reads as "that is all
                    // there is" — and "sony" alone matches more than the cap.
                    if truncated {
                        Text("Showing the first \(results.count) matches. Keep typing to narrow them.")
                    }
                }
            }
        }
        .searchable(text: $query, prompt: "Search brand or model")
        .emwList("Add a remote")
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Close") { dismiss() }
            }
        }
        .task { await loadBrands() }
        .onChange(of: query) { _, new in
            Task { await runSearch(new) }
        }
    }

    private func loadBrands() async {
        do {
            let list = try await catalog.brands()
            brands = list
            loading = false
        } catch {
            self.error = error.localizedDescription
            loading = false
        }
    }

    private func runSearch(_ text: String) async {
        guard !text.trimmingCharacters(in: .whitespaces).isEmpty else {
            results = []
            truncated = false
            return
        }
        do {
            let found = try await catalog.search(text, limit: Self.searchLimit)
            results = found
            truncated = found.count >= Self.searchLimit
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private struct ListingRow: View {
    let listing: IrCatalog.Listing

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(listing.displayName).emwBody()
            Text("\(listing.keyCount) keys").emwMeta()
        }
    }
}

/// The remotes for one brand.
private struct BrandRemotesView: View {
    let catalog: IrCatalog
    let brand: String
    let store: RemoteStore
    let onAdded: () -> Void

    @State private var listings: [IrCatalog.Listing] = []
    @State private var error: String?

    var body: some View {
        List {
            if let error { Text(error).foregroundStyle(EMWColor.danger) }
            ForEach(listings) { listing in
                NavigationLink {
                    RemoteKeysView(catalog: catalog, listing: listing, store: store, onAdded: onAdded)
                } label: {
                    ListingRow(listing: listing)
                }
            }
            .emwRow()
        }
        .emwList(brand)
        .task {
            do { listings = try await catalog.remotes(brand: brand) }
            catch { self.error = error.localizedDescription }
        }
    }
}

/// Preview a remote's keys, then add it.
///
/// The preview exists because a database remote's label rarely says whether it
/// is the right one — the key names do.
private struct RemoteKeysView: View {
    let catalog: IrCatalog
    let listing: IrCatalog.Listing
    let store: RemoteStore
    let onAdded: () -> Void

    @State private var keys: [IrCatalog.Key] = []
    @State private var error: String?
    @State private var saving = false

    var body: some View {
        List {
            if let error { Text(error).foregroundStyle(EMWColor.danger) }
            Section("Keys") {
                ForEach(keys) { key in
                    HStack {
                        Text(key.name).emwBody()
                        Spacer()
                        Text("\(key.protocolName) \(key.code)").emwMono()
                    }
                }
                .emwRow()
            }
        }
        .emwList(listing.displayName)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button(saving ? "Adding…" : "Add remote") { add() }
                    .disabled(keys.isEmpty || saving)
            }
        }
        .task {
            do { keys = try await catalog.keys(for: listing) }
            catch { self.error = error.localizedDescription }
        }
    }

    private func add() {
        saving = true
        var remote = Remote(name: listing.displayName)
        remote.buttons = keys.map { key in
            var stored = Remote.Key(name: key.name)
            stored.kind = Remote.kindIr
            stored.protocolName = key.protocolName
            stored.code = key.code
            return stored
        }
        do {
            try store.save(remote)
            onAdded()
        } catch {
            self.error = error.localizedDescription
            saving = false
        }
    }
}
