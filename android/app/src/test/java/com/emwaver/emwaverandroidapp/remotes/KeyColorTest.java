/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.remotes;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import com.emwaver.emwaverandroidapp.remotes.KeyColor.Token;

import org.junit.Test;

import java.util.Locale;

/**
 * Holds {@link KeyColor} to {@code docs/ir-key-colors.md}.
 *
 * The table is implemented twice, here and on iOS, so the rows are worth
 * asserting rather than eyeballing on a phone — particularly the ordering traps
 * and the Cyrillic, which is 7,039 of the 56,606 distinct names in the bundle
 * and is exactly the part that looks fine on every remote we would think to test.
 */
public class KeyColorTest {

    private static void expect(Token expected, String... names) {
        for (String name : names) {
            assertEquals("name \"" + name + "\"", expected, KeyColor.of(name));
        }
    }

    @Test
    public void powerFamily() {
        expect(Token.POWER, "POWER", "PWR", "ON", "OFF", "ON/OFF", "POWER ON", "POWER OFF",
                "STANDBY", "ВКЛ", "ВЫКЛ", "ВКЛ ВЫКЛ");
    }

    @Test
    public void teletextColoursAreLiteral() {
        expect(Token.TELETEXT_RED, "RED", "КРАСНЫЙ");
        expect(Token.TELETEXT_GREEN, "GREEN", "ЗЕЛЁНЫЙ", "ЗЕЛЕНЫЙ");
        expect(Token.TELETEXT_YELLOW, "YELLOW", "ЖЁЛТЫЙ", "ЖЕЛТЫЙ");
        expect(Token.TELETEXT_BLUE, "BLUE", "СИНИЙ");
    }

    @Test
    public void muteRecordVolumeChannelConfirm() {
        expect(Token.MUTE, "MUTE", "МУТЕ", "БЕЗ ЗВУКА");
        expect(Token.RECORD, "REC", "RECORD", "ЗАПИСЬ");
        expect(Token.VOLUME, "VOL", "VOL+", "VOL-", "VOLUME UP", "ГРОМКОСТЬ+");
        expect(Token.CHANNEL, "CH", "CH+", "CH-", "CH UP", "CH DOWN", "CHANNEL UP", "PR+", "PR-",
                "КАНАЛ+");
        expect(Token.CONFIRM, "OK", "ENTER", "SELECT", "ВВОД");
    }

    @Test
    public void navigationAndTransport() {
        expect(Token.NAVIGATION, "UP", "DOWN", "LEFT", "RIGHT",
                "ВВЕРХ", "ВНИЗ", "ВЛЕВО", "ВПРАВО");
        expect(Token.TRANSPORT, "PLAY", "PAUSE", "STOP", "PLAY/PAUSE", "FF", "REW", "NEXT", "PREV");
    }

    @Test
    public void digitsAreDigitsInAnyScript() {
        expect(Token.DIGIT, "0", "1", "9", "10", "123");
        // Character.isDigit accepts Arabic-Indic too, and a key named ٣ is a
        // number key on somebody's remote.
        expect(Token.DIGIT, "٣");
    }

    /** The two cases the spec calls out by name, because both are easy to get wrong. */
    @Test
    public void orderingTraps() {
        assertEquals("POWER OFF must reach power before anything claims OFF",
                Token.POWER, KeyColor.of("POWER OFF"));
        assertEquals("CH UP must reach channel before navigation claims UP",
                Token.CHANNEL, KeyColor.of("CH UP"));
        assertEquals("CHAPTER must not be swallowed by a bare CH prefix",
                Token.NEUTRAL, KeyColor.of("CHAPTER"));
    }

    @Test
    public void normalisationTrimsCollapsesAndUppercases() {
        expect(Token.POWER, "  power  ", "Power", "pOwEr");
        expect(Token.POWER, "ВКЛ   ВЫКЛ");
        expect(Token.MUTE, "без   звука");
    }

    /**
     * Case folding must not depend on the phone's locale.
     *
     * Under a Turkish default locale {@code "i".toUpperCase()} is {@code "İ"},
     * which would stop this table matching on exactly the devices most likely to
     * be holding a Turkish remote. KeyColor pins Locale.ROOT; this proves it.
     *
     * {@code right} is the case that actually bites: it is the only token in the
     * whole table containing a Latin {@code i}, so with the default locale this
     * would fold to {@code RİGHT} and match nothing.
     */
    @Test
    public void turkishLocaleDoesNotBreakMatching() {
        Locale original = Locale.getDefault();
        try {
            Locale.setDefault(new Locale("tr", "TR"));
            assertEquals(Token.NAVIGATION, KeyColor.of("right"));
            assertEquals(Token.CONFIRM, KeyColor.of("Select"));
            assertEquals(Token.TRANSPORT, KeyColor.of("play"));
        } finally {
            Locale.setDefault(original);
        }
    }

    @Test
    public void unknownAndEmptyNamesAreNeutral() {
        expect(Token.NEUTRAL, "", "   ", "PIP", "AUX", "SLEEP", "画面", "TECLA");
        assertEquals(Token.NEUTRAL, KeyColor.of(null));
    }

    /**
     * The spec predicts roughly 35% of codes get colour. This checks the
     * implementation lands there rather than at 5% or 95% — either of which
     * would mean the table is being read very differently from how it was
     * measured, while every individual assertion above still passed.
     */
    @Test
    public void coverageIsInTheRangeTheSpecMeasured() {
        String[] sample = {
            // the groups the spec sizes, in rough proportion
            "1", "2", "3", "4", "5", "6", "7", "8", "9", "0",
            "UP", "DOWN", "LEFT", "RIGHT",
            "RED", "GREEN", "YELLOW", "BLUE",
            "VOL+", "VOL-", "MUTE",
            "PLAY", "PAUSE", "STOP",
            "POWER", "STANDBY",
            "CH+", "CH-", "OK",
            // and the long tail that should stay neutral
            "PIP", "AUX", "SLEEP", "MENU", "EXIT", "INFO", "GUIDE", "SOURCE",
            "ASPECT", "TEXT", "SUBTITLE", "AUDIO",
        };
        int coloured = 0;
        for (String name : sample) {
            Token token = KeyColor.of(name);
            if (token != Token.NEUTRAL && token != Token.DIGIT
                    && token != Token.NAVIGATION && token != Token.TRANSPORT) {
                coloured++;
            }
        }
        double share = (double) coloured / sample.length;
        assertTrue("filled share " + share + " is outside anything the spec would predict",
                share > 0.15 && share < 0.60);
    }
}
