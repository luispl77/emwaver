/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import SwiftUI

struct PacketModeView: View {
    @EnvironmentObject private var bleManager: USBManager

    private enum Modulation: String, CaseIterable, Identifiable {
        case ask = "ASK"
        case gfsK = "GFSK"
        case fsk2 = "2FSK"
        case fsk4 = "4FSK"
        case msk = "MSK"

        var id: String { rawValue }

        var firmwareValue: Int {
            switch self {
            case .fsk2: return 0
            case .gfsK: return 1
            case .ask: return 3
            case .fsk4: return 4
            case .msk: return 7
            }
        }
    }

    @State private var frequencyMHz = "433.92"
    @State private var dataRateBps = "2500"
    @State private var powerDbm = "10"
    @State private var modulation: Modulation = .ask
    @State private var syncWord = "CB 8A"
    @State private var payloadHex = "32 CC CC CB 4D 2D 4A D3 4C AB 4B 15 96 65 99 99 96 9A 5A 95 A6 99 56 96 2B 2C CB 33 33 2D 34 B5 2B 4D 32 AD 28"
    @State private var txDelayMs = "50"

    @State private var statusText = ""
    @State private var statusIsError = false
    @State private var logText = ""
    @State private var isBusy = false

    var body: some View {
        ScrollView {
            VStack(spacing: EMWSpace.cardGap) {
                if !bleManager.isConnected {
                    HStack {
                        Text("Plug the board in to use packet mode.").emwBody()
                            .foregroundStyle(EMWColor.inkDim)
                        Spacer()
                        StatusChip(text: "Idle", tone: .muted)
                    }
                    .emwCard()
                }

                EMWSection(label: "Radio") {
                    HStack(spacing: EMWSpace.sm) {
                        EMWField(label: "Frequency · MHz", text: $frequencyMHz,
                                 placeholder: "433.92", keyboard: .decimalPad)
                        EMWField(label: "Data rate · bps", text: $dataRateBps,
                                 placeholder: "2500", keyboard: .numberPad)
                    }
                    HStack(spacing: EMWSpace.sm) {
                        EMWPickerField(label: "Modulation",
                                       options: Modulation.allCases.map { ($0, $0.rawValue) },
                                       selection: $modulation)
                        EMWField(label: "Power · dBm", text: $powerDbm,
                                 placeholder: "10", keyboard: .numbersAndPunctuation)
                    }
                }

                EMWSection(label: "Packet") {
                    HStack(spacing: EMWSpace.sm) {
                        EMWField(label: "Sync word", text: $syncWord, placeholder: "CB 8A")
                        EMWField(label: "TX delay · ms", text: $txDelayMs,
                                 placeholder: "50", keyboard: .numberPad)
                    }
                    Text("TX payload · hex").emwLabel()
                        .padding(.top, EMWSpace.xs)
                    TextEditor(text: $payloadHex)
                        .font(EMWFont.monoBody)
                        .foregroundStyle(EMWColor.ink)
                        .scrollContentBackground(.hidden)
                        .textInputAutocapitalization(.characters)
                        .autocorrectionDisabled(true)
                        .tint(EMWColor.sky)
                        .padding(EMWSpace.sm)
                        .frame(minHeight: 120)
                        .emwInset(deep: false)
                }

                EMWSection(label: "Mode") {
                    HStack(spacing: EMWSpace.sm) {
                        Button("Init") { Task { await initRadio() } }
                            .buttonStyle(EMWButtonStyle(kind: .plain, expand: true))
                        Button("Start RX") { Task { await startRx() } }
                            .buttonStyle(EMWButtonStyle(expand: true))
                        Button("Poll RX") { Task { await pollRx() } }
                            .buttonStyle(EMWButtonStyle(expand: true))
                    }
                    .disabled(isBusy || !bleManager.isConnected)

                    // The one solid button on this screen.
                    Button("Send TX") { Task { await sendTx() } }
                        .buttonStyle(EMWButtonStyle(kind: .solid, expand: true))
                        .disabled(isBusy || !bleManager.isConnected)
                }

                VStack(alignment: .leading, spacing: EMWSpace.sm) {
                    HStack {
                        Text("Log").emwLabel()
                        Spacer()
                        Button("Clear") { logText = "" }
                            .buttonStyle(EMWButtonStyle(kind: .plain, small: true))
                    }
                    if !statusText.isEmpty {
                        Text(statusText)
                            .font(EMWFont.monoSmall)
                            .foregroundStyle(statusIsError ? EMWColor.danger : EMWColor.sky)
                    }
                    ScrollView {
                        Text(logText.isEmpty ? "—" : logText)
                            .font(EMWFont.terminal)
                            .foregroundStyle(logText.isEmpty ? EMWColor.inkGhost : EMWColor.ink)
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(EMWSpace.md)
                    }
                    .frame(minHeight: 160, maxHeight: 240)
                    .emwInset()
                }
                .emwCard()
            }
            .padding(EMWSpace.gutter)
        }
        .scrollDismissesKeyboard(.interactively)
        .emwScreen("Packet")
        .emwBusy(isBusy)
    }

    // MARK: - Actions

    private func initRadio() async {
        await runBusy("Init") { service in
            try service.initialize()
            try applyConfiguration(service: service)
        }
    }

    private func startRx() async {
        await runBusy("Start RX") { service in
            try applyConfiguration(service: service)
            try service.strobe(0x36) // SIDLE
            try service.strobe(0x3A) // SFRX
            try service.strobe(0x34) // SRX
        }
    }

    private func pollRx() async {
        await runBusy("Poll RX") { service in
            let rxBytes = try service.readReg(0x3B) // RXBYTES
            let count = Int(rxBytes & 0x7F)
            guard count > 0 else {
                appendLog("[RX] No data")
                return
            }
            let data = try service.readBurst(0x3F, len: count) // RXFIFO
            try service.strobe(0x3A) // SFRX
            try service.strobe(0x34) // SRX
            let hex = data.map { String(format: "%02X", $0) }.joined(separator: " ")
            appendLog("[RX] \(hex)")
        }
    }

    private func sendTx() async {
        await runBusy("Send TX") { service in
            try applyConfiguration(service: service)

            let payload = parseHexBytes(payloadHex)
            guard !payload.isEmpty else {
                throw NSError(domain: "PacketMode", code: 1, userInfo: [NSLocalizedDescriptionKey: "Invalid payload hex."])
            }

            try service.writeReg(0x08, value: 0x00) // PKTCTRL0 fixed length
            try service.writeReg(0x06, value: UInt8(payload.count & 0xFF)) // PKTLEN

            try service.strobe(0x36) // SIDLE
            try service.strobe(0x3B) // SFTX
            try service.writeBurst(0x3F, bytes: payload) // TXFIFO
            try service.strobe(0x35) // STX

            let delay = max(0, Int(txDelayMs) ?? 50)
            Thread.sleep(forTimeInterval: Double(delay) / 1000.0)

            try service.strobe(0x36) // SIDLE
            try service.strobe(0x3B) // SFTX
        }
    }

    private func applyConfiguration(service: CC1101Service) throws {
        let freq = Double(frequencyMHz.trimmingCharacters(in: .whitespacesAndNewlines)) ?? 433.92
        let rate = Int(dataRateBps.trimmingCharacters(in: .whitespacesAndNewlines)) ?? 2500
        let power = Int(powerDbm.trimmingCharacters(in: .whitespacesAndNewlines)) ?? 10

        try service.writeReg(0x08, value: 0x00) // PKTCTRL0 fixed length packet mode

        let sync = parseHexBytes(syncWord)
        if sync.count >= 2 {
            try service.writeReg(0x04, value: sync[0]) // SYNC1
            try service.writeReg(0x05, value: sync[1]) // SYNC0
        }

        try service.setFrequencyMHz(freq)
        try service.setDataRate(rate)
        try service.setModulationAndPower(modulation: modulation.firmwareValue, dbm: power)
    }

    private func parseHexBytes(_ input: String) -> [UInt8] {
        let cleaned = input.uppercased().filter { ("0"..."9").contains($0) || ("A"..."F").contains($0) }
        guard cleaned.count % 2 == 0 else { return [] }
        var bytes: [UInt8] = []
        bytes.reserveCapacity(cleaned.count / 2)
        var index = cleaned.startIndex
        while index < cleaned.endIndex {
            let next = cleaned.index(index, offsetBy: 2)
            let byteStr = String(cleaned[index..<next])
            if let value = UInt8(byteStr, radix: 16) {
                bytes.append(value)
            } else {
                return []
            }
            index = next
        }
        return bytes
    }

    private func appendLog(_ line: String) {
        if logText.isEmpty {
            logText = line
        } else {
            logText += "\n" + line
        }
    }

    private func setStatus(_ message: String, isError: Bool) {
        statusText = message
        statusIsError = isError
    }

    private func runBusy(_ label: String, action: @escaping (CC1101Service) throws -> Void) async {
        guard bleManager.isConnected else {
            setStatus("Not connected", isError: true)
            return
        }

        await MainActor.run {
            isBusy = true
            setStatus("\(label)…", isError: false)
        }

        let result: Result<Void, Error> = await withCheckedContinuation { continuation in
            DispatchQueue.global(qos: .userInitiated).async {
                let service = CC1101Service(bleManager: bleManager)
                do {
                    try action(service)
                    continuation.resume(returning: .success(()))
                } catch {
                    continuation.resume(returning: .failure(error))
                }
            }
        }

        await MainActor.run {
            isBusy = false
            switch result {
            case .success:
                setStatus("\(label) complete", isError: false)
                appendLog("[\(label)] OK")
            case .failure(let error):
                setStatus("\(label) failed: \(error.localizedDescription)", isError: true)
                appendLog("[\(label)] ERR: \(error.localizedDescription)")
            }
        }
    }
}

#Preview {
    NavigationStack {
        PacketModeView()
            .environmentObject(USBManager())
    }
}
