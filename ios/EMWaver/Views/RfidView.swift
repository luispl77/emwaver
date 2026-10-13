/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import SwiftUI

/// The RFID Waver's screen: scan, read, save, write. Sections follow
/// docs/rfid-gpio-waver.md, "The RFID screen", in order; the Android screen is
/// the same.
struct RfidView: View {
    @EnvironmentObject private var usb: USBManager
    @StateObject private var model = RfidViewModel()

    @State private var showSaveName = false
    @State private var saveName = ""
    @State private var deleteTarget: SavedDump?
    @State private var writeStep: WriteStep?
    @State private var showBlockWriteConfirm = false
    @State private var blockOpen = false

    private enum WriteStep { case overwrite, trailers }

    private var idle: Bool { usb.isConnected && !model.busy }

    var body: some View {
        ScrollView {
            VStack(spacing: EMWSpace.cardGap) {
                Text("Read and copy only cards you own or are authorised to copy.")
                    .emwBody()
                    .foregroundStyle(EMWColor.inkDim)
                    .emwCard()
                readerCard
                keyCard
                readCard
                dumpCard
                savedCard
                writeCard
                blockCard
            }
            .padding(EMWSpace.gutter)
        }
        .scrollDismissesKeyboard(.interactively)
        .emwScreen("RFID")
        .task { @MainActor in
            model.attach(usb)
            model.initReader()
        }
        .onChange(of: usb.isConnected) { _, connected in
            guard connected else { return }
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 1_000_000_000)
                model.initReader()
            }
        }
    }

    // MARK: - 2. Reader

    private var readerCard: some View {
        EMWSection(label: "Reader") {
            Text(readerText)
                .font(EMWFont.readout)
                .foregroundStyle(readerText.hasPrefix("MFRC522") ? EMWColor.ink : EMWColor.danger)
            Button("Scan card") { model.scan() }
                .buttonStyle(EMWButtonStyle(expand: true))
                .disabled(!idle)
            if let card = model.card {
                Text(MifareLogic.hex(card.uid).chunked)
                    .emwReadout(large: true)
                Text("ATQA \(MifareLogic.hex(card.atqa))  ·  SAK \(MifareLogic.hex([card.sak]))").emwMeta()
                Text(MifareLogic.typeText(sak: card.sak)).emwBody()
            }
            noteLine(.reader)
        }
    }

    private var readerText: String {
        if !usb.isConnected { return "Plug the board in" }
        return model.readerText.isEmpty ? "Checking…" : model.readerText
    }

    // MARK: - 3. Key

    private var keyCard: some View {
        EMWSection(label: "Key") {
            EMWSegmented(options: [("A", "Key A"), ("B", "Key B")], selection: $model.keyType)
            EMWField(label: "Key · 12 hex digits", text: $model.keyHex, placeholder: MifareLogic.defaultKey)
            Text("Used to read and to write.").emwMeta()
        }
    }

    // MARK: - 4. Read

    private var readCard: some View {
        EMWSection(label: "Read") {
            // The one solid button on this screen.
            Button("Read card") { model.readCard() }
                .buttonStyle(EMWButtonStyle(kind: .solid, expand: true))
                .disabled(!idle)
            if model.reading {
                Button("Cancel") { model.cancelRead() }
                    .buttonStyle(EMWButtonStyle(kind: .plain, expand: true))
            }
            noteLine(.read)
        }
    }

    // MARK: - 5. Dump

    private var dumpCard: some View {
        EMWSection(label: "Dump") {
            if let dump = model.dump {
                HStack {
                    Text(dump.name).emwBody()
                    Spacer()
                    Text("\(dump.blocksRead)/\(MifareLogic.blockCount) blocks").emwMeta()
                }
                VStack(alignment: .leading, spacing: EMWSpace.sm) {
                    ForEach(0..<MifareLogic.sectorCount, id: \.self) { sector in
                        sectorView(sector, dump.blocks)
                    }
                }
                .padding(EMWSpace.sm)
                .frame(maxWidth: .infinity, alignment: .leading)
                .emwInset()
                Button("Save") {
                    saveName = dump.name
                    showSaveName = true
                }
                .buttonStyle(EMWButtonStyle(kind: .plain, expand: true))
                .disabled(model.busy)
            } else {
                Text("No dump yet. Read a card or load a saved one.").emwMeta()
            }
            noteLine(.dump)
        }
        .alert("Save dump", isPresented: $showSaveName) {
            TextField("Name", text: $saveName)
            Button("Save") { model.save(name: saveName) }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Name this dump.")
        }
    }

    private func sectorView(_ sector: Int, _ blocks: [String?]) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack {
                Text("Sector \(sector)").emwLabel()
                Spacer()
                if sector == 0 { Text("block 0 · manufacturer").emwMeta() }
            }
            ForEach(sector * 4..<sector * 4 + 4, id: \.self) { b in
                let trailer = MifareLogic.isTrailer(b)
                HStack(spacing: 6) {
                    Text(String(format: "%02d", b)).foregroundStyle(EMWColor.inkFade)
                    Text(blocks[b].map { $0.chunked } ?? "-- unread --")
                        .foregroundStyle(blocks[b] == nil ? EMWColor.inkGhost : EMWColor.ink)
                }
                .font(EMWFont.mono(10))
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .padding(.horizontal, 4)
                .padding(.vertical, 2)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 4, style: .continuous)
                    .fill(trailer ? EMWColor.copperTint : .clear))
            }
        }
    }

    // MARK: - 6. Saved dumps

    private var savedCard: some View {
        EMWSection(label: "Saved dumps") {
            if model.saved.isEmpty {
                Text("Nothing saved yet.").emwMeta()
            }
            ForEach(model.saved) { item in
                HStack(spacing: EMWSpace.sm) {
                    Button { model.load(item) } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(item.dump.name).emwBody()
                            Text("UID \(item.dump.uid) · \(item.dump.created.formatted(date: .abbreviated, time: .shortened)) · \(item.dump.blocksRead)/\(MifareLogic.blockCount) blocks")
                                .emwMeta()
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(model.busy)
                    ShareLink(item: item.url) {
                        Image(systemName: "square.and.arrow.up")
                            .foregroundStyle(EMWColor.aquaBright)
                            .frame(width: EMWSize.buttonSmall, height: EMWSize.buttonSmall)
                    }
                    Button { deleteTarget = item } label: {
                        Image(systemName: "trash")
                            .foregroundStyle(EMWColor.danger)
                            .frame(width: EMWSize.buttonSmall, height: EMWSize.buttonSmall)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .confirmationDialog("Delete dump?", isPresented: Binding(
            get: { deleteTarget != nil },
            set: { if !$0 { deleteTarget = nil } }
        ), titleVisibility: .visible, presenting: deleteTarget) { item in
            Button("Delete", role: .destructive) { model.delete(item) }
            Button("Cancel", role: .cancel) {}
        } message: { item in
            Text(item.dump.name)
        }
    }

    // MARK: - 7. Write to card

    private var writeCard: some View {
        EMWSection(label: "Write to card") {
            Toggle(isOn: $model.includeBlock0) {
                Text("Include block 0 (magic Gen2 / CUID cards only)").emwBody()
            }
            .tint(EMWColor.sky)
            Toggle(isOn: $model.includeTrailers) {
                Text("Include sector trailers (keys and access bits)").emwBody()
            }
            .tint(EMWColor.sky)
            Text("Unread blocks are skipped. Uses the key above; a blank card is \(MifareLogic.defaultKey), key A.")
                .emwMeta()
            Button("Write to card") { writeStep = .overwrite }
                .buttonStyle(EMWButtonStyle(kind: .warm, expand: true))
                .disabled(!idle || model.writePlan.isEmpty)
            noteLine(.write)
        }
        .alert("Write to card", isPresented: Binding(
            get: { writeStep != nil },
            set: { if !$0 { writeStep = nil } }
        ), presenting: writeStep) { step in
            Button("Write", role: .destructive) {
                if step == .overwrite && model.includeTrailers {
                    // A second alert cannot open while the first is still dismissing.
                    Task { @MainActor in
                        try? await Task.sleep(nanoseconds: 400_000_000)
                        writeStep = .trailers
                    }
                } else {
                    model.writeDump()
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: { step in
            Text(step == .overwrite
                 ? "Write \(model.writePlan.count) blocks to the card in the field? This overwrites them."
                 : "A wrong trailer locks its sector for good. Write the trailers too?")
        }
    }

    // MARK: - 8. Block

    private var blockCard: some View {
        VStack(alignment: .leading, spacing: EMWSpace.sm) {
            Button { withAnimation { blockOpen.toggle() } } label: {
                HStack {
                    Text("Block").emwLabel()
                    Spacer()
                    Image("Chevron")
                        .renderingMode(.template)
                        .resizable()
                        .frame(width: 14, height: 14)
                        .foregroundStyle(EMWColor.inkFade)
                        .rotationEffect(.degrees(blockOpen ? 180 : 0))
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            if blockOpen {
                EMWField(label: "Block · 0 to 63", text: $model.blockText, placeholder: "0", keyboard: .numberPad)
                EMWField(label: "Data · 32 hex digits", text: $model.blockData,
                         placeholder: String(repeating: "0", count: 32))
                HStack(spacing: EMWSpace.sm) {
                    Button("Read") { model.readBlock() }
                        .buttonStyle(EMWButtonStyle(expand: true))
                    Button("Write") {
                        guard model.validateBlockWrite() else { return }
                        if model.blockWriteNeedsConfirm {
                            showBlockWriteConfirm = true
                        } else {
                            model.writeBlock()
                        }
                    }
                    .buttonStyle(EMWButtonStyle(kind: .warm, expand: true))
                }
                .disabled(!idle)
                noteLine(.block)
            }
        }
        .emwCard()
        .alert("Write block \(model.blockNumber ?? 0)?", isPresented: $showBlockWriteConfirm) {
            Button("Write", role: .destructive) { model.writeBlock() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(model.blockNumber == 0
                 ? "Block 0 is the manufacturer block. Only magic cards accept it."
                 : "A wrong trailer locks its sector for good.")
        }
    }

    // MARK: - Shared

    @ViewBuilder
    private func noteLine(_ part: RfidViewModel.Part) -> some View {
        if let progress = model.progress[part] {
            Text(progress).emwMeta()
        }
        if let note = model.notes[part] {
            Text(note.text)
                .font(EMWFont.monoSmall)
                .foregroundStyle(note.isError ? EMWColor.danger : EMWColor.sky)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

private extension String {
    /// "A1B2C3D4" as "A1 B2 C3 D4".
    var chunked: String {
        let chars = Array(self)
        return stride(from: 0, to: chars.count, by: 2)
            .map { String(chars[$0..<Swift.min($0 + 2, chars.count)]) }
            .joined(separator: " ")
    }
}

#Preview {
    NavigationStack {
        RfidView()
            .environmentObject(USBManager())
    }
}
