/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import SwiftUI

/// Remotes: the list of saved remotes above a grid of keys.
///
/// This is the old buttons screen, with the one change that matters -- a key is
/// an IRDB code or a raw capture, and pressing it dispatches an opcode. There
/// is no script behind a key any more.
struct RemotesView: View {
    @EnvironmentObject var bleManager: USBManager

    @State private var store = RemoteStore()
    @State private var api = IrApiClient()

    @State private var remoteNames: [String] = []
    @State private var current: Remote?
    @State private var status: String = ""
    @State private var statusIsError = false
    @State private var showingBrowser = false
    @State private var showingNewRemote = false
    @State private var newRemoteName = ""

    /// Three columns, as the original grid had.
    private let columns = Array(repeating: GridItem(.flexible(), spacing: 8), count: 3)

    var body: some View {
        VStack(spacing: 12) {
            remotesSection
            keysSection
            if !status.isEmpty {
                Text(status)
                    .font(.footnote)
                    .foregroundColor(statusIsError ? .red : .secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .padding()
        .navigationTitle("Remotes")
        .toolbar {
            ToolbarItem(placement: .navigationBarTrailing) {
                Menu {
                    Button("Import from IRDB") { showingBrowser = true }
                    Button("New remote") { showingNewRemote = true }
                } label: {
                    Image(systemName: "ellipsis.circle")
                }
            }
        }
        .sheet(isPresented: $showingBrowser, onDismiss: refresh) {
            NavigationView { IrBrowseView(api: api, store: store) }
        }
        .alert("New remote", isPresented: $showingNewRemote) {
            TextField("Remote name", text: $newRemoteName)
            Button("Create", action: createRemote)
            Button("Cancel", role: .cancel) { newRemoteName = "" }
        }
        .onAppear(perform: refresh)
    }

    // MARK: - Sections

    private var remotesSection: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Available Remotes (\(remoteNames.count))")
                .font(.subheadline)
                .foregroundColor(.secondary)

            if remoteNames.isEmpty {
                Text("Import a remote from IRDB to get started.")
                    .font(.footnote)
                    .foregroundColor(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.vertical, 8)
            } else {
                List {
                    ForEach(remoteNames, id: \.self) { name in
                        Button(name) { open(name) }
                            .foregroundColor(current?.name == name ? .accentColor : .primary)
                    }
                    .onDelete(perform: deleteRemotes)
                }
                .listStyle(.plain)
                // A quarter of the screen, matching the original layout.
                .frame(height: UIScreen.main.bounds.height * 0.25)
            }
        }
    }

    private var keysSection: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Button Grid [\(current?.name ?? "No remote selected")]")
                .font(.headline)
                .foregroundColor(.accentColor)
                .lineLimit(1)

            ScrollView {
                LazyVGrid(columns: columns, spacing: 8) {
                    ForEach(current?.buttons ?? []) { key in
                        Button {
                            press(key)
                        } label: {
                            Text(key.name)
                                .font(.footnote)
                                .lineLimit(1)
                                .frame(maxWidth: .infinity, minHeight: 44)
                        }
                        .buttonStyle(.bordered)
                    }
                }
                .padding(.vertical, 8)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    // MARK: - Actions

    private func refresh() {
        remoteNames = store.names()
        if let name = current?.name, store.exists(name) {
            open(name)
        } else if current != nil {
            current = nil
        }
    }

    private func open(_ name: String) {
        do {
            current = try store.load(name)
        } catch {
            show("Could not open \(name): \(error.localizedDescription)", isError: true)
        }
    }

    private func createRemote() {
        let name = newRemoteName.trimmingCharacters(in: .whitespaces)
        newRemoteName = ""
        guard !name.isEmpty else {
            show("A remote needs a name", isError: true)
            return
        }
        do {
            try store.save(Remote(name: name))
            refresh()
            open(name)
        } catch {
            show("Could not create: \(error.localizedDescription)", isError: true)
        }
    }

    private func deleteRemotes(at offsets: IndexSet) {
        for index in offsets {
            let name = remoteNames[index]
            store.delete(name)
            if current?.name == name { current = nil }
        }
        refresh()
    }

    /// Press: render if needed, then transmit. An IRDB key's first press is a
    /// network round trip, so this stays off the main actor.
    private func press(_ key: Remote.Key) {
        guard bleManager.isConnected else {
            show("No device connected", isError: true)
            return
        }
        let usb = bleManager
        let client = api
        Task {
            do {
                try await RemoteTransmitter(usb: usb, api: client).press(key)
                await MainActor.run { show("Sent \(key.name)", isError: false) }
            } catch {
                await MainActor.run {
                    show("Could not send \(key.name): \(error.localizedDescription)", isError: true)
                }
            }
        }
    }

    private func show(_ message: String, isError: Bool) {
        status = message
        statusIsError = isError
    }
}
