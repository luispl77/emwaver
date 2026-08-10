/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.signal;

import java.util.Locale;

/**
 * Renders a key's native protocol frame into signed-microsecond pulses.
 *
 * This replaces the round trip to IrpTransmogrifier. A key is {protocol, code} —
 * the real captured frame — and rendering is always the same three steps: emit
 * the leader, shift the frame's bits out MSB-first with the protocol's own bit
 * timings, emit the trailer. The frame is never decomposed into address and
 * command, because the stored bits are already the air order; taking them apart
 * would rebuild the protocol/device/subdevice/function wrapper this product
 * deliberately removed.
 *
 * Output is positive = mark, negative = space — the same representation
 * {@link Timings} consumes and that IrpTransmogrifier used to emit, so the
 * transmit path below this is unchanged.
 *
 * Every timing here is quoted from IrpTransmogrifier's IrpProtocols.xml 1.2.14.
 * The sourcing, the identification of REC80 as Kaseikyo, and the measured
 * stored-versus-on-air bit widths are all in docs/ir-protocols.md — read that
 * before changing a number in this file.
 *
 * Kept byte-identical in behaviour to the iOS IrProtocol.swift, and held to the
 * shared fixture docs/ir-protocol-vectors.json, where this Java is the
 * reference. Change both together.
 */
public final class IrProtocol {

    private IrProtocol() {
    }

    /** A rendered frame, ready for {@link Timings#toBytes}. */
    public static final class Rendered {
        public final int[] pulsesUs;
        public final int carrierHz;

        Rendered(int[] pulsesUs, int carrierHz) {
            this.pulsesUs = pulsesUs;
            this.carrierHz = carrierHz;
        }
    }

    /** Thrown for a protocol we do not render, or a code that does not fit it. */
    public static final class UnsupportedCodeException extends IllegalArgumentException {
        public UnsupportedCodeException(String message) {
            super(message);
        }
    }

    // ------------------------------------------------------------------ specs

    /**
     * How the stored hex maps onto the bits that go on the air. Measured across
     * the whole corpus; hex width times four is right for 92.5% of codes and
     * wrong for the rest.
     */
    private enum Align {
        /** The stored width is the on-air width. */
        AS_IS,
        /** 15 bits stored left-aligned in 16: drop the low bit. */
        TOP_15,
    }

    /**
     * A pulse-distance or pulse-width protocol: leader, bits, trailer. Times are
     * in units of {@link #unitUs} except the leader, which some protocols state
     * in microseconds directly.
     */
    private static final class Spec {
        final int carrierHz;
        final int unitUs;
        final int leadMarkUs;
        final int leadSpaceUs;
        final int zeroMark;
        final int zeroSpace;
        final int oneMark;
        final int oneSpace;
        final boolean trailerMark;
        final int bits;
        final Align align;

        Spec(int carrierHz, int unitUs, int leadMarkUnits, int leadSpaceUnits,
             int zeroMark, int zeroSpace, int oneMark, int oneSpace,
             boolean trailerMark, int bits, Align align) {
            this.carrierHz = carrierHz;
            this.unitUs = unitUs;
            this.leadMarkUs = leadMarkUnits * unitUs;
            this.leadSpaceUs = leadSpaceUnits * unitUs;
            this.zeroMark = zeroMark;
            this.zeroSpace = zeroSpace;
            this.oneMark = oneMark;
            this.oneSpace = oneSpace;
            this.trailerMark = trailerMark;
            this.bits = bits;
            this.align = align;
        }
    }

    // {38.4k,564}<1,-1|1,-3>(16,-8,...,1) and the NECx pair with an 8,-8 leader.
    private static final Spec NEC = new Spec(38400, 564, 16, 8, 1, 1, 1, 3, true, 32, Align.AS_IS);
    private static final Spec NECX = new Spec(38400, 564, 8, 8, 1, 1, 1, 3, true, 32, Align.AS_IS);
    // {40k,564} — NEC's frame at Pioneer's carrier.
    private static final Spec PIONEER = new Spec(40000, 564, 16, 8, 1, 1, 1, 3, true, 32, Align.AS_IS);
    // {37.9k,527,33%}<1,-1|1,-3>(16,-8,D:8,F:8,1)
    private static final Spec JVC = new Spec(37900, 527, 16, 8, 1, 1, 1, 3, true, 16, Align.AS_IS);
    // {40k,600}<1,-1|2,-1>(4,-1,...) — pulse-width, and no trailer mark.
    private static final Spec SONY15 = new Spec(40000, 600, 4, 1, 1, 1, 2, 1, false, 15, Align.TOP_15);
    private static final Spec SONY20 = new Spec(40000, 600, 4, 1, 1, 1, 2, 1, false, 20, Align.AS_IS);
    // {38k,264}<1,-3|1,-7>(...) — no leader at all.
    private static final Spec SHARP = new Spec(38000, 264, 0, 0, 1, 3, 1, 7, true, 15, Align.TOP_15);
    private static final Spec DENON = new Spec(38000, 264, 0, 0, 1, 3, 1, 7, true, 15, Align.TOP_15);
    // {37k,432}<1,-1|1,-3>(8,-4,...,1) — REC80 in this database is Kaseikyo.
    private static final Spec KASEIKYO = new Spec(37000, 432, 8, 4, 1, 1, 1, 3, true, 48, Align.AS_IS);

    // ---------------------------------------------------------------- entry

    /** True when {@link #render} can produce a waveform for this key. */
    public static boolean isSupported(String protocol, String codeHex) {
        try {
            render(protocol, codeHex);
            return true;
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    /**
     * Render {@code codeHex} as {@code protocol}.
     *
     * @throws UnsupportedCodeException for RCC2026, for the truncated 32-bit
     *         REC80 captures, and for anything malformed. A remote that admits
     *         it cannot transmit beats one that emits a plausible wrong
     *         waveform, so this never falls back to a guess.
     */
    public static Rendered render(String protocol, String codeHex) {
        String name = protocol == null ? "" : protocol.trim();
        String hex = codeHex == null ? "" : codeHex.trim().toUpperCase(Locale.US);
        if (hex.isEmpty() || !hex.matches("[0-9A-F]+")) {
            throw new UnsupportedCodeException("not a hex code: " + codeHex);
        }

        switch (name) {
            case "NEC":
            case "NEC2":
            case "Medion":  // nine codes, all structurally valid NEC frames
                return pulse(NEC, hex);
            case "NECx1":
            case "NECx2":
                return pulse(NECX, hex);
            case "Pioneer":
                return pulse(PIONEER, hex);
            case "JVC":
                return pulse(JVC, hex);
            case "SONY15":
                return pulse(SONY15, hex);
            case "SONY20":
                return pulse(SONY20, hex);
            case "Sharp":
                return pulse(SHARP, hex);
            case "Denon":
                return pulse(DENON, hex);
            case "REC80":
                if (hex.length() != 12) {
                    // Kaseikyo is a 48-bit frame; a 32-bit one is a truncated
                    // capture, and none of them are valid NEC either.
                    throw new UnsupportedCodeException(
                            "REC80 code is " + (hex.length() * 4) + " bits, not a complete 48-bit Kaseikyo frame");
                }
                return pulse(KASEIKYO, hex);
            case "Proton":
                return proton(hex);
            case "Samsung36":
                return samsung36(hex);
            case "RC5":
                // 24 codes, and the stored values are not RC5 frames: an RC5
                // frame opens with a 1 start bit, but these are small integers
                // (0x0C, 0x0D, 0x10) zero-padded into 32 bits, so the top bits
                // are 0 and the frame never decodes. Whatever they are, they are
                // not something to guess at for 0.01% of the corpus.
                throw new UnsupportedCodeException("RC5 codes in this database are not RC5 frames");
            case "RC6":
                return rc6(hex, 0);
            default:
                throw new UnsupportedCodeException("unsupported protocol: " + name);
        }
    }

    // ------------------------------------------------------------ generic

    /** Extract the on-air bits from the stored hex, per the protocol's rule. */
    private static long bitsOf(Spec spec, String hex) {
        long raw;
        try {
            raw = Long.parseLong(hex, 16);
        } catch (NumberFormatException e) {
            throw new UnsupportedCodeException("code does not fit: " + hex);
        }
        switch (spec.align) {
            case TOP_15:
                if (hex.length() != 4) {
                    throw new UnsupportedCodeException("expected 4 hex digits, got " + hex.length());
                }
                return raw >>> 1;
            case AS_IS:
            default:
                if (hex.length() * 4 != spec.bits) {
                    throw new UnsupportedCodeException(
                            "expected " + spec.bits + " bits, got " + (hex.length() * 4));
                }
                return raw;
        }
    }

    /** Leader, bits MSB-first, trailer. */
    private static Rendered pulse(Spec spec, String hex) {
        long value = bitsOf(spec, hex);
        Pulses out = new Pulses(2 + spec.bits * 2 + 1);

        if (spec.leadMarkUs > 0) {
            out.mark(spec.leadMarkUs);
            out.space(spec.leadSpaceUs);
        }
        for (int i = spec.bits - 1; i >= 0; i--) {
            boolean one = ((value >>> i) & 1L) != 0;
            out.mark((one ? spec.oneMark : spec.zeroMark) * spec.unitUs);
            out.space((one ? spec.oneSpace : spec.zeroSpace) * spec.unitUs);
        }
        if (spec.trailerMark) {
            out.mark(spec.unitUs);
        }
        return new Rendered(out.toArray(), spec.carrierHz);
    }

    // ------------------------------------------------------- special cases

    /**
     * {38.5k,500}<1,-1|1,-3>(16,-8,D:8,1,-8,F:8,1) — a mid-frame gap splits the
     * two payload bytes.
     */
    private static Rendered proton(String hex) {
        if (hex.length() != 4) {
            throw new UnsupportedCodeException("Proton expects 16 bits, got " + (hex.length() * 4));
        }
        final int unit = 500;
        int value = Integer.parseInt(hex, 16);
        Pulses out = new Pulses(48);

        out.mark(16 * unit);
        out.space(8 * unit);
        emitBits(out, value >>> 8, 8, unit, 1, 1, 1, 3);
        out.mark(unit);
        out.space(8 * unit);
        emitBits(out, value & 0xFF, 8, unit, 1, 1, 1, 3);
        out.mark(unit);
        return new Rendered(out.toArray(), 38500);
    }

    /**
     * {37.9k,560,33%}<1,-1|1,-3>(4500u,-4500u,D:8,S:8,1,-9,E:4,F:8,~F:8,1)
     *
     * 36 bits go on the air but only 28 are stored — the missing byte is the
     * redundant ~F complement, recomputed here. That reading is an inference,
     * not a proof; see docs/ir-protocols.md.
     */
    private static Rendered samsung36(String hex) {
        if (hex.length() != 7) {
            throw new UnsupportedCodeException("Samsung36 expects 28 stored bits, got " + (hex.length() * 4));
        }
        final int unit = 560;
        int value = Integer.parseInt(hex, 16);      // D:8 S:8 E:4 F:8
        int ds = (value >>> 12) & 0xFFFF;
        int e = (value >>> 8) & 0x0F;
        int f = value & 0xFF;

        Pulses out = new Pulses(96);
        out.mark(4500);
        out.space(4500);
        emitBits(out, ds, 16, unit, 1, 1, 1, 3);
        out.mark(unit);
        out.space(9 * unit);
        emitBits(out, e, 4, unit, 1, 1, 1, 3);
        emitBits(out, f, 8, unit, 1, 1, 1, 3);
        emitBits(out, (~f) & 0xFF, 8, unit, 1, 1, 1, 3);
        out.mark(unit);
        return new Rendered(out.toArray(), 37900);
    }


    /**
     * {36k,444,msb}<-1,1|1,-1>(6,-2,1:1,0:3,<-2,2|2,-2>(T:1),D:8,F:8)
     *
     * Only D:8,F:8 are stored, so the leader, the start bit, the three-bit mode
     * field and the double-width toggle are synthesised. The toggle flips on
     * each fresh press of a key — that is how an RC6 receiver tells a new press
     * from a held one — so the caller owns it.
     */
    private static Rendered rc6(String hex, int toggle) {
        if (hex.length() != 4) {
            throw new UnsupportedCodeException("RC6 expects 16 bits, got " + (hex.length() * 4));
        }
        final int unit = 444;
        int value = Integer.parseInt(hex, 16);
        Pulses out = new Pulses(96);

        out.mark(6 * unit);
        out.space(2 * unit);
        manchester(out, 1, unit);               // start bit
        for (int i = 0; i < 3; i++) {
            manchester(out, 0, unit);           // mode 0
        }
        // The trailer bit is carried at double width.
        if ((toggle & 1) != 0) {
            out.mark(2 * unit);
            out.space(2 * unit);
        } else {
            out.space(2 * unit);
            out.mark(2 * unit);
        }
        for (int i = 15; i >= 0; i--) {
            manchester(out, (value >>> i) & 1, unit);
        }
        return new Rendered(out.toArray(), 36000);
    }

    /** RC6's convention: a one is mark-then-space. */
    private static void manchester(Pulses out, int bit, int unit) {
        if (bit != 0) {
            out.mark(unit);
            out.space(unit);
        } else {
            out.space(unit);
            out.mark(unit);
        }
    }

    private static void emitBits(Pulses out, int value, int count, int unit,
                                 int zeroMark, int zeroSpace, int oneMark, int oneSpace) {
        for (int i = count - 1; i >= 0; i--) {
            boolean one = ((value >>> i) & 1) != 0;
            out.mark((one ? oneMark : zeroMark) * unit);
            out.space((one ? oneSpace : zeroSpace) * unit);
        }
    }

    // ------------------------------------------------------------ builder

    /**
     * Accumulates signed µs, merging runs of the same sign so the output is a
     * clean alternation — RC5 and RC6 produce adjacent same-sign halves at every
     * bit boundary, and {@link Timings#fromBytes} would never round-trip them.
     */
    private static final class Pulses {
        private int[] buf;
        private int count;

        Pulses(int capacity) {
            buf = new int[Math.max(8, capacity)];
        }

        void mark(int us) {
            add(us);
        }

        void space(int us) {
            add(-us);
        }

        private void add(int us) {
            if (us == 0) {
                return;
            }
            if (count > 0 && (buf[count - 1] > 0) == (us > 0)) {
                buf[count - 1] += us;
                return;
            }
            if (count == buf.length) {
                int[] bigger = new int[buf.length * 2];
                System.arraycopy(buf, 0, bigger, 0, buf.length);
                buf = bigger;
            }
            buf[count++] = us;
        }

        int[] toArray() {
            int[] out = new int[count];
            System.arraycopy(buf, 0, out, 0, count);
            return out;
        }
    }
}
