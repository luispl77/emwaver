/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import SwiftUI
import DGCharts
import UniformTypeIdentifiers

extension UTType {
    static var rawSignal: UTType {
        UTType(filenameExtension: "raw") ?? .data
    }
}

struct SignalDocument: FileDocument {
    static var readableContentTypes: [UTType] { [.rawSignal, .data] }
    var data: Data

    init(_ data: Data) {
        self.data = data
    }

    init(configuration: ReadConfiguration) throws {
        data = configuration.file.regularFileContents ?? Data()
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: data)
    }
}

struct LineChartViewController: UIViewControllerRepresentable {
    var entries: [ChartDataEntry]
    var onChartScale: ((Float, Float) -> Void)?
    var onChartTranslate: ((Float, Float) -> Void)?
    var onChartCreated: ((LineChartView) -> Void)?
    var onInteractionChanged: ((Bool) -> Void)?

    func makeCoordinator() -> Coordinator {
        Coordinator(self)
    }

    func makeUIViewController(context: Context) -> UIViewController {
        let controller = UIViewController()
        let chartView = LineChartView()
        chartView.translatesAutoresizingMaskIntoConstraints = false
        chartView.chartDescription.enabled = false
        chartView.legend.enabled = true
        chartView.leftAxis.axisMinimum = -128
        chartView.leftAxis.axisMaximum = 384
        chartView.rightAxis.enabled = false
        chartView.xAxis.labelPosition = .bottom

        // A scope, not a chart: faint graticule, dim numbers, transparent so the
        // well behind it is the only surface.
        let axisText = UIColor(EMWColor.inkFade)
        let axisLine = UIColor(EMWColor.line)
        let grid = UIColor(EMWColor.line2)
        let axisFont = UIFont(name: "IBMPlexMono-Regular", size: 9) ?? .monospacedSystemFont(ofSize: 9, weight: .regular)
        chartView.backgroundColor = .clear
        chartView.noDataTextColor = axisText
        chartView.noDataFont = axisFont
        chartView.legend.textColor = axisText
        chartView.legend.font = axisFont
        for axis in [chartView.xAxis, chartView.leftAxis] as [AxisBase] {
            axis.labelTextColor = axisText
            axis.labelFont = axisFont
            axis.axisLineColor = axisLine
            axis.gridColor = grid
        }
        chartView.leftAxis.zeroLineColor = axisLine
        chartView.dragEnabled = true
        chartView.pinchZoomEnabled = true
        chartView.dragDecelerationEnabled = false
        chartView.doubleTapToZoomEnabled = false
        chartView.drawGridBackgroundEnabled = false
        chartView.scaleYEnabled = false
        chartView.scaleXEnabled = true
        chartView.highlightPerTapEnabled = false
        chartView.maxVisibleCount = 0
        chartView.autoScaleMinMaxEnabled = false
        chartView.delegate = context.coordinator

        controller.view.addSubview(chartView)
        NSLayoutConstraint.activate([
            chartView.topAnchor.constraint(equalTo: controller.view.topAnchor),
            chartView.leadingAnchor.constraint(equalTo: controller.view.leadingAnchor),
            chartView.trailingAnchor.constraint(equalTo: controller.view.trailingAnchor),
            chartView.bottomAnchor.constraint(equalTo: controller.view.bottomAnchor)
        ])

        chartView.gestureRecognizers?
            .filter { $0 is UIPanGestureRecognizer || $0 is UIPinchGestureRecognizer }
            .forEach { gesture in
                gesture.delegate = context.coordinator
                gesture.addTarget(context.coordinator, action: #selector(Coordinator.gestureStateChanged(_:)))
            }

        context.coordinator.chartView = chartView
        onChartCreated?(chartView)
        updateChartData(chartView: chartView)
        return controller
    }

    func updateUIViewController(_ uiViewController: UIViewController, context: Context) {
        if let chartView = context.coordinator.chartView {
            updateChartData(chartView: chartView)
        }
    }

    class Coordinator: NSObject, ChartViewDelegate, UIGestureRecognizerDelegate {
        let parent: LineChartViewController
        weak var chartView: LineChartView?
        private var currentZoomLevel: Float = 1.0
        private var previousRangeStart: Float = 0
        private var previousRangeEnd: Float = 0
        private var lastInteracting: Bool = false

        init(_ parent: LineChartViewController) {
            self.parent = parent
        }

        @objc func gestureStateChanged(_ gesture: UIGestureRecognizer) {
            switch gesture.state {
            case .began, .changed:
                setInteracting(true)
            case .ended, .cancelled, .failed:
                setInteracting(false)
            default:
                break
            }
        }

        private func setInteracting(_ interacting: Bool) {
            guard lastInteracting != interacting else { return }
            lastInteracting = interacting
            parent.onInteractionChanged?(interacting)
        }

        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
            // Prevent the enclosing SwiftUI `ScrollView` from scrolling while the chart is being panned/zoomed.
            // DGCharts installs its own pan recognizer; if we allow simultaneous recognition with the ScrollView's
            // pan recognizer, the entire view scrolls while the user tries to drag/zoom the chart.
            if otherGestureRecognizer.view is UIScrollView || gestureRecognizer.view is UIScrollView {
                return false
            }
            guard let chartView else { return false }
            if let otherView = otherGestureRecognizer.view, otherView.isDescendant(of: chartView) {
                return gestureRecognizer is UIPanGestureRecognizer && otherGestureRecognizer is UIPanGestureRecognizer
            }
            return false
        }

        func chartScaled(_ chartView: ChartViewBase, scaleX: CGFloat, scaleY: CGFloat) {
            guard let view = chartView as? LineChartView else { return }
            let newZoom = Float(view.scaleX)
            if abs(newZoom - currentZoomLevel) >= (newZoom / 10) {
                currentZoomLevel = newZoom
                parent.onChartScale?(newZoom, Float(scaleY))
            }
        }

        func chartTranslated(_ chartView: ChartViewBase, dX: CGFloat, dY: CGFloat) {
            guard let view = chartView as? LineChartView else { return }
            let rangeStart = Float(view.lowestVisibleX)
            let rangeEnd = Float(view.highestVisibleX)
            let span = rangeEnd - rangeStart
            let threshold = span / 100

            if (rangeStart <= 0 && dX > 0) || (rangeEnd >= Float(view.xAxis.axisMaximum) && dX < 0) {
                return
            }

            if (abs(rangeStart - previousRangeStart) > threshold || abs(rangeEnd - previousRangeEnd) > threshold) && span >= 10 {
                previousRangeStart = rangeStart
                previousRangeEnd = rangeEnd
                parent.onChartTranslate?(Float(dX), Float(dY))
            }
        }
    }

    private func updateChartData(chartView: LineChartView) {
        let dataSet = LineChartDataSet(entries: entries, label: "Demodulator")
        dataSet.drawCirclesEnabled = false
        dataSet.drawValuesEnabled = false
        dataSet.setColor(UIColor(EMWColor.aqua))
        dataSet.highlightColor = UIColor(EMWColor.aquaBright)
        dataSet.lineWidth = 2
        dataSet.mode = .linear

        chartView.data = LineChartData(dataSet: dataSet)
        chartView.notifyDataSetChanged()
    }
}

struct SamplerView: View {
    @EnvironmentObject var bleManager: USBManager
    @StateObject private var viewModel = SamplerViewModel()

    @State private var selectedPinIndex = 0 // STM32 encoded pin 0 == A0 (PA0)
    @State private var selectedSignalIndex = 0
    @State private var isRecording = false
    @AppStorage("sampler_capture_invert") private var invertCaptureDuringRecording = false
    @AppStorage("sampler_tx_pwm_enabled") private var pwmEnabled = false
    @AppStorage("sampler_tx_pwm_freq_hz") private var pwmFreqHz = 38000
    @AppStorage("sampler_tx_pwm_duty_percent") private var pwmDutyPercent = 50
    @State private var pwmFreqText = ""
    @State private var pwmDutyText = ""

    enum FocusField: Hashable {
        case pwmFreq
    }

    @FocusState private var focusedField: FocusField?

    @State private var chartEntries: [ChartDataEntry] = []
    @State private var chartView: LineChartView?
    @State private var chartMinX: Double = 0
    @State private var chartMaxX: Double = 10000
    @State private var isChartInteracting = false
    @State private var lastBufferSize: Int = -1
    @State private var refreshTimer: Timer?
    @State private var isSchedulerRunning = false

    @State private var showingFileImporter = false
    @State private var showingFileExporter = false
    @State private var showingExportDialog = false
    @State private var showingSettingsSheet = false
    @State private var exportFileName = "signal.raw"
    @State private var namePrompt: NamePrompt?
    @State private var showingDeleteConfirmation = false
    @State private var showingRenameDialog = false
    @State private var renameText = ""


    // STM32-only: match Android's Sampler spinner labels.
    // Encoded pin format (used by firmware): A0..A15 (PA0..PA15) => 0..15, B0..B15 (PB0..PB15) => 16..31.
    private let pins: [String] = [
        "A0 (IR_RX)",
        "A1 (IR_TX)",
        "A2 (GDO0)",
        "A3 (GDO2)",
        "A4 (NSS)",
        "A5 (SCK)",
        "A6 (MISO)",
        "A7 (MOSI)",
        "A13 (SWCLK)",
        "A14 (SWDIO)",
        "B6 (UART TX / I2C SCL)",
        "B7 (UART RX / I2C SDA)"
    ]

    /// Sampler tick in microseconds — the wire value carried by EMW_SAMPLE_START
    /// and EMW_TRANSMIT_START. Must equal SamplerFragment's `final int tickUs = 5`
    /// on Android: a capture taken by one app at a different tick replays wrong on
    /// the other, and the timings are the thing both apps are pinned to.
    private static let tickUs: UInt8 = 5

    /// Retransmit is limited to A0–A3, matching Android's guard. The higher pins
    /// in `pins` are capture-only.
    private static let maxTransmitPin: UInt8 = 3

    var body: some View {
        ScrollView {
            VStack(spacing: EMWSpace.cardGap) {
                captureSection
                transportSection
                sourceSection
                carrierSection
                signalSection
            }
            .padding(EMWSpace.gutter)
        }
        .scrollDisabled(isChartInteracting)
        .scrollDismissesKeyboard(.interactively)
        .emwScreen("Sampler")
        .toolbar { toolbarContent }
        .onAppear { 
            handleAppear()
            viewModel.refreshSignalList()
            loadLastSelectedSignal()
            syncPwmTextIfNeeded()
        }
        .onChange(of: bleManager.isConnected) { handleConnectionChange($0) }
        .onChange(of: invertCaptureDuringRecording) { _ in
            syncInvertCaptureIfRecording()
        }
        .onDisappear { stopScheduler() }
        .onChange(of: selectedSignalIndex) { newValue in
            handleSignalSelection(index: newValue)
        }
        .onChange(of: viewModel.signalNames) { _ in
            // Update picker selection when signal list changes
            if let currentName = viewModel.currentSignalName,
               let index = viewModel.signalNames.firstIndex(of: currentName) {
                if selectedSignalIndex != index + 1 {
                    selectedSignalIndex = index + 1
                }
            } else if viewModel.signalNames.isEmpty && selectedSignalIndex != 0 {
                selectedSignalIndex = 0
            }
        }
        .alert(item: $viewModel.notice) { notice in
            Alert(title: Text(notice.title), message: Text(notice.message), dismissButton: .default(Text("OK")))
        }
        .sheet(isPresented: $showingSettingsSheet) {
            SettingsSheet()
        }
        .sheet(item: $namePrompt) { prompt in
            NamePromptSheet(prompt: prompt) { value in
                handleNamePrompt(prompt: prompt, value: value)
            } onCancel: {
                namePrompt = nil
            }
        }
        .confirmationDialog("Delete signal?", isPresented: $showingDeleteConfirmation, titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                performDelete()
            }
            Button("Cancel", role: .cancel) {
                showingDeleteConfirmation = false
            }
        }
        .fileImporter(
            isPresented: $showingFileImporter,
            allowedContentTypes: [.rawSignal, .data],
            allowsMultipleSelection: false
        ) { result in
            if case let .success(urls) = result, let url = urls.first {
                importSignal(from: url)
            } else if case let .failure(error) = result {
                showToast("Error importing file: \(error.localizedDescription)")
            }
        }
        .fileExporter(
            isPresented: $showingFileExporter,
            document: SignalDocument(bleManager.getBuffer()),
            contentType: .rawSignal,
            defaultFilename: exportFileName
        ) { result in
            switch result {
            case .success:
                showToast("Signal exported successfully")
            case let .failure(error):
                showToast("Error exporting signal: \(error.localizedDescription)")
            }
        }
        .alert("Export Signal", isPresented: $showingExportDialog) {
            TextField("Filename", text: $exportFileName)
                .submitLabel(.done)
                .autocapitalization(.none)
                .disableAutocorrection(true)
            Button("Cancel", role: .cancel) {}
            Button("Export") {
                if !exportFileName.lowercased().hasSuffix(".raw") {
                    exportFileName += ".raw"
                }
                showingFileExporter = true
            }
        } message: {
            Text("Enter a name for the signal file.")
        }
    }

    private var bufferBytes: Int { bleManager.getBuffer().count }

    private var captureSection: some View {
        VStack(alignment: .leading, spacing: EMWSpace.sm) {
            HStack {
                Text("Capture").emwLabel()
                Spacer()
                if isRecording {
                    StatusChip(text: "REC", tone: .danger)
                } else {
                    StatusChip(text: bleManager.isConnected ? "Linked" : "No device",
                               tone: bleManager.isConnected ? .sky : .muted)
                }
            }

            LineChartViewController(
                entries: chartEntries,
                onChartScale: { _, _ in chartGestured() },
                onChartTranslate: { _, _ in chartGestured() },
                onChartCreated: { view in
                    chartView = view
                    view.xAxis.axisMinimum = chartMinX
                    view.xAxis.axisMaximum = chartMaxX
                    refreshChart(force: true)
                },
                onInteractionChanged: { interacting in
                    isChartInteracting = interacting
                }
            )
            .frame(height: 260)
            .padding(EMWSpace.xs)
            .emwInset()

            Text("\(bufferBytes) B · \(bufferBytes * 8) samples · \(Self.tickUs) µs tick")
                .emwMeta()
                .lineLimit(1)
                .textSelection(.enabled)
        }
        .emwCard()
    }

    // Record is the one solid button on the screen; while recording it becomes Stop.
    private var transportSection: some View {
        Button {
            isRecording ? stopRecording() : startRecording()
        } label: {
            Label(isRecording ? "Stop" : "Record",
                  systemImage: isRecording ? "stop.fill" : "record.circle")
        }
        .buttonStyle(EMWButtonStyle(kind: isRecording ? .danger : .solid, expand: true))
    }

    // "Pin": the board has no GPIO headers, and the firmware takes a pin.
    private var sourceSection: some View {
        EMWSection(label: "Source") {
            EMWPickerField(label: "Pin",
                           options: pins.indices.map { ($0, pins[$0]) },
                           selection: $selectedPinIndex)

            Button {
                retransmitSignal()
            } label: {
                Label("Retransmit", systemImage: "arrow.up.circle")
            }
            .buttonStyle(EMWButtonStyle(expand: true))
            .disabled(bufferBytes == 0)
            .padding(.top, EMWSpace.xs)
        }
    }

    private var carrierSection: some View {
        EMWSection(label: "Carrier") {
            Toggle(isOn: $pwmEnabled) {
                Text("PWM carrier (IR)").emwBody()
            }
            .tint(EMWColor.aqua)
            .onChange(of: pwmEnabled) { _ in
                syncPwmTextIfNeeded()
            }

            if pwmEnabled {
                HStack(alignment: .top, spacing: EMWSpace.sm) {
                    VStack(alignment: .leading, spacing: EMWSpace.xs) {
                        Text("Freq · Hz").emwLabel()
                        TextField("", text: $pwmFreqText,
                                  prompt: Text("38000").foregroundStyle(EMWColor.inkFade))
                            .keyboardType(.numberPad)
                            .focused($focusedField, equals: .pwmFreq)
                            .tint(EMWColor.sky)
                            .emwWell()
                            .onChange(of: pwmFreqText) { newValue in
                                if let value = parsePwmInt(newValue) {
                                    pwmFreqHz = value
                                }
                            }
                    }
                    VStack(alignment: .leading, spacing: EMWSpace.xs) {
                        Text("Duty · %").emwLabel()
                        EMWSegmented(options: [(50, "50"), (100, "100")], selection: $pwmDutyPercent)
                            .frame(minHeight: EMWSize.well)
                            .onChange(of: pwmDutyPercent) { newValue in
                                if newValue != 50 && newValue != 100 {
                                    pwmDutyPercent = 100
                                }
                                pwmDutyText = String(pwmDutyPercent)
                            }
                    }
                }
                .padding(.top, EMWSpace.xs)
            }
        }
    }

    private var signalSection: some View {
        EMWSection(label: "Signal") {
            Menu {
                Button("New signal…") { selectedSignalIndex = 0 }
                ForEach(Array(viewModel.signalNames.enumerated()), id: \.offset) { index, name in
                    Button(name) { selectedSignalIndex = index + 1 }
                }
            } label: {
                HStack(spacing: EMWSpace.xs) {
                    Text(signalPickerLabel)
                        .lineLimit(1)
                        .truncationMode(.tail)
                    if viewModel.currentSignalName != nil && viewModel.hasUnsavedChanges {
                        Text("unsaved")
                            .font(EMWFont.chip)
                            .foregroundStyle(EMWColor.copper)
                    }
                    Spacer()
                    Image("Chevron")
                        .renderingMode(.template)
                        .resizable()
                        .frame(width: 14, height: 14)
                        .foregroundStyle(EMWColor.inkFade)
                }
                .frame(maxWidth: .infinity)
                .emwWell()
            }

            Button(action: getTimings) {
                Label("Get timings", systemImage: "waveform")
            }
            .buttonStyle(EMWButtonStyle(expand: true))
            .disabled(bufferBytes == 0)
            .padding(.top, EMWSpace.xs)
        }
    }

    @ToolbarContentBuilder
    private var toolbarContent: some ToolbarContent {
        ToolbarItem(placement: .topBarTrailing) {
            Menu {
                Button("New Signal", action: createNewSignal)
                Button("Save Signal", action: showSavePrompt)
                    .disabled(bleManager.getBuffer().isEmpty)
                Button("Rename Signal", action: showRenamePrompt)
                    .disabled(viewModel.currentSignalName == nil || viewModel.hasUnsavedChanges)
                Button("Delete Signal", action: { showingDeleteConfirmation = true })
                    .disabled(viewModel.currentSignalName == nil || viewModel.hasUnsavedChanges)
                Divider()
                Button("Clear Buffer", action: clearBufferAndChart)
                Button("Import from Storage", action: { showingFileImporter = true })
                Button("Export to Storage", action: showExportPrompt)
                    .disabled(bleManager.getBuffer().isEmpty)
                Button("Settings", action: { showingSettingsSheet = true })
            } label: {
                Image(systemName: "ellipsis")
                    .foregroundStyle(EMWColor.inkDim)
            }
        }

        ToolbarItemGroup(placement: .keyboard) {
            Spacer()
            Button("Done") {
                focusedField = nil
            }
        }
    }

    private var signalPickerLabel: String {
        if selectedSignalIndex == 0 {
            return "New signal…"
        }
        let index = selectedSignalIndex - 1
        if index >= 0, index < viewModel.signalNames.count {
            return viewModel.signalNames[index]
        }
        return "Select signal…"
    }

    private func handleAppear() {
        viewModel.attachBLEManager(bleManager)
        viewModel.refreshSignalList()
        if bleManager.isConnected {
            initScheduler()
        }
    }

    private func handleConnectionChange(_ connected: Bool) {
        if connected {
            viewModel.attachBLEManager(bleManager)
            initScheduler()
        } else {
            stopScheduler()
        }
    }

    private func handleSignalSelection(index: Int) {
        if index == 0 {
            // "New signal..." selected
            createNewSignal()
        } else {
            let signalIndex = index - 1
            if signalIndex < viewModel.signalNames.count {
                let signalName = viewModel.signalNames[signalIndex]
                // Only load if it's different from current
                if viewModel.currentSignalName != signalName || viewModel.hasUnsavedChanges {
                    loadSignal(name: signalName)
                }
            }
        }
    }
    
    private func loadLastSelectedSignal() {
        if let lastSelected = viewModel.loadLastSelectedSignal(),
           let index = viewModel.signalNames.firstIndex(of: lastSelected) {
            selectedSignalIndex = index + 1 // +1 because index 0 is "New signal..."
            loadSignal(name: lastSelected)
        } else {
            selectedSignalIndex = 0
        }
    }

    private func chartGestured() {
        guard let chartView else { return }
        viewModel.setVisibleRangeStart(chartView.lowestVisibleX)
        viewModel.setVisibleRangeEnd(chartView.highestVisibleX)
        updateChartWithCompression(rangeStart: chartView.lowestVisibleX, rangeEnd: chartView.highestVisibleX)
    }

    private func showSavePrompt() {
        let buffer = bleManager.getBuffer()
        if buffer.isEmpty {
            viewModel.notice = SamplerViewModel.Notice(title: "Error", message: "Buffer is empty")
            return
        }
        
        let initial = viewModel.currentSignalName ?? viewModel.generateNewSignalName()
        namePrompt = NamePrompt(
            mode: .save(buffer),
            title: "Save Signal",
            message: "Enter a name for the signal.",
            initialValue: initial
        )
    }

    private func handleNamePrompt(prompt: NamePrompt, value: String) {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            namePrompt = nil
            return
        }
        
        switch prompt.mode {
        case .save(let buffer):
            viewModel.saveSignal(name: trimmed, buffer: buffer)
            viewModel.refreshSignalList()
            // Update picker after a short delay to allow refresh to complete
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
                let normalized = viewModel.normalizeSignalName(trimmed)
                if let index = viewModel.signalNames.firstIndex(of: normalized) {
                    selectedSignalIndex = index + 1
                }
            }
        case .rename:
            if let currentName = viewModel.currentSignalName {
                viewModel.renameSignal(from: currentName, to: trimmed)
                viewModel.refreshSignalList()
                // Update picker after rename
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
                    let normalized = viewModel.normalizeSignalName(trimmed)
                    if let index = viewModel.signalNames.firstIndex(of: normalized) {
                        selectedSignalIndex = index + 1
                    }
                }
            }
        }
        namePrompt = nil
    }

    private func performDelete() {
        showingDeleteConfirmation = false
        guard let signalName = viewModel.currentSignalName else {
            viewModel.notice = SamplerViewModel.Notice(title: "Error", message: "No signal selected")
            return
        }
        viewModel.deleteSignal(name: signalName)
        
        // Select next signal or "New signal..."
        if let deletedIndex = viewModel.signalNames.firstIndex(of: signalName) {
            viewModel.refreshSignalList()
            if deletedIndex < viewModel.signalNames.count {
                selectedSignalIndex = deletedIndex + 1
                loadSignal(name: viewModel.signalNames[deletedIndex])
            } else if !viewModel.signalNames.isEmpty {
                selectedSignalIndex = 1
                loadSignal(name: viewModel.signalNames[0])
            } else {
                selectedSignalIndex = 0
                createNewSignal()
            }
        }
    }

    private func syncInvertCaptureIfRecording() {
        guard isRecording else { return }
        bleManager.setInvertRx(invertCaptureDuringRecording)
    }

    private func startRecording() {
        guard let pin = selectedPinNumber() else { return }
        bleManager.setInvertRx(invertCaptureDuringRecording)
        let usb = bleManager
        Task.detached {
            try? EmwDevice(usb: usb).sampleStart(pin: pin, tickUs: SamplerView.tickUs)
        }
        isRecording = true
    }

    private func stopRecording() {
        let usb = bleManager
        Task.detached {
            try? EmwDevice(usb: usb).sampleStop()
        }
        bleManager.setInvertRx(false)
        isRecording = false
        viewModel.markBufferDirty()
    }

    private func retransmitSignal() {
        guard !bleManager.getBuffer().isEmpty, let pin = selectedPinNumber() else { return }
        guard pin <= SamplerView.maxTransmitPin else {
            showToast("STM32 retransmit supports A0–A3 only")
            return
        }

        // With PWM off the carrier is silent and the line is driven fully on, which
        // is how Android sends it: duty 100, frequency 0.
        var carrierHz: UInt32 = 0
        var dutyPercent: UInt8 = 100
        if pwmEnabled {
            let freqHz = parsePwmInt(pwmFreqText) ?? pwmFreqHz
            if freqHz < 1 {
                showToast("Invalid PWM frequency")
                return
            }
            pwmFreqHz = freqHz
            let duty = (pwmDutyPercent == 50) ? 50 : 100
            pwmDutyPercent = duty
            carrierHz = UInt32(freqHz)
            dutyPercent = UInt8(duty)
        }

        let usb = bleManager
        Task.detached {
            try? EmwDevice(usb: usb).transmitStart(pin: pin,
                                                   dutyPercent: dutyPercent,
                                                   carrierHz: carrierHz,
                                                   tickUs: SamplerView.tickUs)
            usb.transmitBuffer()
        }
    }

    private func getTimings() {
        let buffer = bleManager.getBuffer()
        guard !buffer.isEmpty else {
            viewModel.notice = SamplerViewModel.Notice(title: "Error", message: "Buffer is empty")
            return
        }
        viewModel.outputText = viewModel.buildSignedRawTimings(from: buffer)
    }

    private func clearBufferAndChart() {
        bleManager.clearBuffer()
        bleManager.setInvertRx(false)
        viewModel.markBufferDirty()
        refreshChart(force: true)
    }

    private func createNewSignal() {
        bleManager.clearBuffer()
        bleManager.setInvertRx(false)
        viewModel.createNewSignal()
        selectedSignalIndex = 0
        refreshChart(force: true)
    }

    private func showRenamePrompt() {
        guard let currentName = viewModel.currentSignalName else {
            viewModel.notice = SamplerViewModel.Notice(title: "Error", message: "No signal loaded")
            return
        }
        let nameWithoutExt = currentName.replacingOccurrences(of: ".raw", with: "", options: .caseInsensitive)
        namePrompt = NamePrompt(
            mode: .rename,
            title: "Rename Signal",
            message: "Enter a new name.",
            initialValue: nameWithoutExt
        )
    }
    
    private func showExportPrompt() {
        let buffer = bleManager.getBuffer()
        if buffer.isEmpty {
            showToast("Buffer is empty, nothing to export")
            return
        }
        exportFileName = viewModel.currentSignalName ?? generateDefaultFileName()
        showingExportDialog = true
    }

    private func loadSignal(name: String) {
        // Prevent loading the same signal if it's already loaded and clean
        if name == viewModel.currentSignalName && !viewModel.hasUnsavedChanges {
            return
        }
        
        guard let data = viewModel.loadSignal(name: name) else { return }
        bleManager.loadBuffer(data: data)
        refreshChart(force: true)
        
        // Update picker selection (without triggering onChange)
        if let index = viewModel.signalNames.firstIndex(of: name) {
            DispatchQueue.main.async {
                self.selectedSignalIndex = index + 1 // +1 because index 0 is "New signal..."
            }
        }
    }

    private func initScheduler() {
        stopScheduler()
        let interval = Double(viewModel.refreshTime) / 1000.0
        guard interval > 0 else { return }
        isSchedulerRunning = true
        refreshTimer = Timer.scheduledTimer(withTimeInterval: interval, repeats: true) { _ in
            if isSchedulerRunning {
                refreshChartWithBufferCheck()
            }
        }
    }

    private func stopScheduler() {
        isSchedulerRunning = false
        refreshTimer?.invalidate()
        refreshTimer = nil
    }

    private func refreshChartWithBufferCheck() {
        if viewModel.isBufferSizeLimitReached(isRecording: isRecording) {
            stopRecording()
            showToast("Recording stopped: Buffer size limit reached. Adjust it in Settings.")
        }
        refreshChart()
    }

    private func refreshChart(force: Bool = false) {
        guard let chartView else { return }
        let bufferSize = bleManager.getBuffer().count
        if bufferSize != lastBufferSize || force {
            lastBufferSize = bufferSize
            chartMaxX = Double(bufferSize * 8)
            chartView.xAxis.axisMinimum = chartMinX
            chartView.xAxis.axisMaximum = chartMaxX
            chartGestured()
        }
    }

    private func updateChartWithCompression(rangeStart: Double, rangeEnd: Double) {
        let span = rangeEnd - rangeStart
        let start = max(0, rangeStart - span * 0.05)
        let end = rangeEnd + span * 0.05
        let entries = viewModel.updateChartWithCompression(rangeStart: start, rangeEnd: end)
        chartEntries = entries
        chartView?.notifyDataSetChanged()
    }

    private func importSignal(from url: URL) {
        guard url.startAccessingSecurityScopedResource() else {
            showToast("Failed to access file")
            return
        }
        defer { url.stopAccessingSecurityScopedResource() }

        do {
            let data = try Data(contentsOf: url)
            let fileName = url.lastPathComponent
            let normalizedName = viewModel.normalizeSignalName(fileName)
            
            // Save to local signals directory
            viewModel.saveSignal(name: normalizedName, buffer: data)
            
            // Load into buffer
            bleManager.loadBuffer(data: data)
            viewModel.markBufferDirty()
            refreshChart(force: true)
            
            // Update picker selection
            viewModel.refreshSignalList()
            if let index = viewModel.signalNames.firstIndex(of: normalizedName) {
                selectedSignalIndex = index + 1
            }
            
            showToast("Imported \(normalizedName)")
        } catch {
            showToast("Error importing file: \(error.localizedDescription)")
        }
    }

    private func selectedPinNumber() -> UInt8? {
        guard selectedPinIndex >= 0 && selectedPinIndex < pins.count else { return nil }
        let selected = pins[selectedPinIndex]
        guard let token = selected.split(whereSeparator: { $0 == " " || $0 == "(" }).first else { return nil }
        var t = String(token) // e.g. "A1" or "PA1"
        if t.first == "P" {
            t.removeFirst()
        }
        guard t.count >= 2 else { return nil }
        let port = t[t.startIndex]
        let digits = t.dropFirst(1)
        guard let pin = Int(digits), (0...15).contains(pin) else { return nil }
        switch port {
        case "A": return UInt8(pin)
        case "B": return UInt8(16 + pin)
        default: return nil
        }
    }

    private func parseNumericValue(_ raw: String) -> Int? {
        var text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return nil }
        var sign = 1
        if text.hasPrefix("-") {
            sign = -1
            text.removeFirst()
        } else if text.hasPrefix("+") {
            text.removeFirst()
        }
        if text.isEmpty { return nil }
        let value: Int?
        if text.lowercased().hasPrefix("0x") {
            value = Int(text.dropFirst(2), radix: 16)
        } else if text.hasPrefix("#") {
            value = Int(text.dropFirst(), radix: 16)
        } else if text.hasPrefix("0") && text.count > 1 {
            value = Int(text, radix: 8)
        } else {
            value = Int(text, radix: 10)
        }
        guard let parsed = value else { return nil }
        return sign * parsed
    }

    private func syncPwmTextIfNeeded() {
        if pwmDutyPercent != 50 && pwmDutyPercent != 100 {
            pwmDutyPercent = 100
        }
        if pwmFreqText.isEmpty {
            pwmFreqText = String(pwmFreqHz)
        }
        pwmDutyText = String(pwmDutyPercent)
    }

    private func parsePwmInt(_ raw: String) -> Int? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        return Int(trimmed)
    }

    private func generateDefaultFileName() -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyyMMdd_HHmmss"
        let pinName = pins[selectedPinIndex]
            .replacingOccurrences(of: " ", with: "_")
            .replacingOccurrences(of: "(", with: "")
            .replacingOccurrences(of: ")", with: "")
        return "signal_\(pinName)_\(formatter.string(from: Date())).raw"
    }

    private func showToast(_ message: String) {
        #if os(iOS)
        guard let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene,
              let controller = scene.windows.first?.rootViewController else {
            return
        }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        controller.present(alert, animated: true)
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
            alert.dismiss(animated: true)
        }
        #endif
    }
}

private extension Array {
    subscript(safe index: Int) -> Element? {
        guard index >= 0, index < count else { return nil }
        return self[index]
    }
}


private struct NamePrompt: Identifiable {
    enum Mode {
        case save(Data)
        case rename
    }

    let id = UUID()
    let mode: Mode
    let title: String
    let message: String
    let initialValue: String
}

private struct NamePromptSheet: View {
    let prompt: NamePrompt
    let onSubmit: (String) -> Void
    let onCancel: () -> Void

    @State private var value: String

    init(prompt: NamePrompt, onSubmit: @escaping (String) -> Void, onCancel: @escaping () -> Void) {
        self.prompt = prompt
        self.onSubmit = onSubmit
        self.onCancel = onCancel
        _value = State(initialValue: prompt.initialValue)
    }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: EMWSpace.sm) {
                Text("Name").emwLabel()
                TextField("", text: $value)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled(true)
                    .tint(EMWColor.sky)
                    .emwWell()
                    .onSubmit { onSubmit(value) }
                Text(prompt.message).emwMeta()
                Spacer()
            }
            .padding(EMWSpace.gutter)
            .emwScreen(prompt.title)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", action: onCancel)
                        .foregroundStyle(EMWColor.inkDim)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { onSubmit(value) }
                        .foregroundStyle(EMWColor.aquaBright)
                }
            }
        }
        .presentationDetents([.height(240)])
        .preferredColorScheme(.dark)
    }
}
