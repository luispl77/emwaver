/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Arrays;

/**
 * The Android half of the SysEx protocol tests.
 *
 * The first three cases are ports of {@code ios/EMWaverTests/UsbMidiSysexTests.swift}
 * and must stay in step with it: both apps speak the same mini-frame tunnel to
 * the same firmware, so a divergence here is a divergence on the wire.
 *
 * The operations are named differently on the two platforms — Swift
 * {@code encodeSuperframe}/{@code decodeSysexToSuperframe}, Java
 * {@link UsbMidiSysex#encodeFrame}/{@link UsbMidiSysex#decodeSysexToFrame} —
 * so these are ports by behaviour, not by name.
 *
 * Pure logic, no Android framework: this runs as a JVM unit test.
 */
public class UsbMidiSysexTest {

    /** The 42 encoded bytes between the 5-byte header and the F7 terminator. */
    private static byte[] payloadOf(byte[] sysex) {
        return Arrays.copyOfRange(sysex, 5, sysex.length - 1);
    }

    private static int u(byte b) {
        return b & 0xFF;
    }

    // --- Ports of the iOS cases ---

    @Test
    public void encodeZerosIsExpected() {
        byte[] frame = new byte[UsbMidiSysex.FRAME_SIZE];

        byte[] sysex = UsbMidiSysex.encodeFrame(frame);
        assertNotNull("encodeFrame returned null", sysex);

        // 5 header + 42 payload + 1 footer = 48
        assertEquals(48, sysex.length);
        assertEquals(0xF0, u(sysex[0]));
        assertEquals(0x7D, u(sysex[1]));
        assertEquals(0x45, u(sysex[2])); // 'E'
        assertEquals(0x4D, u(sysex[3])); // 'M'
        assertEquals(0x57, u(sysex[4])); // 'W'
        assertEquals(0xF7, u(sysex[sysex.length - 1]));

        byte[] payload = payloadOf(sysex);
        assertEquals(42, payload.length);
        for (byte b : payload) {
            assertEquals(0x00, u(b));
        }

        assertArrayEquals(frame, UsbMidiSysex.decodeSysexToFrame(sysex));
    }

    @Test
    public void encodeSetsPrefixBitsForHighBytes() {
        byte[] frame = new byte[UsbMidiSysex.FRAME_SIZE];
        frame[0] = (byte) 0x80;
        frame[2] = (byte) 0xFF;
        frame[6] = (byte) 0x81;
        // A byte in the second lane (index 18).
        frame[18] = (byte) 0x82;

        byte[] sysex = UsbMidiSysex.encodeFrame(frame);
        assertNotNull("encodeFrame returned null", sysex);

        byte[] payload = payloadOf(sysex);
        // First group is prefix + 7 bytes.
        // High bits set for indices 0,2,6 => prefix bits 0,2,6 => 0b0100_0101 = 0x45
        assertEquals(0x45, u(payload[0]));
        assertEquals(0x00, u(payload[1])); // 0x80 -> 0x00
        assertEquals(0x7F, u(payload[3])); // 0xFF -> 0x7F
        assertEquals(0x01, u(payload[7])); // 0x81 -> 0x01

        // Byte 18 is in group 2 (18 / 7 = 2 remainder 4).
        // Group 2 prefix is at payload index 16 (2 * 8).
        // Within the group, byte 18 is index 4 (remainder), so data byte at 16 + 1 + 4 = 21.
        // Prefix should have bit 4 set -> 0x10.
        assertEquals(0x10, u(payload[16]));
        assertEquals(0x02, u(payload[21])); // 0x82 -> 0x02

        assertArrayEquals(frame, UsbMidiSysex.decodeSysexToFrame(sysex));
    }

    @Test
    public void decodeRejectsWrongHeader() {
        byte[] frame = new byte[UsbMidiSysex.FRAME_SIZE];
        byte[] sysex = UsbMidiSysex.encodeFrame(frame);
        assertNotNull(sysex);

        byte[] broken = sysex.clone();
        broken[2] = 0x00;
        assertNull(UsbMidiSysex.decodeSysexToFrame(broken));
    }

    // --- The rest of the Java surface ---

    /**
     * Every byte value survives the round trip, including the 0x80..0xFF half
     * the 7-bit encoding exists to carry.
     */
    @Test
    public void roundTripsEveryByteValue() {
        for (int offset = 0; offset < 256; offset += UsbMidiSysex.FRAME_SIZE) {
            byte[] frame = new byte[UsbMidiSysex.FRAME_SIZE];
            for (int i = 0; i < frame.length; i++) {
                frame[i] = (byte) ((offset + i) & 0xFF);
            }

            byte[] sysex = UsbMidiSysex.encodeFrame(frame);
            assertNotNull("encodeFrame returned null at offset " + offset, sysex);
            assertEquals(48, sysex.length);

            // Nothing on the wire may have the high bit set except F0 and F7.
            for (byte b : payloadOf(sysex)) {
                assertTrue("payload byte is not 7-bit clean", u(b) <= 0x7F);
            }

            assertArrayEquals(frame, UsbMidiSysex.decodeSysexToFrame(sysex));
        }
    }

    @Test
    public void encodeLanesMatchesConcatenatedFrame() {
        byte[] cmd = new byte[UsbMidiSysex.LANE_SIZE];
        byte[] stream = new byte[UsbMidiSysex.LANE_SIZE];
        for (int i = 0; i < UsbMidiSysex.LANE_SIZE; i++) {
            cmd[i] = (byte) (0x80 + i);
            stream[i] = (byte) (0x10 + i);
        }

        byte[] frame = new byte[UsbMidiSysex.FRAME_SIZE];
        System.arraycopy(cmd, 0, frame, 0, UsbMidiSysex.LANE_SIZE);
        System.arraycopy(stream, 0, frame, UsbMidiSysex.LANE_SIZE, UsbMidiSysex.LANE_SIZE);

        assertArrayEquals(UsbMidiSysex.encodeFrame(frame), UsbMidiSysex.encodeLanes(cmd, stream));

        byte[] decoded = UsbMidiSysex.decodeSysexToFrame(UsbMidiSysex.encodeLanes(cmd, stream));
        assertNotNull(decoded);
        assertArrayEquals(cmd, Arrays.copyOfRange(decoded, 0, UsbMidiSysex.LANE_SIZE));
        assertArrayEquals(stream, Arrays.copyOfRange(decoded, UsbMidiSysex.LANE_SIZE, UsbMidiSysex.FRAME_SIZE));
    }

    @Test
    public void encodeRejectsWrongSizedInput() {
        assertNull(UsbMidiSysex.encodeFrame(null));
        assertNull(UsbMidiSysex.encodeFrame(new byte[UsbMidiSysex.FRAME_SIZE - 1]));
        assertNull(UsbMidiSysex.encodeFrame(new byte[UsbMidiSysex.FRAME_SIZE + 1]));

        assertNull(UsbMidiSysex.encodeLanes(null, new byte[UsbMidiSysex.LANE_SIZE]));
        assertNull(UsbMidiSysex.encodeLanes(new byte[UsbMidiSysex.LANE_SIZE], null));
        assertNull(UsbMidiSysex.encodeLanes(new byte[UsbMidiSysex.LANE_SIZE - 1],
                new byte[UsbMidiSysex.LANE_SIZE]));
        assertNull(UsbMidiSysex.encodeLanes(new byte[UsbMidiSysex.LANE_SIZE],
                new byte[UsbMidiSysex.FRAME_SIZE]));
    }

    /**
     * A malformed frame must decode to null rather than to a plausible-looking
     * one — the app treats a non-null decode as a message from the device.
     */
    @Test
    public void decodeRejectsMalformedFrames() {
        byte[] good = UsbMidiSysex.encodeFrame(new byte[UsbMidiSysex.FRAME_SIZE]);
        assertNotNull(good);

        assertNull(UsbMidiSysex.decodeSysexToFrame(null));
        assertNull(UsbMidiSysex.decodeSysexToFrame(new byte[0]));
        assertNull(UsbMidiSysex.decodeSysexToFrame(Arrays.copyOf(good, good.length - 1)));
        assertNull(UsbMidiSysex.decodeSysexToFrame(Arrays.copyOf(good, good.length + 1)));

        byte[] noStart = good.clone();
        noStart[0] = 0x00;
        assertNull(UsbMidiSysex.decodeSysexToFrame(noStart));

        byte[] wrongManufacturer = good.clone();
        wrongManufacturer[1] = 0x7E;
        assertNull(UsbMidiSysex.decodeSysexToFrame(wrongManufacturer));

        byte[] wrongMagicM = good.clone();
        wrongMagicM[3] = 0x00;
        assertNull(UsbMidiSysex.decodeSysexToFrame(wrongMagicM));

        byte[] wrongMagicW = good.clone();
        wrongMagicW[4] = 0x00;
        assertNull(UsbMidiSysex.decodeSysexToFrame(wrongMagicW));

        byte[] noTerminator = good.clone();
        noTerminator[noTerminator.length - 1] = 0x00;
        assertNull(UsbMidiSysex.decodeSysexToFrame(noTerminator));
    }
}
