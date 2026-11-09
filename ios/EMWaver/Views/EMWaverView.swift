/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import SwiftUI
import UIKit

struct EMWaverView: View {
    @EnvironmentObject var bleManager: USBManager

    @State private var shellInput = ""
    @FocusState private var isShellFocused: Bool
    @State private var shellLog: String = ""

    @State private var firmwareVersion = "Unknown"
    @State private var boardName = ""
    @State private var boardSlug = ""
    @State private var showingSettingsSheet = false

    var body: some View {
        ScrollView {
            VStack(spacing: EMWSpace.cardGap) {
                deviceCard
                if bleManager.isConnected && boardSlug == EmwDevice.boardRfid {
                    rfidCard
                }
                terminalCard
            }
            .padding(EMWSpace.gutter)
        }
        .scrollDismissesKeyboard(.interactively)
        .emwScreen("")
        .toolbar {
            // Home shows the wordmark; the other four screens are sections and
            // keep a text title.
            ToolbarItem(placement: .topBarLeading) {
                Image("Wordmark")
                    .resizable()
                    .scaledToFit()
                    .frame(height: 26)
                    .accessibilityLabel("EMWaver")
            }
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button("Settings") { showingSettingsSheet = true }
                    Button("Clear terminal", role: .destructive) {
                        shellLog = ""
                        bleManager.bufferClear()
                    }
                } label: {
                    Image(systemName: "ellipsis")
                        .foregroundStyle(EMWColor.inkDim)
                }
            }
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button("Done") { isShellFocused = false }
            }
        }
        .sheet(isPresented: $showingSettingsSheet) {
            SettingsSheet()
        }
        .onChange(of: bleManager.isConnected) { _, connected in
            if !connected {
                firmwareVersion = "Unknown"
                boardName = ""
                boardSlug = ""
            } else {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
                    refreshDeviceIdentity()
                }
            }
        }
        .task { refreshDeviceIdentity() }
    }

    // MARK: - Device

    private var deviceCard: some View {
        VStack(alignment: .leading, spacing: EMWSpace.sm) {
            HStack {
                Text("Device").emwLabel()
                Spacer()
                StatusChip(text: chipText, tone: chipTone)
            }

            // The board is the one thing on this screen worth reading first, so
            // it always says something — never blank while idle.
            Text(boardHeadline)
                .emwReadout(large: true)
                .lineLimit(1)
                .minimumScaleFactor(0.7)

            HStack(alignment: .firstTextBaseline) {
                Text(detailText).emwMeta()
                Spacer()
                Text(versionText).emwReadout()
            }

            Rectangle().fill(EMWColor.line2).frame(height: 1)
                .padding(.vertical, EMWSpace.xs)

            HStack(spacing: EMWSpace.sm) {
                Button(bleManager.isConnected ? "Disconnect" : "Connect") {
                    if bleManager.isConnected {
                        bleManager.disconnect()
                    } else {
                        bleManager.startScan()
                    }
                }
                .buttonStyle(EMWButtonStyle(kind: bleManager.isConnected ? .plain : .tint, expand: true))

                // Warm: it takes you out of the app and rewrites the device.
                Button("Update firmware", action: openFlasher)
                    .buttonStyle(EMWButtonStyle(kind: .warm, expand: true))
            }

            Text("Updates run at emwaver.ai/flash in Chrome on a computer or an Android phone. An iPhone cannot flash over USB.")
                .emwMeta()
                .fixedSize(horizontal: false, vertical: true)
        }
        .emwCard()
    }

    private var chipText: String {
        if bleManager.isConnected { return "Linked" }
        if bleManager.isScanning { return "Searching" }
        return "Idle"
    }

    private var chipTone: StatusChip.Tone {
        bleManager.isConnected ? .sky : .muted
    }

    private var boardHeadline: String {
        guard bleManager.isConnected else { return "No device" }
        return boardName.isEmpty ? "Identifying…" : boardName
    }

    private var detailText: String {
        bleManager.isConnected ? "USB-MIDI · class compliant" : "plug the board in"
    }

    private var versionText: String {
        bleManager.isConnected && firmwareVersion != "Unknown" ? "v\(firmwareVersion)" : "—"
    }

    // MARK: - RFID

    /// Only an RFID Waver has a reader, so only it gets this card.
    private var rfidCard: some View {
        NavigationLink {
            RfidView()
        } label: {
            HStack {
                VStack(alignment: .leading, spacing: EMWSpace.sm) {
                    Text("RFID").emwLabel()
                    Text("Read and copy cards").emwReadout()
                    Text("MIFARE Classic · 13.56 MHz").emwMeta()
                }
                Spacer()
                Image("Chevron")
                    .renderingMode(.template)
                    .resizable()
                    .frame(width: 14, height: 14)
                    .foregroundStyle(EMWColor.inkFade)
                    .rotationEffect(.degrees(-90))
            }
            .emwCard()
        }
        .buttonStyle(.plain)
    }

    // MARK: - Terminal

    private var terminalCard: some View {
        VStack(alignment: .leading, spacing: EMWSpace.sm) {
            Text("Terminal").emwLabel()

            ScrollViewReader { proxy in
                ScrollView {
                    Text(shellLog.isEmpty ? "Type help for the commands." : shellLog)
                        .font(EMWFont.terminal)
                        .lineSpacing(3)
                        .foregroundStyle(shellLog.isEmpty ? EMWColor.inkGhost : EMWColor.ink)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .textSelection(.enabled)
                        .padding(EMWSpace.md)
                        .id("bottom")
                }
                .frame(height: 280)
                .background(RoundedRectangle(cornerRadius: EMWRadius.well, style: .continuous)
                    .fill(EMWColor.wellDeep))
                .overlay(RoundedRectangle(cornerRadius: EMWRadius.well, style: .continuous)
                    .strokeBorder(EMWColor.line, lineWidth: 1))
                .onChange(of: shellLog) { _, _ in
                    proxy.scrollTo("bottom", anchor: .bottom)
                }
            }

            HStack(spacing: EMWSpace.sm) {
                TextField("", text: $shellInput,
                          prompt: Text("cc1101 rf").foregroundStyle(EMWColor.inkFade))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled(true)
                    .submitLabel(.send)
                    .onSubmit(sendCommand)
                    .focused($isShellFocused)
                    .tint(EMWColor.sky)
                    .emwWell()

                // The one solid button on this screen.
                Button("Run", action: sendCommand)
                    .buttonStyle(.emwSolid)
                    .disabled(shellInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                              || !bleManager.isConnected)
            }
        }
        .emwCard()
    }

    /// The terminal is app-side. The firmware has no command parser any more,
    /// so ``EmwTerminal`` translates a small fixed vocabulary into opcodes and
    /// pretty-prints what comes back. Nothing ASCII crosses the wire.
    private func sendCommand() {
        let trimmed = shellInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, bleManager.isConnected else { return }

        shellInput = ""
        appendShell("emw> \(trimmed)")

        let usb = bleManager
        Task.detached {
            let result = EmwTerminal(device: EmwDevice(usb: usb)).run(trimmed)
            await MainActor.run { appendShell(result) }
        }
    }

    @MainActor
    private func appendShell(_ text: String) {
        guard !text.isEmpty else { return }
        shellLog += shellLog.isEmpty ? text : "\n" + text
    }

    /// Ask the device for its version and board once per connection.
    private func refreshDeviceIdentity() {
        guard bleManager.isConnected, firmwareVersion == "Unknown" else { return }
        let usb = bleManager
        Task.detached {
            let device = EmwDevice(usb: usb)
            let version = (try? device.version()) ?? "Unknown"
            let board = (try? device.board()) ?? ""
            await MainActor.run {
                firmwareVersion = version
                boardSlug = board
                boardName = EMWaverView.boardLabel(board)
            }
        }
    }

    static func boardLabel(_ slug: String) -> String {
        switch slug {
        case EmwDevice.boardEmwaver: return "EMWaver — 433 MHz + IR"
        case EmwDevice.boardIsm: return "ISM Waver — 433 MHz"
        case EmwDevice.boardInfrared: return "Infrared Waver"
        case EmwDevice.boardRfid: return "RFID Waver — 13.56 MHz"
        default: return slug
        }
    }

    /// Flashing happens on the web, not in the app. The STM32F042 has no room
    /// for a bootloader, and iOS cannot drive USB DFU at all — so recovery is a
    /// desktop or Android Chrome job, and this just links out.
    private func openFlasher() {
        if let url = URL(string: "https://emwaver.ai/flash") {
            UIApplication.shared.open(url)
        }
    }
}

#Preview {
    NavigationStack {
        EMWaverView()
            .environmentObject(USBManager())
    }
}
