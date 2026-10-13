/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

// emw — macOS command-line debug tool for EMWaver boards.
//
// Not a product surface: the iOS and Android apps are the product. This exists
// to poke the firmware's opcodes from a terminal while bringing hardware up.

import Foundation

let usage = """
emw — EMWaver debug tool

  emw [--port NAME] <command>

  ports                         list MIDI ports
  version | board | uid         core opcodes
  raw <hex bytes...>            send [opcode, args...], print the reply

  rfid init                     probe the MFRC522, switch the field on
  rfid field on|off
  rfid select                   ATQA, UID, SAK of the card in the field
  rfid read  <block> [--key A|B] [--keyhex 12 hex]
  rfid write <block> <32 hex>  [--key A|B] [--keyhex 12 hex]
  rfid dump  [blocks]           read blocks 0..N-1 (default 64 = MIFARE 1K)

Default key is A = FFFFFFFFFFFF. Use only on cards you own or are authorised to test.
"""

func fail(_ msg: String) -> Never {
    FileHandle.standardError.write(Data("emw: \(msg)\n".utf8))
    exit(1)
}

func hex(_ b: [UInt8]) -> String { b.map { String(format: "%02X", $0) }.joined(separator: " ") }

func parseHex(_ s: String, bytes: Int? = nil) -> [UInt8] {
    let clean = s.replacingOccurrences(of: " ", with: "").replacingOccurrences(of: "0x", with: "")
    guard clean.count % 2 == 0, clean.allSatisfy({ $0.isHexDigit }) else { fail("bad hex: \(s)") }
    var out: [UInt8] = []
    var i = clean.startIndex
    while i < clean.endIndex {
        let j = clean.index(i, offsetBy: 2)
        out.append(UInt8(clean[i..<j], radix: 16)!)
        i = j
    }
    if let bytes, out.count != bytes { fail("expected \(bytes) bytes, got \(out.count)") }
    return out
}

let rfidErrors: [UInt8: String] = [
    1: "no card in the field", 2: "protocol/collision error", 3: "UID check byte mismatch",
    4: "7/10-byte UID (unsupported)", 5: "authentication failed (wrong key?)", 6: "card NAK",
]

// MARK: - Argument parsing

var args = Array(CommandLine.arguments.dropFirst())
var portMatch: String?
if let i = args.firstIndex(of: "--port"), i + 1 < args.count {
    portMatch = args[i + 1]
    args.removeSubrange(i...(i + 1))
}
var keyType: UInt8 = 0x60
if let i = args.firstIndex(of: "--key"), i + 1 < args.count {
    switch args[i + 1].uppercased() {
    case "A": keyType = 0x60
    case "B": keyType = 0x61
    default: fail("--key must be A or B")
    }
    args.removeSubrange(i...(i + 1))
}
var key: [UInt8] = [0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF]
if let i = args.firstIndex(of: "--keyhex"), i + 1 < args.count {
    key = parseHex(args[i + 1], bytes: 6)
    args.removeSubrange(i...(i + 1))
}

guard let cmd = args.first else { print(usage); exit(0) }

if cmd == "ports" {
    for p in Transport.ports() { print(p.name) }
    exit(0)
}
if cmd == "help" || cmd == "-h" || cmd == "--help" { print(usage); exit(0) }

let dev: Transport
do { dev = try Transport(match: portMatch) } catch { fail("\(error)") }

func call(_ req: [UInt8]) -> [UInt8] {
    do {
        let r = try dev.send(req)
        if r.status != Transport.ok {
            let detail = req.first == 0x90 ? rfidErrors[r.payload[0]].map { ": \($0)" } ?? "" : ""
            fail("device returned ERR (0x81)\(detail)")
        }
        return r.payload
    } catch { fail("\(error)") }
}

// MARK: - Commands

switch cmd {
case "version":
    let p = call([0x01]); print("firmware \(p[0]).\(p[1]).\(p[2])")
case "board":
    print(String(decoding: call([0x09]).prefix { $0 != 0 }, as: UTF8.self))
case "uid":
    print(hex(Array(call([0x08]).prefix(12))))
case "raw":
    let req = args.dropFirst().flatMap { parseHex($0) }
    guard !req.isEmpty else { fail("raw needs at least an opcode") }
    print(hex(call(Array(req))))
case "rfid":
    guard args.count >= 2 else { print(usage); exit(1) }
    switch args[1] {
    case "init":
        print(String(format: "MFRC522 version 0x%02X", call([0x90, 0x00])[0]))
    case "field":
        guard args.count >= 3, ["on", "off"].contains(args[2]) else { fail("rfid field on|off") }
        _ = call([0x90, 0x01, args[2] == "on" ? 1 : 0])
    case "select":
        let p = call([0x90, 0x02])
        print("ATQA \(hex(Array(p[0..<2])))  UID \(hex(Array(p[2..<6])))  SAK \(String(format: "%02X", p[6]))")
    case "read":
        guard args.count >= 3, let block = UInt8(args[2]) else { fail("rfid read <block>") }
        print(hex(call([0x90, 0x03, block, keyType] + key)))
    case "write":
        guard args.count >= 4, let block = UInt8(args[2]) else { fail("rfid write <block> <32 hex>") }
        _ = call([0x90, 0x04] + parseHex(args[3], bytes: 16))
        _ = call([0x90, 0x05, block, keyType] + key)
        print("block \(block) written")
    case "dump":
        let n = args.count >= 3 ? Int(args[2]) ?? 64 : 64
        for b in 0..<n {
            let r = try? dev.send([0x90, 0x03, UInt8(b), keyType] + key)
            if let r, r.status == Transport.ok {
                print(String(format: "%02d: ", b) + hex(Array(r.payload.prefix(16))))
            } else if let r {
                print(String(format: "%02d: -- %@", b, rfidErrors[r.payload[0]] ?? "error"))
            } else {
                print(String(format: "%02d: -- no response", b))
            }
        }
    default: fail("unknown rfid command '\(args[1])'")
    }
default:
    fail("unknown command '\(cmd)'\n\n\(usage)")
}
