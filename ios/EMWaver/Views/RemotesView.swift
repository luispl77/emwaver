/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import SwiftUI

/// Remotes: the list of saved remotes above a grid of keys.
///
/// This is the old buttons screen, with the one change that matters -- a key is
/// a {protocol, code} frame or a raw capture, and pressing it renders on device
/// and dispatches an opcode. There is no script behind a key any more, and no
/// network call either.
///
/// The card look is the original Infrared Waver one, restored from
/// `2b59a4f2^:ios/EMWaver/Views/ButtonsView.swift`: a three-column grid of tall
/// filled tiles, coloured per key, that read as buttons rather than as list
/// rows. Only the appearance came back — the script machinery behind those
/// buttons is gone for good.
struct RemotesView: View {
    @EnvironmentObject var bleManager: USBManager

    @State private var store = RemoteStore()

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
            NavigationView { IrBrowseView(store: store) }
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
                            // The original grid gave a medium impact on press.
                            // On a remote the tap is the only feedback there is
                            // until the appliance responds, so it earns its place.
                            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                            press(key)
                        } label: {
                            Text(key.name)
                                .font(.subheadline.weight(.medium))
                                .lineLimit(2)
                                .multilineTextAlignment(.center)
                                .foregroundColor(Self.tileLabelColor(key))
                                .frame(maxWidth: .infinity)
                                .frame(height: 60)
                                .background(Self.tileColor(key))
                                .cornerRadius(8)
                        }
                        .buttonStyle(.plain)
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

    /// Press: render, then transmit. Rendering is local now, but the transmit
    /// path still talks to USB, so this stays off the main actor.
    private func press(_ key: Remote.Key) {
        guard bleManager.isConnected else {
            show("No device connected", isError: true)
            return
        }
        let usb = bleManager
        Task {
            do {
                try await RemoteTransmitter(usb: usb).press(key)
                await MainActor.run { show("Sent \(key.name)", isError: false) }
            } catch {
                await MainActor.run {
                    show("Could not send \(key.name): \(error.localizedDescription)", isError: true)
                }
            }
        }
    }

    /// The fill for a key.
    ///
    /// An explicit `Remote.Key.color` wins: if someone has coloured a key that
    /// is a decision, and the automatic rule does not overrule it. Everything
    /// else is classified from the name by ``IrKeyColor`` — see
    /// docs/ir-key-colors.md, which Android implements from the same table.
    private static func tileColor(_ key: Remote.Key) -> Color {
        if let chosen = namedColor(key.color) {
            return chosen
        }
        switch IrKeyColor.token(for: key.name) {
        case .power, .record:      return .red
        case .mute:                return .orange
        case .volume:              return .accentColor
        case .channel:             return .accentColor.opacity(0.7)
        case .confirm:             return .green
        case .teletextRed:         return .red
        case .teletextGreen:       return .green
        case .teletextYellow:      return .yellow
        case .teletextBlue:        return .blue
        // Surface, not a colour: these are the majority of a remote, and
        // colouring them too would leave nothing standing out.
        case .digit, .navigation, .transport, .neutral:
            return Color(.secondarySystemFill)
        }
    }

    /// Label colour has to follow the fill, not the theme — white on the yellow
    /// teletext key is unreadable, and the surface fill needs the normal text
    /// colour rather than white.
    private static func tileLabelColor(_ key: Remote.Key) -> Color {
        if namedColor(key.color) != nil { return .white }
        switch IrKeyColor.token(for: key.name) {
        case .teletextYellow:
            return .black
        case .digit, .navigation, .transport, .neutral:
            return .primary
        default:
            return .white
        }
    }

    /// The old grid stored a colour name per key. Only names it understood are
    /// honoured, so an empty or unknown value falls through to the automatic rule.
    private static func namedColor(_ name: String) -> Color? {
        switch name.lowercased() {
        case "red": return .red
        case "orange": return .orange
        case "yellow": return .yellow
        case "green": return .green
        case "mint": return .mint
        case "teal": return .teal
        case "cyan": return .cyan
        case "indigo": return .indigo
        case "purple": return .purple
        case "pink": return .pink
        case "brown": return .brown
        case "gray", "grey": return .gray
        case "black": return .black
        case "blue": return .blue
        default: return nil
        }
    }

    private func show(_ message: String, isError: Bool) {
        status = message
        statusIsError = isError
    }
}
