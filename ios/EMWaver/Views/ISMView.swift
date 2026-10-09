/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import SwiftUI

struct ISMView: View {
    @EnvironmentObject var bleManager: USBManager

    @State private var cc1101Initialized = false

    @State private var registers: [String: String] = [:]
    @State private var rfParams: RfParameters?
    @State private var statusMessage: String = ""

    @State private var showLoading = false
    @State private var loadingCancelled = false
    @State private var loadingProgress: Double = 0.0
    @State private var totalLoadSteps: Int = 0
    @State private var completedLoadSteps: Int = 0
    @State private var currentCommand: String = "Preparing..."

    @State private var editTarget: EditTarget?
    @State private var editValue: String = ""
    @State private var editMode: EditMode = .hex
    @State private var editAllowDecimal: Bool = false

    private enum EditMode {
        case hex
        case number
    }

    private struct EditTarget: Identifiable {
        let id: String
        let title: String
        let kind: Kind

        enum Kind {
            case register(name: String, address: UInt8)
            case paTable(index: Int)
            case rfParam(key: RfParamKey)
        }
    }

    private enum RfParamKey {
        case frequencyMHz
        case dataRate
        case bandwidth
        case deviation
    }

    private struct RfParameters {
        var frequencyMHz: Double
        var dataRate: Int
        var bandwidth: Double
        var deviation: Int
        var modulation: Int
        var txPower: Int
    }

    private static let cc1101PaTableSize = 8
    private static let cc1101PaTableAddr: UInt8 = 0x3E

    private static let cc1101FxtalHz = 26_000_000.0
    private static let cc1101RegFreq2: UInt8 = 0x0D
    private static let cc1101RegFreq1: UInt8 = 0x0E
    private static let cc1101RegFreq0: UInt8 = 0x0F
    private static let cc1101RegMdmcfg4: UInt8 = 0x10
    private static let cc1101RegMdmcfg3: UInt8 = 0x11
    private static let cc1101RegMdmcfg2: UInt8 = 0x12
    private static let cc1101RegDeviatn: UInt8 = 0x15
    private static let cc1101RegFrend0: UInt8 = 0x22

    private static let cc1101Mod2Fsk = 0
    private static let cc1101ModGfsk = 1
    private static let cc1101ModAsk = 3
    private static let cc1101Mod4Fsk = 4
    private static let cc1101ModMsk = 7

    private static let cc1101ModulationOptions: [(label: String, value: Int)] = [
        ("2-FSK", cc1101Mod2Fsk),
        ("GFSK", cc1101ModGfsk),
        ("ASK/OOK", cc1101ModAsk),
        ("4-FSK", cc1101Mod4Fsk),
        ("MSK", cc1101ModMsk),
    ]

    private static let cc1101PowerLevelsDbm = [-30, -20, -15, -10, 0, 5, 7, 10]
    private static let cc1101PowerSetting315Mhz: [UInt8] = [0x12, 0x0D, 0x1C, 0x34, 0x51, 0x85, 0xCB, 0xC2]
    private static let cc1101PowerSetting433Mhz: [UInt8] = [0x12, 0x0E, 0x1D, 0x34, 0x60, 0x84, 0xC8, 0xC0]
    private static let cc1101PowerSetting868Mhz: [UInt8] = [0x03, 0x0F, 0x1E, 0x27, 0x50, 0x81, 0xCB, 0xC2]
    private static let cc1101PowerSetting915Mhz: [UInt8] = [0x03, 0x0E, 0x1E, 0x27, 0x8E, 0xCD, 0xC7, 0xC0]

    private static let cc1101ConfigRegisters: [(name: String, addr: UInt8)] = [
        ("IOCFG2", 0x00),
        ("IOCFG1", 0x01),
        ("IOCFG0", 0x02),
        ("FIFOTHR", 0x03),
        ("SYNC1", 0x04),
        ("SYNC0", 0x05),
        ("PKTLEN", 0x06),
        ("PKTCTRL1", 0x07),
        ("PKTCTRL0", 0x08),
        ("ADDR", 0x09),
        ("CHANNR", 0x0A),
        ("FSCTRL1", 0x0B),
        ("FSCTRL0", 0x0C),
        ("FREQ2", 0x0D),
        ("FREQ1", 0x0E),
        ("FREQ0", 0x0F),
        ("MDMCFG4", 0x10),
        ("MDMCFG3", 0x11),
        ("MDMCFG2", 0x12),
        ("MDMCFG1", 0x13),
        ("MDMCFG0", 0x14),
        ("DEVIATN", 0x15),
        ("MCSM2", 0x16),
        ("MCSM1", 0x17),
        ("MCSM0", 0x18),
        ("FOCCFG", 0x19),
        ("BSCFG", 0x1A),
        ("AGCCTRL2", 0x1B),
        ("AGCCTRL1", 0x1C),
        ("AGCCTRL0", 0x1D),
        ("WOREVT1", 0x1E),
        ("WOREVT0", 0x1F),
        ("WORCTRL", 0x20),
        ("FREND1", 0x21),
        ("FREND0", 0x22),
        ("FSCAL3", 0x23),
        ("FSCAL2", 0x24),
        ("FSCAL1", 0x25),
        ("FSCAL0", 0x26),
        ("RCCTRL1", 0x27),
        ("RCCTRL0", 0x28),
        ("FSTEST", 0x29),
        ("PTEST", 0x2A),
        ("AGCTEST", 0x2B),
        ("TEST2", 0x2C),
        ("TEST1", 0x2D),
        ("TEST0", 0x2E),
    ]

    private static let cc1101StatusRegisters: [(name: String, addr: UInt8)] = [
        ("PARTNUM", 0x30),
        ("VERSION", 0x31),
        ("FREQEST", 0x32),
        ("LQI", 0x33),
        ("RSSI", 0x34),
        ("MARCSTATE", 0x35),
        ("WORTIME1", 0x36),
        ("WORTIME0", 0x37),
        ("PKTSTATUS", 0x38),
        ("VCO_VC_DAC", 0x39),
        ("TXBYTES", 0x3A),
        ("RXBYTES", 0x3B),
        ("RCCTRL1_STATUS", 0x3C),
        ("RCCTRL0_STATUS", 0x3D),
    ]

    var body: some View {
        ScrollView {
            VStack(spacing: EMWSpace.cardGap) {
                radioSection
                presetSection
                keyingSection
                registersSection
            }
            .padding(EMWSpace.gutter)
        }
        .emwScreen("Sub-GHz")
        .sheet(isPresented: $showLoading) {
            LoadingDialogView(
                title: "Initializing CC1101",
                progress: loadingProgress,
                completedSteps: completedLoadSteps,
                totalSteps: max(totalLoadSteps, 1),
                currentCommand: currentCommand,
                onCancel: {
                    loadingCancelled = true
                    showLoading = false
                }
            )
        }
        .sheet(item: $editTarget) { target in
            editSheet(target: target)
        }
        .onAppear {
            statusMessage = bleManager.isConnected ? "" : "Not connected"
        }
    }

    // MARK: - Radio

    /// The state of the modem as readouts, each tappable to edit. There is no
    /// chip picker: there is one radio and it is the CC1101.
    private var radioSection: some View {
        EMWSection(label: "Radio") {
            ReadoutCell(label: "Frequency", unit: "MHz · carrier", large: true,
                        value: rfParams.map { String(format: "%.6f", $0.frequencyMHz) } ?? "—") {
                openEditNumber(title: "Frequency (MHz)", initial: rfParams.map { String(format: "%.6f", $0.frequencyMHz) } ?? "", allowDecimal: true, kind: .rfParam(key: .frequencyMHz))
            }

            LazyVGrid(columns: [GridItem(.flexible(), spacing: EMWSpace.sm),
                                GridItem(.flexible(), spacing: EMWSpace.sm)],
                      spacing: EMWSpace.sm) {
                ReadoutCell(label: "Data rate", unit: "bps",
                            value: rfParams.map { "\($0.dataRate)" } ?? "—") {
                    openEditNumber(title: "Data Rate (bps)", initial: rfParams.map { "\($0.dataRate)" } ?? "", allowDecimal: false, kind: .rfParam(key: .dataRate))
                }
                ReadoutCell(label: "Bandwidth", unit: "kHz",
                            value: rfParams.map { String(format: "%.1f", $0.bandwidth) } ?? "—") {
                    openEditNumber(title: "Bandwidth (kHz)", initial: rfParams.map { String(format: "%.1f", $0.bandwidth) } ?? "", allowDecimal: true, kind: .rfParam(key: .bandwidth))
                }
                ReadoutCell(label: "Deviation", unit: "Hz",
                            value: rfParams.map { "\($0.deviation)" } ?? "—") {
                    openEditNumber(title: "Deviation (Hz)", initial: rfParams.map { "\($0.deviation)" } ?? "", allowDecimal: false, kind: .rfParam(key: .deviation))
                }
            }

            HStack(spacing: EMWSpace.sm) {
                EMWPickerField(label: "Modulation",
                               options: Self.cc1101ModulationOptions.map { ($0.value, $0.label) },
                               selection: modulationBinding)
                EMWPickerField(label: "TX power · dBm",
                               options: Self.cc1101PowerLevelsDbm.map { ($0, "\($0)") },
                               selection: powerBinding)
            }
            .disabled(rfParams == nil)

            Text("TX power updates the PA table — PATABLE[0], and PATABLE[1] for ASK/OOK.")
                .emwMeta()

            if !statusMessage.isEmpty {
                Text(statusMessage)
                    .font(EMWFont.monoSmall)
                    .foregroundStyle(EMWColor.copper)
            }
        }
    }

    private var modulationBinding: Binding<Int> {
        Binding(get: {
            rfParams?.modulation ?? Self.cc1101ModulationOptions.first?.value ?? 0
        }, set: { newValue in
            guard var params = rfParams else { return }
            Task { await setModulationAndPower(modulation: newValue, power: params.txPower) }
            params.modulation = newValue
            rfParams = params
        })
    }

    private var powerBinding: Binding<Int> {
        Binding(get: {
            rfParams?.txPower ?? Self.cc1101PowerLevelsDbm.first ?? 0
        }, set: { newValue in
            guard var params = rfParams else { return }
            Task { await setModulationAndPower(modulation: params.modulation, power: newValue) }
            params.txPower = newValue
            rfParams = params
        })
    }

    // MARK: - Presets and keying

    /// The two presets that matter, one tap away. Each is a single
    /// EMW_CC1101_PRESET opcode: the firmware's apply_ook_43392() is 433.92 MHz
    /// ASK/OOK at 100 kbps and +10 dBm, then SRX or STX. The frequency is part of
    /// the preset, so the app sends none of its own.
    private var presetSection: some View {
        EMWSection(label: "Preset · 433.92 ASK/OOK") {
            HStack(spacing: EMWSpace.sm) {
                Button("Init RX") {
                    Task { await applyOokPreset(EmwDevice.presetOokRx, label: "RX") }
                }
                .buttonStyle(EMWButtonStyle(expand: true))

                Button("Init TX") {
                    Task { await applyOokPreset(EmwDevice.presetOokTx, label: "TX") }
                }
                .buttonStyle(EMWButtonStyle(kind: .warm, expand: true))
            }

            Button("Read all registers", action: loadAll)
                .buttonStyle(EMWButtonStyle(kind: .plain, expand: true))
        }
        .disabled(!bleManager.isConnected)
    }

    /// Manual OOK keying. GDO0 is PA2 and the direction is the firmware's: Init
    /// TX hands the pin to the MCU, Init RX gives it back to the modem. Pressing
    /// these in RX gets an error from the device rather than a driver fight.
    private var keyingSection: some View {
        EMWSection(label: "GDO0 · PA2 — manual keying") {
            HStack(spacing: EMWSpace.sm) {
                Button("Low") { Task { await driveGdo0(false) } }
                    .buttonStyle(EMWButtonStyle(kind: .plain, expand: true))
                Button("High") { Task { await driveGdo0(true) } }
                    .buttonStyle(EMWButtonStyle(kind: .warm, expand: true))
            }
            .disabled(!bleManager.isConnected)

            Text("High transmits the carrier, low is off. Available after Init TX.")
                .emwMeta()
        }
    }

    // MARK: - Registers

    private static let registerColumns = Array(repeating: GridItem(.flexible(), spacing: 6), count: 4)

    private var registersSection: some View {
        EMWSection(label: "Registers") {
            Text("Config").emwMeta()
            registerGrid(names: Self.cc1101ConfigRegisters.map { $0.name })

            Text("Status").emwMeta().padding(.top, EMWSpace.xs)
            registerGrid(names: Self.cc1101StatusRegisters.map { $0.name })

            Text("PA table").emwMeta().padding(.top, EMWSpace.xs)
            LazyVGrid(columns: Self.registerColumns, spacing: 6) {
                ForEach(0..<Self.cc1101PaTableSize, id: \.self) { idx in
                    let name = "PA_TABLE\(idx)"
                    registerCell(name: name, value: registers[name] ?? "--") {
                        editTarget = EditTarget(id: name, title: "Edit \(name)", kind: .paTable(index: idx))
                        editValue = registers[name] ?? ""
                        editMode = .hex
                        editAllowDecimal = false
                    }
                }
            }
        }
    }

    private func registerGrid(names: [String]) -> some View {
        LazyVGrid(columns: Self.registerColumns, spacing: 6) {
            ForEach(names, id: \.self) { name in
                registerCell(name: name, value: registers[name] ?? "--") {
                    guard let addr = (Self.cc1101ConfigRegisters.first { $0.name == name }?.addr) ?? (Self.cc1101StatusRegisters.first { $0.name == name }?.addr) else {
                        return
                    }
                    editTarget = EditTarget(id: name, title: "Edit \(name)", kind: .register(name: name, address: addr))
                    editValue = registers[name] ?? ""
                    editMode = .hex
                    editAllowDecimal = false
                }
            }
        }
    }

    private func registerCell(name: String, value: String, onTap: @escaping () -> Void) -> some View {
        Button(action: onTap) {
            VStack(alignment: .leading, spacing: 2) {
                Text(name)
                    .font(EMWFont.mono(9))
                    .foregroundStyle(EMWColor.inkFade)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                Text(value)
                    .font(EMWFont.monoSemibold(14))
                    .foregroundStyle(value == "--" ? EMWColor.inkGhost : EMWColor.ink)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, EMWSpace.sm)
            .padding(.vertical, 6)
            .emwInset(deep: false)
        }
        .buttonStyle(.plain)
    }

    private func openEditNumber(title: String, initial: String, allowDecimal: Bool, kind: EditTarget.Kind) {
        editTarget = EditTarget(id: title, title: title, kind: kind)
        editValue = initial
        editMode = .number
        editAllowDecimal = allowDecimal
    }

    private func editSheet(target: EditTarget) -> some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: EMWSpace.sm) {
                Text(editMode == .hex ? "Value · hex" : "Value").emwLabel()
                TextField("", text: $editValue)
                    .keyboardType(editMode == .hex ? .asciiCapable : (editAllowDecimal ? .decimalPad : .numberPad))
                    .textInputAutocapitalization(.characters)
                    .autocorrectionDisabled(true)
                    .tint(EMWColor.sky)
                    .emwWell()
                Spacer()
            }
            .padding(EMWSpace.gutter)
            .emwScreen(target.title)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { editTarget = nil }
                        .foregroundStyle(EMWColor.inkDim)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { Task { await applyEdit(target: target) } }
                        .foregroundStyle(EMWColor.aquaBright)
                }
            }
        }
        .presentationDetents([.height(220)])
        .preferredColorScheme(.dark)
    }

    private func applyEdit(target: EditTarget) async {
        let value = editValue.trimmingCharacters(in: .whitespacesAndNewlines)
        if editMode == .hex && !value.isEmpty && !value.allSatisfy({ $0.isHexDigit }) {
            statusMessage = "Invalid hexadecimal value."
            return
        }
        if editMode == .number {
            let ok = editAllowDecimal
                ? value.range(of: #"^[0-9]+(\.[0-9]+)?$"#, options: .regularExpression) != nil
                : value.range(of: #"^[0-9]+$"#, options: .regularExpression) != nil
            if !ok {
                statusMessage = "Invalid number value."
                return
            }
        }

        do {
            let service = try ensureCc1101Service()
            switch target.kind {
            case .register(_, let address):
                let parsed = UInt8(value, radix: 16) ?? 0
                try service.writeReg(address, value: parsed)
                let confirm = try service.readReg(address)
                registers[target.id] = String(format: "%02X", confirm)
            case .paTable(let index):
                let parsed = UInt8(value, radix: 16) ?? 0
                var table = try service.readBurst(Self.cc1101PaTableAddr, len: Self.cc1101PaTableSize)
                guard index >= 0 && index < table.count else { return }
                table[index] = parsed
                try service.writeBurst(Self.cc1101PaTableAddr, bytes: table)
                let verify = try service.readBurst(Self.cc1101PaTableAddr, len: Self.cc1101PaTableSize)
                for idx in 0..<min(verify.count, Self.cc1101PaTableSize) {
                    registers["PA_TABLE\(idx)"] = String(format: "%02X", verify[idx])
                }
            case .rfParam(let key):
                guard var params = rfParams else { return }
                switch key {
                case .frequencyMHz:
                    let freq = Double(value) ?? 0
                    _ = try cc1101SetFrequencyMHz(service: service, frequencyMHz: freq)
                    params.frequencyMHz = try cc1101GetFrequencyMHz(service: service)
                case .dataRate:
                    let rate = Int(value) ?? 0
                    _ = try cc1101SetDataRate(service: service, bitRate: rate)
                    params.dataRate = try cc1101GetDataRate(service: service)
                case .bandwidth:
                    let bw = Double(value) ?? 0
                    _ = try cc1101SetBandwidth(service: service, bandwidthKHz: bw)
                    params.bandwidth = try cc1101GetBandwidthKHz(service: service)
                case .deviation:
                    let dev = Int(value) ?? 0
                    _ = try cc1101SetDeviation(service: service, deviationHz: dev)
                    params.deviation = try cc1101GetDeviation(service: service)
                }
                rfParams = params
            }
            editTarget = nil
        } catch {
            statusMessage = error.localizedDescription
        }
    }

    private func loadAll() {
        guard bleManager.isConnected else {
            statusMessage = "Not connected"
            return
        }

        loadingCancelled = false
        showLoading = true
        loadingProgress = 0
        completedLoadSteps = 0

        totalLoadSteps = Self.cc1101ConfigRegisters.count + Self.cc1101StatusRegisters.count + Self.cc1101PaTableSize + 6

        Task.detached(priority: .userInitiated) {
            do {
                let service = try await ensureCc1101ServiceAsync()

                var completed = 0
                var nextRegisters: [String: String] = [:]

                for reg in Self.cc1101ConfigRegisters {
                    if await MainActor.run(resultType: Bool.self, body: { loadingCancelled }) { return }
                    await MainActor.run { currentCommand = "cc1101 read 0x\(String(format: "%02X", reg.addr))" }
                    let value = try service.readReg(reg.addr)
                    nextRegisters[reg.name] = String(format: "%02X", value)
                    completed += 1
                    await setProgress(completed: completed)
                }

                for reg in Self.cc1101StatusRegisters {
                    if await MainActor.run(resultType: Bool.self, body: { loadingCancelled }) { return }
                    await MainActor.run { currentCommand = "cc1101 read 0x\(String(format: "%02X", reg.addr))" }
                    let value = try service.readReg(reg.addr)
                    nextRegisters[reg.name] = String(format: "%02X", value)
                    completed += 1
                    await setProgress(completed: completed)
                }

                await MainActor.run { currentCommand = "cc1101 read_burst PATABLE" }
                let pa = try service.readBurst(Self.cc1101PaTableAddr, len: Self.cc1101PaTableSize)
                for idx in 0..<min(pa.count, Self.cc1101PaTableSize) {
                    nextRegisters["PA_TABLE\(idx)"] = String(format: "%02X", pa[idx])
                    completed += 1
                    await setProgress(completed: completed)
                }

                await MainActor.run { currentCommand = "Reading RF parameters" }
                let params = try readRfParameters(service: service)
                completed += 6
                await setProgress(completed: completed)

                await MainActor.run {
                    registers = nextRegisters
                    rfParams = params
                    statusMessage = "Settings loaded successfully"
                    showLoading = false
                    currentCommand = "Preparing..."
                }
            } catch {
                await MainActor.run {
                    statusMessage = "Failed to load settings: \(error.localizedDescription)"
                    showLoading = false
                    currentCommand = "Preparing..."
                }
            }
        }
    }

    @MainActor
    private func setProgress(completed: Int) {
        completedLoadSteps = completed
        let total = max(totalLoadSteps, 1)
        loadingProgress = Double(min(completed, total)) / Double(total)
    }

    private func ensureCc1101Service() throws -> CC1101Service {
        if !bleManager.isConnected {
            throw CC1101Service.CC1101Error.notConnected
        }
        let service = CC1101Service(bleManager: bleManager)
        if !cc1101Initialized {
            try service.openDevice()
            cc1101Initialized = true
        }
        return service
    }

    private func ensureCc1101ServiceAsync() async throws -> CC1101Service {
        try await MainActor.run {
            try ensureCc1101Service()
        }
    }

    private func readRfParameters(service: CC1101Service) throws -> RfParameters {
        // One GET_RF opcode returns the whole decoded state; this used to be
        // eleven register reads plus the maths to interpret them.
        let state = try service.radioState()
        return RfParameters(frequencyMHz: Double(state.frequencyHz) / 1e6,
                            dataRate: Int(state.dataRateBps),
                            bandwidth: Double(state.bandwidthKHz),
                            deviation: state.deviationHz,
                            modulation: Int(state.modulation),
                            txPower: state.powerDbm)
    }

    /// The two presets from the old cc1101.emw, one tap each.
    ///
    /// One opcode and nothing else, deliberately: the firmware's
    /// apply_ook_43392() already performs the whole recipe the script's
    /// applyCommonAsk43392_100k() did — reset, defaults, PKTCTRL0 async serial,
    /// GDO config, 433.92 MHz, 100 kbps, ASK/OOK, +10 dBm, then SRX or STX. The
    /// carrier is part of the preset, so this sends no frequency of its own, and
    /// per CLAUDE.md the register maths stays on the device where the two apps
    /// cannot drift from it.
    ///
    /// The script's gpio.mode() calls around these were dismissed here as ESP32
    /// wiring covered by IOCFG0. That was wrong, and it is corrected in firmware
    /// rather than here: IOCFG0 is the CC1101's end of the GDO0 net and says
    /// nothing about PA2's direction on the MCU. The script switched the host pin
    /// to input for RX and to a driven output for TX because both ends can drive
    /// that wire. EMW_CC1101_PRESET now does that on the device, which is also
    /// what makes the manual keying below safe.
    private func applyOokPreset(_ preset: UInt8, label: String) async {
        do {
            let service = try await ensureCc1101ServiceAsync()
            try service.applyPreset(preset)
            await MainActor.run {
                statusMessage = "Init \(label): 433.92 MHz ASK/OOK, 100 kbps"
            }
        } catch {
            await MainActor.run { statusMessage = "Init \(label) failed: \(error.localizedDescription)" }
            return
        }
        // The preset rewrote the registers, so anything on screen is now stale.
        // MainActor.run because this function is not main-actor isolated — the
        // same reason ensureCc1101ServiceAsync wraps its own body — and loadAll
        // mutates @State.
        await MainActor.run { loadAll() }
    }

    /// Key the carrier by hand, the old script's toggleCarrier() as two explicit
    /// buttons rather than one stateful toggle: nothing reads the pin back, so a
    /// toggle would go on lying about the level after a reconnect.
    ///
    /// The level is all the app sends. Whether the MCU may drive PA2 at all is
    /// the firmware's business — Init TX grants it, Init RX takes it back — and
    /// pressing this in RX comes back as a device error, which is the honest
    /// answer rather than two drivers fighting over one wire.
    private func driveGdo0(_ high: Bool) async {
        do {
            let service = try await ensureCc1101ServiceAsync()
            try service.gdo0Drive(high)
            await MainActor.run {
                statusMessage = high ? "GDO0 high — carrier on" : "GDO0 low — carrier off"
            }
        } catch {
            await MainActor.run { statusMessage = "GDO0 refused — run Init TX first" }
        }
    }

    private func setModulationAndPower(modulation: Int, power: Int) async {
        do {
            let service = try await ensureCc1101ServiceAsync()
            let ok = try cc1101SetModulationAndPower(service: service, modulation: modulation, dbm: power)
            if !ok {
                await MainActor.run { statusMessage = "Failed to update modulation/power." }
            }
        } catch {
            await MainActor.run { statusMessage = error.localizedDescription }
        }
    }

    // MARK: - RF parameters
    //
    // Each of these is one opcode. The register arithmetic runs on the device
    // (Core/Src/emw_cc1101.c), so the view no longer carries its own copy of
    // the frequency word, the mantissa/exponent encoders, or the PA tables.

    private func cc1101GetFrequencyMHz(service: CC1101Service) throws -> Double {
        Double(try service.radioState().frequencyHz) / 1e6
    }

    private func cc1101SetFrequencyMHz(service: CC1101Service, frequencyMHz: Double) throws -> Bool {
        try service.setFrequencyMHz(frequencyMHz)
        return true
    }

    private func cc1101GetDataRate(service: CC1101Service) throws -> Int {
        Int(try service.radioState().dataRateBps)
    }

    private func cc1101SetDataRate(service: CC1101Service, bitRate: Int) throws -> Bool {
        guard bitRate > 0 else { return false }
        try service.setDataRate(bitRate)
        return true
    }

    private func cc1101GetBandwidthKHz(service: CC1101Service) throws -> Double {
        Double(try service.radioState().bandwidthKHz)
    }

    private func cc1101SetBandwidth(service: CC1101Service, bandwidthKHz: Double) throws -> Bool {
        guard bandwidthKHz > 0 else { return false }
        try service.setBandwidthKHz(bandwidthKHz)
        return true
    }

    private func cc1101GetDeviation(service: CC1101Service) throws -> Int {
        try service.radioState().deviationHz
    }

    private func cc1101SetDeviation(service: CC1101Service, deviationHz: Int) throws -> Bool {
        guard deviationHz > 0 else { return false }
        try service.setDeviationHz(deviationHz)
        return true
    }

    private func cc1101GetModulation(service: CC1101Service) throws -> Int {
        Int(try service.radioState().modulation)
    }

    private func cc1101GetPowerLevel(service: CC1101Service) throws -> Int {
        try service.radioState().powerDbm
    }

    private func cc1101SetModulationAndPower(service: CC1101Service, modulation: Int, dbm: Int) throws -> Bool {
        try service.setModulationAndPower(modulation: modulation, dbm: dbm)
        return true
    }

}

/// A measured value with its label and unit, tappable to edit.
private struct ReadoutCell: View {
    let label: String
    let unit: String
    var large = false
    let value: String
    let onTap: () -> Void

    var body: some View {
        Button(action: onTap) {
            VStack(alignment: .leading, spacing: EMWSpace.hair) {
                Text(label).emwLabel()
                Text(value)
                    .emwReadout(large: large)
                    .foregroundStyle(value == "—" ? EMWColor.inkFade : EMWColor.ink)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                Text(unit).emwMeta()
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(EMWSpace.sm)
            .background(RoundedRectangle(cornerRadius: EMWRadius.well, style: .continuous)
                .fill(EMWColor.surface))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

