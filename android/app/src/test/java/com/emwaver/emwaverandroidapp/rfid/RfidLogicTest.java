/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.rfid;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/** Holds {@link RfidLogic} to "The RFID screen" in docs/rfid-gpio-waver.md. */
public class RfidLogicTest {

    private static final String BLOCK = "00112233445566778899AABBCCDDEEFF";

    private static String[] all() {
        String[] blocks = new String[RfidLogic.BLOCKS];
        Arrays.fill(blocks, BLOCK);
        return blocks;
    }

    @Test
    public void errorTexts() {
        assertEquals("No card in the field", RfidLogic.errorText(1));
        assertEquals("Communication error", RfidLogic.errorText(2));
        assertEquals("UID check failed", RfidLogic.errorText(3));
        assertEquals("7- and 10-byte UID cards are not supported", RfidLogic.errorText(4));
        assertEquals("Authentication failed (wrong key)", RfidLogic.errorText(5));
        assertEquals("The card refused the write", RfidLogic.errorText(6));
        assertEquals("No RFID reader answered", RfidLogic.errorText(0));
        assertEquals("No RFID reader answered", RfidLogic.errorText(99));
    }

    @Test
    public void cardTypeFromSak() {
        assertEquals("MIFARE Classic 1K", RfidLogic.cardType(0x08));
        assertTrue(RfidLogic.cardType(0x18).startsWith("MIFARE Classic 4K"));
        assertEquals("MIFARE Mini", RfidLogic.cardType(0x09));
        assertEquals("Unknown card (SAK 20)", RfidLogic.cardType(0x20));
    }

    @Test
    public void hexRoundTrip() {
        byte[] bytes = RfidLogic.parseHex("a1B2c3D4", 4);
        assertArrayEquals(new byte[]{(byte) 0xA1, (byte) 0xB2, (byte) 0xC3, (byte) 0xD4}, bytes);
        assertEquals("A1B2C3D4", RfidLogic.hex(bytes));
        assertEquals("A1 B2 C3 D4", RfidLogic.hexPairs(bytes));
        assertNull(RfidLogic.parseHex("A1B2C3", 4));
        assertNull(RfidLogic.parseHex("A1B2C3ZZ", 4));
        assertNull(RfidLogic.parseHex(null, 4));
    }

    @Test
    public void trailerKeyFill() {
        byte[] trailer = new byte[16];
        trailer[6] = (byte) 0xFF;
        RfidLogic.fillTrailerKey(trailer, new byte[]{1, 2, 3, 4, 5, 6});
        assertEquals("010203040506FF000000000000000000", RfidLogic.hex(trailer));
    }

    @Test
    public void trailersAreEveryFourth() {
        assertTrue(RfidLogic.isTrailer(3));
        assertTrue(RfidLogic.isTrailer(63));
        assertTrue(!RfidLogic.isTrailer(0) && !RfidLogic.isTrailer(4) && !RfidLogic.isTrailer(62));
    }

    @Test
    public void planDefaultsSkipBlock0AndTrailers() {
        List<Integer> plan = RfidLogic.writePlan(all(), false, false);
        assertEquals(64 - 1 - 16, plan.size());
        assertEquals(Integer.valueOf(1), plan.get(0));
        assertTrue(!plan.contains(0) && !plan.contains(3) && !plan.contains(63));
    }

    @Test
    public void planWritesDataBeforeTheTrailerWithinEachSector() {
        List<Integer> plan = RfidLogic.writePlan(all(), true, true);
        assertEquals(64, plan.size());
        assertEquals(Arrays.asList(0, 1, 2, 3, 4, 5, 6, 7), plan.subList(0, 8));
        assertEquals(Integer.valueOf(63), plan.get(63));
    }

    @Test
    public void planAlwaysSkipsUnreadBlocks() {
        String[] blocks = all();
        blocks[1] = null;
        blocks[7] = null;
        List<Integer> plan = RfidLogic.writePlan(blocks, true, true);
        assertEquals(62, plan.size());
        assertTrue(!plan.contains(1) && !plan.contains(7));
    }

    @Test
    public void readSummary() {
        String[] blocks = all();
        for (int b : new int[]{12, 13, 14, 15, 28, 29, 30, 31}) {
            blocks[b] = null;
        }
        assertEquals("56 of 64 blocks read; sectors 3, 7 locked with this key",
                RfidLogic.readSummary(blocks, Arrays.asList(3, 7)));
        assertEquals("64 of 64 blocks read",
                RfidLogic.readSummary(all(), Collections.<Integer>emptyList()));
    }

    @Test
    public void writeResult() {
        List<Integer> none = Collections.<Integer>emptyList();
        List<String> noReasons = Collections.<String>emptyList();
        assertEquals("Wrote 45 blocks", RfidLogic.writeResult(45, none, noReasons, null));
        assertEquals("Wrote 45 blocks; 2 failed: 8 (Authentication failed (wrong key)), "
                        + "9 (The card refused the write)",
                RfidLogic.writeResult(45, Arrays.asList(8, 9),
                        Arrays.asList(RfidLogic.errorText(5), RfidLogic.errorText(6)), null));
        assertEquals("Wrote 3 blocks; 1 failed: 2 (Communication error); "
                        + "the card left the field at block 5",
                RfidLogic.writeResult(3, Arrays.asList(2), Arrays.asList(RfidLogic.errorText(2)),
                        "the card left the field at block 5"));
        assertEquals("Wrote 0 blocks; no response from device",
                RfidLogic.writeResult(0, none, noReasons, "no response from device"));
    }
}
