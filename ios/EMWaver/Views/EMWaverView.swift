/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import SwiftUI

#if os(iOS) || os(tvOS) || os(visionOS)
import UIKit
#elseif os(macOS)
import AppKit
#endif

struct EMWaverView: View {
    @EnvironmentObject var bleManager: USBManager

    @State private var shellInput = ""
    @FocusState private var isShellFocused: Bool
    @State private var shellLog: String = ""

    @State private var firmwareVersion = "Unknown"
    @State private var boardName = ""
    @State private var showingSettingsSheet = false

    private static let shellBackground = Color.black
    private static let shellText = Color(red: 0, green: 1, blue: 0) // Green

    private static var platformBackground: Color {
#if os(iOS) || os(tvOS) || os(visionOS)
        return Color(UIColor.systemBackground)
#elseif os(macOS)
        return Color(NSColor.windowBackgroundColor)
#else
        return Color.white
#endif
    }
    
    var body: some View {
        VStack(spacing: 0) {
            connectionRow
                .padding(.vertical, 8)
                .background(Self.platformBackground)
            
            Divider()
            
            shellSection
                .frame(maxHeight: .infinity)
        }
        .background(Self.platformBackground)
        .navigationTitle("EMWaver")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .navigationBarTrailing) {
                Menu {
                    Button("Settings") { showingSettingsSheet = true }
                    Button("Update firmware") { openFlasher() }
                    Button("Clear Shell", role: .destructive) {
                        shellLog = ""
                        bleManager.bufferClear()
                    }
                } label: {
                    Image(systemName: "ellipsis.circle")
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
        .onChange(of: bleManager.isConnected) { connected in
            if !connected {
                firmwareVersion = "Unknown"
                boardName = ""
            } else {
                // Wait a bit for connection to stabilize
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
                    refreshDeviceIdentity()
                }
            }
        }

    }

    private var connectionRow: some View {
        HStack(spacing: 12) {
            Panel {
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Circle()
                            .fill(connectionStatusColor)
                            .frame(width: 8, height: 8)
                        Text(connectionStatusText)
                            .font(.caption)
                            .foregroundColor(.secondary)
                        Spacer()
                    }

                    Button {
                        if bleManager.isConnected {
                            bleManager.disconnect()
                        } else {
                            bleManager.startScan()
                        }
                    } label: {
                        Text(bleManager.isConnected ? "Disconnect" : "Connect")
                            .font(.caption).bold()
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(bleManager.isConnected ? .red : .blue)
                    .controlSize(.small)
                }
            }
            .frame(maxWidth: .infinity)

            Panel {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Firmware")
                        .font(.caption)
                        .foregroundColor(.secondary)

                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(firmwareVersion)
                                .font(.callout).bold()
                                .foregroundColor(firmwareVersion == "Unknown" ? .secondary : .blue)
                                .lineLimit(1)
                                .minimumScaleFactor(0.8)
                            if !boardName.isEmpty {
                                Text(boardName)
                                    .font(.caption2)
                                    .foregroundColor(.secondary)
                                    .lineLimit(1)
                            }
                        }
                        
                        Spacer()
                        
                        Button {
                            firmwareVersion = "Unknown"
                            refreshDeviceIdentity()
                        } label: {
                            Image(systemName: "arrow.clockwise")
                                .font(.caption)
                        }
                        .disabled(!bleManager.isConnected)
                    }
                }
            }
            .frame(maxWidth: .infinity)
        }
        .padding(.horizontal)
    }

    private var shellSection: some View {
        VStack(spacing: 0) {
            // Shell Output
            ScrollViewReader { proxy in
                ScrollView {
                    Text(shellLog)
                        .font(.system(.body, design: .monospaced))
                        .foregroundColor(Self.shellText)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(8)
                        .id("bottom")
                }
                .background(Self.shellBackground)
                .contentShape(Rectangle())
                .onTapGesture { isShellFocused = false }
                .onChange(of: shellLog) { _ in
                    proxy.scrollTo("bottom", anchor: .bottom)
                }
            }
            
            // Shell Input
            HStack(spacing: 0) {
                Text("emw> ")
                    .font(.system(.body, design: .monospaced))
                    .foregroundColor(Self.shellText)
                    .padding(.leading, 8)
                
                TextField("", text: $shellInput)
                    .font(.system(.body, design: .monospaced))
                    .foregroundColor(Self.shellText)
                    .accentColor(Self.shellText)
                    .submitLabel(.send)
                    .onSubmit { sendCommand() }
                    .focused($isShellFocused)
                    .disableAutocorrection(true)
                    .emw_disableAutocapitalization()
                
                Button {
                    sendCommand()
                } label: {
                    Image(systemName: "arrow.up.circle.fill")
                        .font(.title2)
                        .foregroundColor(Self.shellText)
                }
                .padding(.horizontal, 8)
                .disabled(shellInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !bleManager.isConnected)
            }
            .padding(.vertical, 8)
            .background(Self.shellBackground)
            .overlay(
                Rectangle()
                    .frame(height: 1)
                    .foregroundColor(.white.opacity(0.2)),
                alignment: .top
            )
        }
    }

    private var connectionStatusText: String {
        if bleManager.isScanning { return "Scanning..." }
        if bleManager.isConnected { return "Connected" }
        return "Not connected"
    }

    private var connectionStatusColor: Color {
        if bleManager.isScanning { return .orange }
        if bleManager.isConnected { return .green }
        return .red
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
                boardName = EMWaverView.boardLabel(board)
            }
        }
    }

    static func boardLabel(_ slug: String) -> String {
        switch slug {
        case EmwDevice.boardEmwaver: return "EMWaver — 433 MHz + IR"
        case EmwDevice.boardIsm: return "ISM Waver — 433 MHz"
        case EmwDevice.boardInfrared: return "Infrared Waver"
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

    private func asciiString(_ bytes: [UInt8]) -> String {
        let trimmed = bytes.prefix { $0 != 0 }
        let text = String(decoding: trimmed, as: UTF8.self)
        return text.trimmingCharacters(in: .newlines)
    }
}

private struct Panel<Content: View>: View {
    @ViewBuilder var content: Content

    private static var panelBackground: Color {
#if os(iOS) || os(tvOS) || os(visionOS)
        return Color(UIColor.systemBackground)
#elseif os(macOS)
        return Color(NSColor.windowBackgroundColor)
#else
        return Color.white
#endif
    }

    var body: some View {
        content
            .padding(12)
            .background(Self.panelBackground, in: RoundedRectangle(cornerRadius: 12))
            .overlay(
                RoundedRectangle(cornerRadius: 12)
                    .strokeBorder(Color.black.opacity(0.08), lineWidth: 1)
            )
    }
}

private extension View {
    @ViewBuilder
    func emw_disableAutocapitalization() -> some View {
#if os(iOS) || os(tvOS) || os(visionOS)
        if #available(iOS 15.0, tvOS 15.0, *) {
            self.textInputAutocapitalization(.never)
        } else {
            self.autocapitalization(.none)
        }
#else
        self
#endif
    }
}

#Preview {
    NavigationView {
        EMWaverView()
            .environmentObject(USBManager())
    }
}
