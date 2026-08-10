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
/// The card look is the Infrared Waver one, taken from that app's
/// `item_button.xml` and `ButtonGridAdapter` (cloned at `irwaver/`): a
/// three-column grid of square cards, 8pt corners, a soft elevation shadow, the
/// label centred and large, and corner markers hidden until they apply. The
/// colour is on the card and the label sits on top of it.
///
/// Only the appearance is borrowed. Its data layer is not: that app baked a
/// colour column into imported CSV and froze it at import time, whereas the
/// colour here is computed at display time by ``IrKeyColor``, so it applies to
/// remotes that were saved before the rule existed and to hand-captured ones
/// that never went through an import at all.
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
                    Button("Add a remote") { showingBrowser = true }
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
                Text("Browse the built-in catalogue to add your first remote.")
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
                            ZStack {
                                Text(key.name)
                                    .font(.title3)
                                    .minimumScaleFactor(0.5)
                                    .lineLimit(2)
                                    .multilineTextAlignment(.center)
                                    .foregroundColor(Self.tileLabelColor(key))
                                    .padding(4)
                                    .frame(maxWidth: .infinity, maxHeight: .infinity)

                                // Corner markers stay hidden until they apply, as
                                // the original did — a grid of badges on every
                                // card is noise, and the point of the card is the
                                // label.
                                if key.isRaw {
                                    Image(systemName: "waveform")
                                        .font(.caption)
                                        .foregroundColor(Self.tileLabelColor(key).opacity(0.7))
                                        .padding(6)
                                        .frame(maxWidth: .infinity, maxHeight: .infinity,
                                               alignment: .topTrailing)
                                }
                            }
                            // Square, because the original computed each card's
                            // height from the column width. A 40-key remote reads
                            // as a keypad that way; short wide strips read as a list.
                            .aspectRatio(1, contentMode: .fit)
                            .background(Self.tileColor(key))
                            .cornerRadius(8)
                            .shadow(color: .black.opacity(0.18), radius: 2, y: 2)
                        }
                        .buttonStyle(TilePressStyle())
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

    /// The original card had a Material ripple. There is no ripple on iOS, so
    /// this is the equivalent acknowledgement: a quick shrink under the finger.
    private struct TilePressStyle: ButtonStyle {
        func makeBody(configuration: Configuration) -> some View {
            configuration.label
                .scaleEffect(configuration.isPressed ? 0.96 : 1)
                .opacity(configuration.isPressed ? 0.85 : 1)
                .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
        }
    }

    private func show(_ message: String, isError: Bool) {
        status = message
        statusIsError = isError
    }
}
