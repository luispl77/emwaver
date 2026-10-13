/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.rfid;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * The RFID screen's rules, free of Android so they can be unit tested. The
 * strings and orderings are the contract in docs/rfid-gpio-waver.md ("The RFID
 * screen"); the iOS app implements the same table.
 */
public final class RfidLogic {

    public static final int BLOCKS = 64;
    public static final int SECTORS = 16;
    public static final int BLOCK_BYTES = 16;
    public static final int KEY_BYTES = 6;

    private RfidLogic() {
    }

    public static String errorText(int code) {
        switch (code) {
            case 1: return "No card in the field";
            case 2: return "Communication error";
            case 3: return "UID check failed";
            case 4: return "7- and 10-byte UID cards are not supported";
            case 5: return "Authentication failed (wrong key)";
            case 6: return "The card refused the write";
            default: return "No RFID reader answered";
        }
    }

    public static String cardType(int sak) {
        switch (sak) {
            case 0x08: return "MIFARE Classic 1K";
            case 0x18: return "MIFARE Classic 4K (only the first 1K is read)";
            case 0x09: return "MIFARE Mini";
            default: return String.format(Locale.US, "Unknown card (SAK %02X)", sak);
        }
    }

    public static boolean isTrailer(int block) {
        return block % 4 == 3;
    }

    // ---- Hex -----------------------------------------------------------

    /** Uppercase hex, no separators. */
    public static String hex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.US, "%02X", b & 0xFF));
        }
        return sb.toString();
    }

    /** Uppercase hex pairs separated by spaces, for display. */
    public static String hexPairs(byte[] bytes) {
        StringBuilder sb = new StringBuilder();
        for (byte b : bytes) {
            if (sb.length() > 0) {
                sb.append(' ');
            }
            sb.append(String.format(Locale.US, "%02X", b & 0xFF));
        }
        return sb.toString();
    }

    /** Exactly {@code bytes} bytes of hex, or null when the text is anything else. */
    public static byte[] parseHex(String text, int bytes) {
        if (text == null || text.length() != bytes * 2) {
            return null;
        }
        byte[] out = new byte[bytes];
        for (int i = 0; i < bytes; i++) {
            int hi = Character.digit(text.charAt(i * 2), 16);
            int lo = Character.digit(text.charAt(i * 2 + 1), 16);
            if (hi < 0 || lo < 0) {
                return null;
            }
            out[i] = (byte) (hi << 4 | lo);
        }
        return out;
    }

    // ---- Reading -------------------------------------------------------

    /**
     * A trailer reads back with key A as zeros. Writing the key that opened it
     * into bytes 0-5 means writing the dump back cannot lock the user out.
     */
    public static void fillTrailerKey(byte[] trailer, byte[] keyA) {
        System.arraycopy(keyA, 0, trailer, 0, KEY_BYTES);
    }

    public static int blocksRead(String[] blocks) {
        int n = 0;
        for (String b : blocks) {
            if (b != null) {
                n++;
            }
        }
        return n;
    }

    /** "52 of 64 blocks read; sectors 3, 7 locked with this key". */
    public static String readSummary(String[] blocks, List<Integer> lockedSectors) {
        String text = blocksRead(blocks) + " of " + BLOCKS + " blocks read";
        if (!lockedSectors.isEmpty()) {
            text += "; sectors " + join(lockedSectors) + " locked with this key";
        }
        return text;
    }

    // ---- Writing -------------------------------------------------------

    /**
     * The blocks to write, in order: sector by sector, data blocks first and the
     * trailer last. Unread blocks are always skipped; block 0 and trailers only
     * when asked for.
     */
    public static List<Integer> writePlan(String[] blocks, boolean includeBlock0,
                                          boolean includeTrailers) {
        List<Integer> plan = new ArrayList<>();
        for (int sector = 0; sector < SECTORS; sector++) {
            for (int i = 0; i < 4; i++) {
                int block = sector * 4 + i;
                boolean skip = blocks[block] == null
                        || (block == 0 && !includeBlock0)
                        || (isTrailer(block) && !includeTrailers);
                if (!skip) {
                    plan.add(block);
                }
            }
        }
        return plan;
    }

    /**
     * "Wrote 45 blocks; 2 failed: 8 (Authentication failed (wrong key)), 9 (…); the card
     * left the field at block 12". {@code stop} is why the write ended early, or null.
     */
    public static String writeResult(int written, List<Integer> failedBlocks,
                                     List<String> reasons, String stop) {
        StringBuilder sb = new StringBuilder("Wrote " + written + " blocks");
        if (!failedBlocks.isEmpty()) {
            sb.append("; ").append(failedBlocks.size()).append(" failed: ");
            for (int i = 0; i < failedBlocks.size(); i++) {
                if (i > 0) {
                    sb.append(", ");
                }
                sb.append(failedBlocks.get(i)).append(" (").append(reasons.get(i)).append(')');
            }
        }
        if (stop != null) {
            sb.append("; ").append(stop);
        }
        return sb.toString();
    }

    private static String join(List<Integer> values) {
        StringBuilder sb = new StringBuilder();
        for (int v : values) {
            if (sb.length() > 0) {
                sb.append(", ");
            }
            sb.append(v);
        }
        return sb.toString();
    }
}
