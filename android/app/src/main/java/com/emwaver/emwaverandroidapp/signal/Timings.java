/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.signal;

/**
 * The bridge between the device's packed capture buffer (1 bit per sample,
 * LSB-first, 8 samples per byte) and signed-microsecond pulse lists.
 *
 * Positive = mark (carrier gated on), negative = space. This is the same
 * representation IrpTransmogrifier emits, so the IR path and the raw sub-GHz
 * path share one conversion.
 *
 * Kept byte-identical to the iOS Timings.swift, and those two are now the whole
 * set: the web copy (web/lib/emwaver/signal/timings.ts) was deleted in d8d8f119
 * when emwaver.ai shrank to public pages, the IR API and the flasher. Change
 * Java and Swift together.
 */
public final class Timings {

    private Timings() {
    }

    /**
     * Quantise a signed-µs pulse list into packed sample bytes at
     * {@code periodUs} per sample, bounded to {@code maxBytes}.
     */
    public static byte[] toBytes(int[] pulsesUs, int periodUs, int maxBytes) {
        int period = Math.max(1, periodUs);
        int maxBits = maxBytes * 8;

        int total = 0;
        for (int us : pulsesUs) {
            total += Math.max(0, Math.round(Math.abs(us) / (float) period));
            if (total >= maxBits) {
                total = maxBits;
                break;
            }
        }

        byte[] out = new byte[(total + 7) / 8];
        int bit = 0;
        for (int us : pulsesUs) {
            if (bit >= total) {
                break;
            }
            boolean high = us > 0;
            int run = Math.max(0, Math.round(Math.abs(us) / (float) period));
            run = Math.min(run, total - bit);
            if (high) {
                for (int j = 0; j < run; j++) {
                    int index = bit + j;
                    out[index >> 3] |= (byte) (1 << (index & 7));
                }
            }
            bit += run;
        }
        return out;
    }

    /**
     * Run-length encode a packed sample buffer back into signed-µs pulses.
     * Lossy by the tick size, which is the inverse of {@link #toBytes}.
     */
    public static int[] fromBytes(byte[] buffer, int periodUs) {
        int period = Math.max(1, periodUs);
        if (buffer == null || buffer.length == 0) {
            return new int[0];
        }

        int bitCount = buffer.length * 8;
        int[] pulses = new int[bitCount];
        int count = 0;

        int current = buffer[0] & 1;
        int run = 1;
        for (int i = 1; i < bitCount; i++) {
            int value = (buffer[i >> 3] >> (i & 7)) & 1;
            if (value == current) {
                run++;
            } else {
                pulses[count++] = current == 1 ? run * period : -(run * period);
                current = value;
                run = 1;
            }
        }
        pulses[count++] = current == 1 ? run * period : -(run * period);

        int[] out = new int[count];
        System.arraycopy(pulses, 0, out, 0, count);
        return out;
    }

    /** Parse "9000 -4500 560 -560" into signed µs, dropping zeros. */
    public static int[] parse(String text) {
        if (text == null) {
            return new int[0];
        }
        String[] tokens = text.trim().split("[\\s,]+");
        int[] parsed = new int[tokens.length];
        int count = 0;
        for (String token : tokens) {
            if (token.isEmpty()) {
                continue;
            }
            try {
                int value = Integer.parseInt(token);
                if (value != 0) {
                    parsed[count++] = value;
                }
            } catch (NumberFormatException ignored) {
                // Skip anything that is not a number, as the reference does.
            }
        }
        int[] out = new int[count];
        System.arraycopy(parsed, 0, out, 0, count);
        return out;
    }

    public static String format(int[] pulsesUs) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < pulsesUs.length; i++) {
            if (i > 0) {
                sb.append(' ');
            }
            sb.append(pulsesUs[i]);
        }
        return sb.toString();
    }
}
