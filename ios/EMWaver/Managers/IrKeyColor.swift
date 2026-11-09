/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import Foundation

/// Classifies a remote key by its name, so a 40-button remote reads at a glance
/// instead of as a wall of identical rectangles.
///
/// The table is specified once, in `docs/ir-key-colors.md`, and implemented
/// twice — here and in the Android `IrKeyColor` — for the same reason
/// ``IrProtocol`` is. Read the spec before changing a row; the order of the rows
/// is part of it, because `POWER OFF` has to reach `power` before anything else
/// claims `OFF`.
///
/// This deliberately yields a *token*, not a colour. Each platform resolves
/// tokens against its own theme, which is what keeps both readable in dark mode
/// without trying to share hex values across two design systems.
///
/// Imports only Foundation, so the conformance suite runs on Linux.
public enum IrKeyColor {

    /// A semantic role, resolved to an actual colour by the view layer.
    public enum Token: String, CaseIterable {
        case power
        case record
        case mute
        case volume
        case channel
        case confirm
        case navigation
        case transport
        case teletextRed
        case teletextGreen
        case teletextYellow
        case teletextBlue
        case digit
        case neutral
    }

    /// Trim, collapse inner whitespace, uppercase.
    ///
    /// Uppercasing is what makes the Cyrillic rows work: the spec lists them in
    /// upper case, and Swift's `uppercased()` is Unicode-aware, so `вкл`
    /// normalises to `ВКЛ` the same way `power` does to `POWER`.
    static func normalize(_ name: String) -> String {
        name.split(whereSeparator: { $0.isWhitespace })
            .joined(separator: " ")
            .uppercased()
    }

    /// The token for a key name. Never fails — `neutral` is a perfectly good
    /// answer, and colour is a bonus on top of a readable label rather than a
    /// substitute for one.
    public static func token(for name: String) -> Token {
        let n = normalize(name)
        if n.isEmpty { return .neutral }

        // Order is the spec's order. First match wins.
        if powerNames.contains(n) { return .power }
        if redNames.contains(n) { return .teletextRed }
        if greenNames.contains(n) { return .teletextGreen }
        if yellowNames.contains(n) { return .teletextYellow }
        if blueNames.contains(n) { return .teletextBlue }
        if muteNames.contains(n) { return .mute }
        if recordNames.contains(n) { return .record }

        if hasPrefix(n, volumePrefixes) { return .volume }
        if isChannel(n) { return .channel }

        if confirmNames.contains(n) { return .confirm }
        if navigationNames.contains(n) { return .navigation }
        if transportNames.contains(n) { return .transport }

        if n.allSatisfy({ $0.isASCIIDigit }) { return .digit }
        return .neutral
    }

    // MARK: - Rows
    //
    // Sets rather than arrays: these are hit once per key on a screen that can
    // hold a few hundred, and a linear scan of every row would be the only slow
    // thing on the path.

    private static let powerNames: Set<String> = [
        "POWER", "PWR", "ON", "OFF", "ON/OFF", "POWER ON", "POWER OFF", "STANDBY",
        "ВКЛ", "ВЫКЛ", "ВКЛ ВЫКЛ",
    ]
    private static let redNames: Set<String> = ["RED", "КРАСНЫЙ"]
    private static let greenNames: Set<String> = ["GREEN", "ЗЕЛЁНЫЙ", "ЗЕЛЕНЫЙ"]
    private static let yellowNames: Set<String> = ["YELLOW", "ЖЁЛТЫЙ", "ЖЕЛТЫЙ"]
    private static let blueNames: Set<String> = ["BLUE", "СИНИЙ"]
    private static let muteNames: Set<String> = ["MUTE", "МУТЕ", "БЕЗ ЗВУКА"]
    private static let recordNames: Set<String> = ["REC", "RECORD", "ЗАПИСЬ"]

    private static let volumePrefixes = ["VOLUME", "VOL", "ГРОМКОСТЬ"]

    private static let confirmNames: Set<String> = ["OK", "ENTER", "SELECT", "ВВОД"]
    private static let navigationNames: Set<String> = [
        "UP", "DOWN", "LEFT", "RIGHT",
        "ВВЕРХ", "ВНИЗ", "ВЛЕВО", "ВПРАВО",
    ]
    private static let transportNames: Set<String> = [
        "PLAY", "PAUSE", "STOP", "PLAY/PAUSE", "FF", "REW", "NEXT", "PREV",
    ]

    /// Channel is the one row that cannot be a bare prefix.
    ///
    /// `CH` as a prefix would swallow `CHAPTER`, which is not a channel key at
    /// all — so `CH` is matched exactly and its variants explicitly, while the
    /// unambiguous spellings stay prefixes.
    private static let channelExact: Set<String> = [
        "CH", "CH+", "CH-", "CH UP", "CH DOWN",
    ]
    private static let channelPrefixes = ["CHANNEL", "PR+", "PR-", "КАНАЛ"]

    private static func isChannel(_ n: String) -> Bool {
        channelExact.contains(n) || hasPrefix(n, channelPrefixes)
    }

    private static func hasPrefix(_ n: String, _ prefixes: [String]) -> Bool {
        prefixes.contains { n.hasPrefix($0) }
    }
}

private extension Character {
    /// `isNumber` would accept Arabic-Indic and full-width digits, which are not
    /// what "a name that is entirely digits" means here — a key labelled `٣` is
    /// not something the digit styling was measured against.
    var isASCIIDigit: Bool { ("0"..."9").contains(self) }
}
