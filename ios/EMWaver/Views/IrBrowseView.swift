/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import SwiftUI

/// Browse IRDB and import a remote: brand, then device type, then the code
/// file, whose keys become a saved remote.
///
/// One view walking three stages rather than three screens -- the list, the
/// search field, and the back behaviour are identical at every stage.
struct IrBrowseView: View {
    let api: IrApiClient
    let store: RemoteStore

    @Environment(\.presentationMode) private var presentationMode

    private enum Stage {
        case brands, deviceTypes, codeFiles
    }

    @State private var stage: Stage = .brands
    @State private var items: [String] = []
    @State private var search = ""
    @State private var loading = false
    @State private var status = ""

    @State private var brand = ""
    @State private var deviceType = ""

    private var shown: [String] {
        let needle = search.trimmingCharacters(in: .whitespaces).lowercased()
        guard !needle.isEmpty else { return items }
        return items.filter { $0.lowercased().contains(needle) }
    }

    var body: some View {
        VStack(spacing: 0) {
            TextField("Search", text: $search)
                .textFieldStyle(.roundedBorder)
                .autocapitalization(.none)
                .disableAutocorrection(true)
                .padding()

            if loading {
                ProgressView().padding()
                Spacer()
            } else if shown.isEmpty {
                Text(status.isEmpty ? "No results" : status)
                    .foregroundColor(.secondary)
                    .multilineTextAlignment(.center)
                    .padding()
                Spacer()
            } else {
                List(shown, id: \.self) { item in
                    Button(item) { select(item) }
                }
                .listStyle(.plain)
            }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .navigationBarLeading) {
                Button(stage == .brands ? "Close" : "Back", action: back)
            }
        }
        .task { await loadBrands() }
    }

    private var title: String {
        switch stage {
        case .brands: return "Brands"
        case .deviceTypes: return brand
        case .codeFiles: return "\(brand) · \(deviceType)"
        }
    }

    // MARK: - Stages

    private func back() {
        switch stage {
        case .codeFiles:
            Task { await loadDeviceTypes(brand) }
        case .deviceTypes:
            Task { await loadBrands() }
        case .brands:
            presentationMode.wrappedValue.dismiss()
        }
    }

    private func select(_ item: String) {
        switch stage {
        case .brands:
            Task { await loadDeviceTypes(item) }
        case .deviceTypes:
            Task { await loadCodeFiles(item) }
        case .codeFiles:
            Task { await importRemote(item) }
        }
    }

    private func loadBrands() async {
        stage = .brands
        await fetch { try await api.brands() }
    }

    private func loadDeviceTypes(_ selectedBrand: String) async {
        stage = .deviceTypes
        brand = selectedBrand
        await fetch { try await api.deviceTypes(brand: selectedBrand) }
    }

    private func loadCodeFiles(_ selectedType: String) async {
        stage = .codeFiles
        deviceType = selectedType
        await fetch { try await api.codeFiles(brand: brand, deviceType: selectedType) }
    }

    /// IRDB names a code file "device,subdevice" (subdevice may be -1). Import
    /// every key it holds as one remote.
    private func importRemote(_ codeFile: String) async {
        let parts = codeFile.split(separator: ",").map { String($0).trimmingCharacters(in: .whitespaces) }
        let device = parts.first ?? ""
        let subdevice = parts.count > 1 ? parts[1] : ""

        loading = true
        defer { loading = false }

        do {
            let codes = try await api.codes(brand: brand, deviceType: deviceType,
                                            device: device, subdevice: subdevice)
            guard !codes.isEmpty else {
                status = "That remote has no keys"
                return
            }

            var remote = Remote(name: uniqueName("\(brand) \(deviceType)"))
            remote.buttons = codes.map { code in
                var key = Remote.Key(name: code.functionName)
                key.kind = Remote.kindIrdb
                key.protocolName = code.protocolName
                key.device = code.device
                key.subdevice = code.subdevice
                key.function = code.function
                return key
            }
            try store.save(remote)
            presentationMode.wrappedValue.dismiss()
        } catch {
            status = "Import failed: \(error.localizedDescription)"
        }
    }

    private func uniqueName(_ base: String) -> String {
        var name = base
        var suffix = 2
        while store.exists(name) {
            name = "\(base) \(suffix)"
            suffix += 1
        }
        return name
    }

    // MARK: - List plumbing

    private func fetch(_ load: @escaping () async throws -> [String]) async {
        loading = true
        search = ""
        status = ""
        defer { loading = false }
        do {
            items = try await load()
        } catch {
            items = []
            status = "Could not reach the IR service: \(error.localizedDescription)"
        }
    }
}
