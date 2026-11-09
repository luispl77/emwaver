/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import SwiftUI

/// Remotes: the saved remotes above a grid of keys.
///
/// A key is a {protocol, code} frame or a raw capture, and pressing it renders on
/// device and dispatches an opcode. There is no script behind a key and no
/// network call.
///
/// Keys are square, and a coloured key is a tint: a 12% wash of its hue, a 30%
/// hairline of the same hue, and the hue as the label — the Android
/// `RemoteKeyAdapter.paint()` rule. Digits, navigation and transport stay plain;
/// they are two thirds of a remote, and colouring everything colours nothing.
struct RemotesView: View {
    @EnvironmentObject var bleManager: USBManager

    @State private var store = RemoteStore()

    @State private var remoteNames: [String] = []
    @State private var current: Remote?
    @State private var listOpen = true
    @State private var status: String = ""
    @State private var statusIsError = false
    @State private var showingBrowser = false
    @State private var showingNewRemote = false
    @State private var newRemoteName = ""

    private let columns = Array(repeating: GridItem(.flexible(), spacing: EMWSpace.sm), count: 3)

    var body: some View {
        VStack(spacing: EMWSpace.cardGap) {
            remotesSection
            keysSection
            if !status.isEmpty {
                Text(status)
                    .font(EMWFont.monoSmall)
                    .foregroundStyle(statusIsError ? EMWColor.danger : EMWColor.inkFade)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .padding(EMWSpace.gutter)
        .emwScreen("Remotes")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button("Add a remote") { showingBrowser = true }
                    Button("New remote") { showingNewRemote = true }
                } label: {
                    Image(systemName: "plus")
                        .foregroundStyle(EMWColor.aquaBright)
                }
            }
        }
        .sheet(isPresented: $showingBrowser, onDismiss: refresh) {
            NavigationStack { IrBrowseView(store: store) }
                .preferredColorScheme(.dark)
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
        VStack(alignment: .leading, spacing: EMWSpace.sm) {
            HStack {
                Text("Remote").emwLabel()
                Spacer()
                Text("\(remoteNames.count) saved").emwMeta()
            }

            if remoteNames.isEmpty {
                Text("Browse the built-in catalogue to add your first remote.")
                    .emwBody()
                    .foregroundStyle(EMWColor.inkDim)
                Button("Add a remote") { showingBrowser = true }
                    .buttonStyle(EMWButtonStyle(expand: true))
            } else {
                // The picker: tapping the current name opens and closes the list.
                Button {
                    withAnimation(.easeOut(duration: 0.2)) { listOpen.toggle() }
                } label: {
                    HStack {
                        Text(current?.name ?? "Choose a remote")
                            .emwReadout()
                            .foregroundStyle(current == nil ? EMWColor.inkDim : EMWColor.ink)
                            .lineLimit(1)
                        Spacer()
                        Image("Chevron")
                            .renderingMode(.template)
                            .foregroundStyle(EMWColor.inkFade)
                            .rotationEffect(.degrees(listOpen ? 180 : 0))
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                if listOpen {
                    List {
                        ForEach(remoteNames, id: \.self) { name in
                            Button {
                                open(name)
                                withAnimation(.easeOut(duration: 0.2)) { listOpen = false }
                            } label: {
                                Text(name)
                                    .font(EMWFont.body)
                                    .foregroundStyle(current?.name == name ? EMWColor.sky : EMWColor.ink)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }
                            .listRowBackground(Color.clear)
                            .listRowSeparatorTint(EMWColor.line2)
                            .listRowInsets(EdgeInsets(top: 0, leading: EMWSpace.md,
                                                      bottom: 0, trailing: EMWSpace.md))
                        }
                        .onDelete(perform: deleteRemotes)
                    }
                    .listStyle(.plain)
                    .scrollContentBackground(.hidden)
                    .environment(\.defaultMinListRowHeight, 40)
                    .frame(height: min(CGFloat(remoteNames.count) * 40, 220))
                    .background(RoundedRectangle(cornerRadius: EMWRadius.well, style: .continuous)
                        .fill(EMWColor.well))
                    .clipShape(RoundedRectangle(cornerRadius: EMWRadius.well, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: EMWRadius.well, style: .continuous)
                        .strokeBorder(EMWColor.line, lineWidth: 1))
                }
            }
        }
        .emwCard()
    }

    private var keysSection: some View {
        VStack(alignment: .leading, spacing: EMWSpace.sm) {
            Text(current.map { "Keys · \($0.name)" } ?? "Keys · no remote selected")
                .emwLabel()
                .lineLimit(1)

            ScrollView {
                LazyVGrid(columns: columns, spacing: EMWSpace.sm) {
                    ForEach(current?.buttons ?? []) { key in
                        Button {
                            // On a remote the tap is the only feedback there is
                            // until the appliance responds, so it earns its place.
                            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                            press(key)
                        } label: {
                            KeyCap(key: key)
                        }
                        .buttonStyle(KeyPressStyle())
                    }
                }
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
        listOpen = current == nil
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

    private func show(_ message: String, isError: Bool) {
        status = message
        statusIsError = isError
    }
}

/// One square key. Fill, stroke and label all come from one hue, or from the
/// plain surface when the key has none.
private struct KeyCap: View {
    let key: Remote.Key

    var body: some View {
        let hue = KeyCap.hue(for: key)
        let shape = RoundedRectangle(cornerRadius: EMWRadius.key, style: .continuous)
        Text(key.name)
            .font(EMWFont.displayBold(20))
            .tracking(-0.2)
            .minimumScaleFactor(0.5)
            .lineLimit(2)
            .multilineTextAlignment(.center)
            .foregroundStyle(hue ?? EMWColor.ink)
            .padding(.horizontal, 6)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .aspectRatio(1, contentMode: .fit)
            .background(shape.fill(hue?.opacity(0.12) ?? EMWColor.surface))
            .overlay(shape.strokeBorder(hue?.opacity(0.30) ?? EMWColor.line, lineWidth: 1))
            .overlay(alignment: .topTrailing) {
                // The one marker that carries information: this key is a capture
                // off a real remote rather than a code from the bundle.
                if key.isRaw {
                    Circle()
                        .fill(hue ?? EMWColor.ink)
                        .frame(width: 5, height: 5)
                        .padding(8)
                }
            }
    }

    /// An explicit `Remote.Key.color` wins over the name rule — that is a
    /// decision, not a guess. Otherwise ``IrKeyColor`` classifies the name, per
    /// docs/ir-key-colors.md. The hues match android res/values/colors.xml.
    static func hue(for key: Remote.Key) -> Color? {
        if let chosen = namedHue(key.color) { return chosen }
        switch IrKeyColor.token(for: key.name) {
        case .power, .record: return EMWColor.danger
        case .mute: return EMWColor.copper
        case .volume: return EMWColor.aqua
        case .channel: return EMWColor.sky
        case .confirm: return EMWColor.confirm
        case .teletextRed: return Color(argb: 0xFFFF6B7A)
        case .teletextGreen: return Color(argb: 0xFF4ADE80)
        case .teletextYellow: return Color(argb: 0xFFFACC15)
        case .teletextBlue: return Color(argb: 0xFF5AB8FF)
        case .digit, .navigation, .transport, .neutral: return nil
        }
    }

    private static func namedHue(_ name: String) -> Color? {
        switch name.lowercased() {
        case "red": return EMWColor.danger
        case "green": return EMWColor.confirm
        case "orange": return EMWColor.copper
        case "yellow": return Color(argb: 0xFFFACC15)
        case "blue": return EMWColor.aqua
        case "cyan", "teal": return EMWColor.sky
        case "mint": return EMWColor.confirm
        case "indigo", "purple": return .purple
        case "pink": return .pink
        case "brown": return .brown
        default: return nil
        }
    }
}

/// A quick shrink under the finger — iOS has no ripple.
private struct KeyPressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.96 : 1)
            .opacity(configuration.isPressed ? 0.85 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

