/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import SwiftUI

struct SettingsView: View {
    @StateObject private var settingsManager = SettingsManager.shared
    @State private var showingRefreshTimePicker = false
    @State private var showingBufferSizePicker = false
    @Environment(\.openURL) private var openURL
    @AppStorage("sampler_capture_invert") private var invertCaptureDuringRecording = false

    var body: some View {
        List {
            Section {
                Toggle(isOn: $invertCaptureDuringRecording) {
                    SettingText(title: "Invert capture during recording",
                                detail: "Only affects Sampler while recording (0↔1).")
                }
                .tint(EMWColor.aqua)
                .emwRow()

                Button { showingRefreshTimePicker = true } label: {
                    SettingRow(title: "Refresh time",
                               detail: "Select the refresh time interval for the sampler",
                               value: settingsManager.getRefreshTimeDisplay())
                }
                .emwRow()

                Button { showingBufferSizePicker = true } label: {
                    SettingRow(title: "Buffer size limit",
                               detail: "Set maximum buffer size for sampling (each sample is 10µs)",
                               value: settingsManager.getBufferSizeLimitDisplay())
                }
                .emwRow()
            } header: {
                Text("Sampler").emwLabel()
            }

            Section {
                Button {
                    if let url = URL(string: "https://emwaver.ai") {
                        openURL(url)
                    }
                } label: {
                    HStack {
                        SettingText(title: "Help & documentation", detail: "Visit emwaver.ai")
                        Spacer()
                        Image(systemName: "arrow.up.right")
                            .font(.caption)
                            .foregroundStyle(EMWColor.inkFade)
                    }
                }
                .emwRow()

                // Stated rather than linked: it is short, true, and cannot rot the
                // way the hosted policy page did.
                SettingText(title: "Privacy",
                            detail: "Everything stays on this phone. The app has no accounts and no network access — remotes, captured signals and device settings never leave the device.")
                    .emwRow()
            } header: {
                Text("Support & information").emwLabel()
            }
        }
        .emwList("Settings")
        .confirmationDialog(
            "Refresh Time",
            isPresented: $showingRefreshTimePicker,
            titleVisibility: .visible
        ) {
            ForEach(settingsManager.refreshTimeOptions) { option in
                Button(option.display) {
                    settingsManager.updateRefreshTime(option.value)
                }
            }
            Button("Cancel", role: .cancel) { }
        } message: {
            Text("Select the refresh time interval for the sampler")
        }
        .confirmationDialog(
            "Buffer Size Limit",
            isPresented: $showingBufferSizePicker,
            titleVisibility: .visible
        ) {
            ForEach(settingsManager.bufferSizeLimitOptions) { option in
                Button(option.display) {
                    settingsManager.updateBufferSizeLimit(option.value)
                }
            }
            Button("Cancel", role: .cancel) { }
        } message: {
            Text("Set maximum buffer size for sampling")
        }
    }
}

private struct SettingText: View {
    let title: String
    let detail: String

    var body: some View {
        VStack(alignment: .leading, spacing: EMWSpace.xs) {
            Text(title).emwBody()
            Text(detail).emwMeta()
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.vertical, EMWSpace.xs)
    }
}

private struct SettingRow: View {
    let title: String
    let detail: String
    let value: String

    var body: some View {
        HStack(spacing: EMWSpace.md) {
            SettingText(title: title, detail: detail)
            Spacer()
            Text(value)
                .font(EMWFont.monoBody)
                .foregroundStyle(EMWColor.aquaBright)
        }
    }
}

#Preview {
    NavigationStack {
        SettingsView()
    }
}

struct SettingsSheet: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            SettingsView()
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Done") { dismiss() }
                            .foregroundStyle(EMWColor.aquaBright)
                    }
                }
        }
        .preferredColorScheme(.dark)
    }
}
