/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.remotes;

import java.util.Locale;

/**
 * Classifies a key's name into a colour token.
 *
 * The table is specified once, in {@code docs/ir-key-colors.md}, and implemented
 * twice — here and in the iOS {@code KeyColor.swift}. Read the spec before
 * changing a row: the two implementations must agree, and this is a mapping the
 * product decided rather than one either platform is free to improve.
 *
 * Deliberately plain Java with no Android imports, so the classification is
 * unit-tested directly rather than inferred from what a button looks like.
 *
 * Colouring by name is not new — the Infrared Waver app did it, two keywords
 * wide, on the import path rather than at display time:
 *
 * <pre>
 * // irwaver BrandsActivity.java:326
 * if (tokens[0].contains("POWER"))     color = "#FF0000";
 * else if (tokens[0].contains("MUTE")) color = "#00FF00";
 * </pre>
 *
 * The difference that matters is *when*. Freezing the colour at import means a
 * remote captured by hand, or one saved before the table existed, stays grey for
 * ever. Classifying at display time means the table applies to every key the app
 * has ever stored, and widening a row lights up remotes already on the phone.
 *
 * An explicit {@link Remote.Key#color} still wins over anything decided here.
 */
public final class KeyColor {

    private KeyColor() {
    }

    /** Order of declaration is the order of matching; see {@link #of}. */
    public enum Token {
        POWER,
        TELETEXT_RED,
        TELETEXT_GREEN,
        TELETEXT_YELLOW,
        TELETEXT_BLUE,
        MUTE,
        RECORD,
        VOLUME,
        CHANNEL,
        CONFIRM,
        NAVIGATION,
        TRANSPORT,
        DIGIT,
        NEUTRAL
    }

    /**
     * Trim, collapse inner whitespace, uppercase.
     *
     * {@link Locale#ROOT} rather than the default locale on purpose: under a
     * Turkish locale {@code "i".toUpperCase()} is {@code "İ"}, which would stop
     * this table matching on the very devices most likely to hold a Turkish
     * remote.
     */
    static String normalise(String name) {
        if (name == null) {
            return "";
        }
        return name.trim().replaceAll("\\s+", " ").toUpperCase(Locale.ROOT);
    }

    /**
     * The first row of the spec's table that matches.
     *
     * Order carries meaning: {@code POWER OFF} has to reach power before
     * anything claims {@code OFF}, and {@code CH UP} has to reach channel before
     * navigation claims {@code UP}.
     */
    public static Token of(String name) {
        String n = normalise(name);
        if (n.isEmpty()) {
            return Token.NEUTRAL;
        }

        if (isAny(n, "POWER", "PWR", "ON", "OFF", "ON/OFF", "POWER ON", "POWER OFF", "STANDBY",
                "ВКЛ", "ВЫКЛ", "ВКЛ ВЫКЛ")) {
            return Token.POWER;
        }
        // Teletext first among the colours: a key named GREEN is the green button
        // on the physical remote, and it is the one case where the colour is not
        // ours to choose.
        if (isAny(n, "RED", "КРАСНЫЙ")) {
            return Token.TELETEXT_RED;
        }
        if (isAny(n, "GREEN", "ЗЕЛЁНЫЙ", "ЗЕЛЕНЫЙ")) {
            return Token.TELETEXT_GREEN;
        }
        if (isAny(n, "YELLOW", "ЖЁЛТЫЙ", "ЖЕЛТЫЙ")) {
            return Token.TELETEXT_YELLOW;
        }
        if (isAny(n, "BLUE", "СИНИЙ")) {
            return Token.TELETEXT_BLUE;
        }
        if (isAny(n, "MUTE", "МУТЕ", "БЕЗ ЗВУКА")) {
            return Token.MUTE;
        }
        if (isAny(n, "REC", "RECORD", "ЗАПИСЬ")) {
            return Token.RECORD;
        }
        if (startsWithAny(n, "VOL", "VOLUME", "ГРОМКОСТЬ")) {
            return Token.VOLUME;
        }
        if (isChannel(n)) {
            return Token.CHANNEL;
        }
        if (isAny(n, "OK", "ENTER", "SELECT", "ВВОД")) {
            return Token.CONFIRM;
        }
        if (isAny(n, "UP", "DOWN", "LEFT", "RIGHT", "ВВЕРХ", "ВНИЗ", "ВЛЕВО", "ВПРАВО")) {
            return Token.NAVIGATION;
        }
        if (isAny(n, "PLAY", "PAUSE", "STOP", "PLAY/PAUSE", "FF", "REW", "NEXT", "PREV")) {
            return Token.TRANSPORT;
        }
        if (isAllDigits(n)) {
            return Token.DIGIT;
        }
        return Token.NEUTRAL;
    }

    /**
     * Channel is the one row that cannot be a bare prefix.
     *
     * {@code CH} as a prefix also swallows {@code CHAPTER}, so {@code CH} matches
     * exactly and its variants are listed. {@code CHANNEL}, {@code PR+}/{@code PR-}
     * and {@code КАНАЛ} stay prefixes, as the spec has them.
     */
    private static boolean isChannel(String n) {
        return isAny(n, "CH", "CH+", "CH-", "CH UP", "CH DOWN")
                || startsWithAny(n, "CHANNEL", "PR+", "PR-", "КАНАЛ");
    }

    private static boolean isAny(String n, String... options) {
        for (String option : options) {
            if (n.equals(option)) {
                return true;
            }
        }
        return false;
    }

    private static boolean startsWithAny(String n, String... prefixes) {
        for (String prefix : prefixes) {
            if (n.startsWith(prefix)) {
                return true;
            }
        }
        return false;
    }

    /**
     * Digits only, and at least one.
     *
     * {@link Character#isDigit} would also accept Devanagari and Arabic-Indic
     * digits, which is the right answer: a key named "٣" is a number key.
     */
    private static boolean isAllDigits(String n) {
        for (int i = 0; i < n.length(); i++) {
            if (!Character.isDigit(n.charAt(i))) {
                return false;
            }
        }
        return true;
    }
}
