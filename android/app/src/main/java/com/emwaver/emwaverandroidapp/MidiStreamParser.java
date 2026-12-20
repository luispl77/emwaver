/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * SPDX-License-Identifier: MIT
 */

package com.emwaver.emwaverandroidapp;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * Splits a raw MIDI 1.0 byte stream into complete messages (SysEx reassembled across packets,
 * channel messages with running status, system common, and interleaved real-time bytes F8-FF).
 * Port of ios/EMWaver/Bridge/MidiStreamParser.swift.
 */
public final class MidiStreamParser {
    public static final int MAX_SYSEX_BYTES = 1 << 20;

    private byte[] sysex = new byte[64];
    private int sysexLen = 0;
    private boolean inSysex = false;

    private byte[] message = new byte[3];
    private int messageLen = 0;
    private int expected = 0;
    private int runningStatus = 0;

    public List<byte[]> feed(byte[] bytes) {
        return feed(bytes, 0, bytes == null ? 0 : bytes.length);
    }

    public List<byte[]> feed(byte[] bytes, int offset, int count) {
        List<byte[]> out = new ArrayList<>();
        if (bytes == null || count <= 0) return out;
        int end = Math.min(bytes.length, offset + count);

        for (int i = Math.max(0, offset); i < end; i++) {
            int b = bytes[i] & 0xFF;

            // Real-time messages are single bytes and may interleave anything.
            if (b >= 0xF8) {
                if (b != 0xF9 && b != 0xFD) {
                    out.add(new byte[] { (byte) b });
                }
                continue;
            }

            if (inSysex) {
                if (b < 0x80) {
                    if (sysexLen < MAX_SYSEX_BYTES) {
                        appendSysex((byte) b);
                    } else {
                        sysexLen = 0;
                        inSysex = false;
                    }
                    continue;
                }
                if (b == 0xF7) {
                    appendSysex((byte) b);
                    out.add(Arrays.copyOf(sysex, sysexLen));
                    sysexLen = 0;
                    inSysex = false;
                    continue;
                }
                // Any other status byte aborts the unterminated SysEx; process it below.
                sysexLen = 0;
                inSysex = false;
            }

            if (b == 0xF0) {
                inSysex = true;
                sysexLen = 0;
                appendSysex((byte) b);
                messageLen = 0;
                expected = 0;
                runningStatus = 0;
                continue;
            }

            if (b >= 0x80) {
                messageLen = 0;
                expected = 0;
                runningStatus = b < 0xF0 ? b : 0;
                if (b == 0xF7 || b == 0xF4 || b == 0xF5) continue;
                int len = lengthOfStatus(b);
                if (len == 1) {
                    out.add(new byte[] { (byte) b });
                } else {
                    message[0] = (byte) b;
                    messageLen = 1;
                    expected = len;
                }
                continue;
            }

            if (expected == 0) {
                if (runningStatus == 0) continue;
                message[0] = (byte) runningStatus;
                messageLen = 1;
                expected = lengthOfStatus(runningStatus);
            }
            message[messageLen++] = (byte) b;
            if (messageLen == expected) {
                out.add(Arrays.copyOf(message, messageLen));
                messageLen = 0;
                expected = 0;
            }
        }
        return out;
    }

    private void appendSysex(byte b) {
        if (sysexLen == sysex.length) {
            int next = Math.min(MAX_SYSEX_BYTES + 1, sysex.length * 2);
            sysex = Arrays.copyOf(sysex, next);
        }
        sysex[sysexLen++] = b;
    }

    public static int lengthOfStatus(int status) {
        switch (status & 0xF0) {
            case 0x80:
            case 0x90:
            case 0xA0:
            case 0xB0:
            case 0xE0:
                return 3;
            case 0xC0:
            case 0xD0:
                return 2;
            default:
                break;
        }
        switch (status) {
            case 0xF1:
            case 0xF3:
                return 2;
            case 0xF2:
                return 3;
            default:
                return 1;
        }
    }
}
