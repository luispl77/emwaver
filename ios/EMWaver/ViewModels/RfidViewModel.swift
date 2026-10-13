/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import Foundation

/// State and device work for ``RfidView``. Every device call runs off the main
/// thread, one at a time (`busy`), and reports back through the small
/// main-actor setters at the bottom.
@MainActor
final class RfidViewModel: ObservableObject {

    /// The part of the screen a message or a progress line belongs to.
    enum Part { case reader, read, dump, write, block }

    struct Note {
        var text: String
        var isError: Bool
    }

    @Published private(set) var readerText = ""
    @Published private(set) var card: EmwDevice.RfidCard?
    @Published var keyType = "A"
    @Published var keyHex = MifareLogic.defaultKey
    @Published private(set) var dump: MifareDump?
    @Published private(set) var saved: [SavedDump] = []
    @Published var includeBlock0 = false
    @Published var includeTrailers = false
    @Published var blockText = "0"
    @Published var blockData = ""
    @Published private(set) var notes: [Part: Note] = [:]
    @Published private(set) var progress: [Part: String] = [:]
    @Published private(set) var busy = false
    @Published private(set) var reading = false

    private var usb: USBManager?
    private var task: Task<Void, Never>?
    private let store = MifareStore()

    func attach(_ manager: USBManager) {
        usb = manager
        saved = store.list()
    }

    // MARK: - Derived

    var writePlan: [Int] {
        MifareLogic.writePlan(blocks: dump?.blocks ?? [], includeBlock0: includeBlock0,
                              includeTrailers: includeTrailers)
    }

    /// Block 0 and trailers are the two blocks worth a second look before a write.
    var blockWriteNeedsConfirm: Bool {
        guard let block = blockNumber else { return false }
        return block == 0 || MifareLogic.isTrailer(block)
    }

    var blockNumber: Int? {
        guard let n = Int(blockText.trimmingCharacters(in: .whitespaces)),
              (0..<MifareLogic.blockCount).contains(n) else { return nil }
        return n
    }

    // MARK: - Reader

    func initReader() {
        run(.reader) { dev in
            do {
                let version = try dev.rfidInit()
                await self.setReader(String(format: "MFRC522 0x%02X", version))
            } catch {
                await self.setReader(MifareLogic.errorText(code: 0))
            }
        }
    }

    func scan() {
        run(.reader) { dev in
            do {
                let found = try dev.rfidSelect()
                await self.setCard(found)
            } catch {
                await self.setCard(nil)
                await self.setNote(.reader, error.localizedDescription, isError: true)
            }
        }
    }

    // MARK: - Read

    func readCard() {
        guard let (kt, key) = keyArgs(.read) else { return }
        let keyString = MifareLogic.hex(key)
        let keyName = keyType
        run(.read) { dev in
            let found: EmwDevice.RfidCard
            do {
                found = try dev.rfidSelect()
            } catch {
                await self.setCard(nil)
                await self.setNote(.read, error.localizedDescription, isError: true)
                return
            }
            await self.setCard(found)

            var blocks = [String?](repeating: nil, count: MifareLogic.blockCount)
            var locked: [Int] = []
            var leftAt: Int?
            var cancelledAt: Int?
            var failure: String?
            sectors: for sector in 0..<MifareLogic.sectorCount {
                var skip = false
                for b in sector * 4..<sector * 4 + 4 {
                    if Task.isCancelled { cancelledAt = b; break sectors }
                    await self.setProgress(.read, "Reading block \(b) of \(MifareLogic.blockCount)")
                    if skip { continue }
                    do {
                        let data = try dev.rfidRead(block: UInt8(b), keyType: kt, key: key)
                        blocks[b] = MifareLogic.hex(data)
                    } catch let e as EmwDevice.RfidError {
                        if e.code == 1 { leftAt = b; break sectors }
                        if e.code == 5 && b % 4 == 0 { locked.append(sector); skip = true }
                    } catch {
                        failure = error.localizedDescription
                        break sectors
                    }
                }
            }
            if keyName == "A" { blocks = MifareLogic.fillTrailerKeys(blocks, keyHex: keyString) }

            let uid = MifareLogic.hex(found.uid)
            let result = MifareDump(name: uid, uid: uid, atqa: MifareLogic.hex(found.atqa),
                                    sak: MifareLogic.hex([found.sak]), created: Date(),
                                    keyType: keyName, key: keyString, blocks: blocks)
            var note = Note(text: "", isError: false)
            if let leftAt {
                note = Note(text: MifareLogic.leftFieldText(block: leftAt), isError: true)
            } else if let cancelledAt {
                note = Note(text: "Read cancelled at block \(cancelledAt)", isError: false)
            } else if let failure {
                note = Note(text: failure, isError: true)
            }
            await self.finishRead(result, summary: MifareLogic.readSummary(read: result.blocksRead, lockedSectors: locked),
                                  note: note)
        }
    }

    func cancelRead() { task?.cancel() }

    // MARK: - Saved dumps

    func save(name: String) {
        guard var current = dump else { return }
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        current.name = trimmed.isEmpty ? current.uid : trimmed
        do {
            try store.save(current)
            dump = current
            saved = store.list()
            setNote(.dump, "Saved as \(current.name)", isError: false)
        } catch {
            setNote(.dump, "Could not save: \(error.localizedDescription)", isError: true)
        }
    }

    func load(_ item: SavedDump) {
        dump = item.dump
        setNote(.read, "", isError: false)
        setNote(.write, "", isError: false)
        setNote(.dump, "Loaded \(item.dump.name)", isError: false)
    }

    func delete(_ item: SavedDump) {
        store.delete(item)
        saved = store.list()
    }

    // MARK: - Write

    func writeDump() {
        guard let blocks = dump?.blocks, let (kt, key) = keyArgs(.write) else { return }
        let plan = writePlan
        run(.write) { dev in
            var written = 0
            var failures: [(block: Int, code: UInt8)] = []
            var leftAt: Int?
            var failure: String?
            for b in plan {
                guard let data = MifareLogic.bytes(fromHex: blocks[b] ?? "", count: 16) else { continue }
                await self.setProgress(.write, "Writing block \(b)")
                do {
                    try dev.rfidWrite(block: UInt8(b), keyType: kt, key: key, data: data)
                    written += 1
                } catch let e as EmwDevice.RfidError {
                    if e.code == 1 { leftAt = b; break }
                    failures.append((b, e.code))
                } catch {
                    failure = error.localizedDescription
                    break
                }
            }
            var text = MifareLogic.writeSummary(written: written, failures: failures, leftAt: leftAt)
            if let failure { text += "; " + failure }
            await self.setNote(.write, text, isError: !failures.isEmpty || leftAt != nil || failure != nil)
        }
    }

    // MARK: - Single block

    /// Checks the block number, the key and the 32 hex digits; sets the error if not.
    func validateBlockWrite() -> Bool {
        guard blockNumber != nil else {
            setNote(.block, "Block must be 0 to 63", isError: true)
            return false
        }
        guard keyArgs(.block) != nil else { return false }
        guard MifareLogic.bytes(fromHex: blockData, count: 16) != nil else {
            setNote(.block, "Data must be 32 hex digits", isError: true)
            return false
        }
        return true
    }

    func readBlock() {
        guard let block = blockNumber else { return setNote(.block, "Block must be 0 to 63", isError: true) }
        guard let (kt, key) = keyArgs(.block) else { return }
        run(.block) { dev in
            do {
                let data = try dev.rfidRead(block: UInt8(block), keyType: kt, key: key)
                await self.setBlock(MifareLogic.hex(data), note: "Block \(block) read")
            } catch {
                await self.setNote(.block, error.localizedDescription, isError: true)
            }
        }
    }

    func writeBlock() {
        guard let block = blockNumber, let (kt, key) = keyArgs(.block),
              let data = MifareLogic.bytes(fromHex: blockData, count: 16) else { return }
        run(.block) { dev in
            do {
                try dev.rfidWrite(block: UInt8(block), keyType: kt, key: key, data: data)
                await self.setNote(.block, "Block \(block) written", isError: false)
            } catch {
                await self.setNote(.block, error.localizedDescription, isError: true)
            }
        }
    }

    // MARK: - Plumbing

    /// The key type byte and the 6 key bytes, or an error on `part` if the field is not 12 hex digits.
    private func keyArgs(_ part: Part) -> (UInt8, [UInt8])? {
        guard let key = MifareLogic.bytes(fromHex: keyHex, count: 6) else {
            setNote(part, "Key must be 12 hex digits", isError: true)
            return nil
        }
        return (keyType == "A" ? EmwDevice.rfidKeyA : EmwDevice.rfidKeyB, key)
    }

    /// One device job at a time, off the main thread. `work` must be `@Sendable`
    /// so it does not inherit the main actor: it touches state only through the setters.
    private func run(_ part: Part, _ work: @escaping @Sendable (EmwDevice) async -> Void) {
        guard !busy else { return }
        guard let usb, usb.isConnected else {
            if part != .reader { setNote(part, "Not connected to EMWaver.", isError: true) }
            return
        }
        busy = true
        reading = part == .read
        setNote(part, "", isError: false)
        task = Task.detached {
            await work(EmwDevice(usb: usb))
            await self.finish()
        }
    }

    private func finish() {
        busy = false
        reading = false
        progress = [:]
        task = nil
    }

    private func setReader(_ text: String) { readerText = text }

    private func setCard(_ value: EmwDevice.RfidCard?) { card = value }

    private func setProgress(_ part: Part, _ text: String) { progress[part] = text }

    private func setBlock(_ data: String, note: String) {
        blockData = data
        setNote(.block, note, isError: false)
    }

    private func setNote(_ part: Part, _ text: String, isError: Bool) {
        notes[part] = text.isEmpty ? nil : Note(text: text, isError: isError)
    }

    private func finishRead(_ result: MifareDump, summary: String, note: Note) {
        if result.blocksRead > 0 { dump = result }
        setNote(.dump, "", isError: false)
        setNote(.read, [summary, note.text].filter { !$0.isEmpty }.joined(separator: "\n"), isError: note.isError)
    }
}
