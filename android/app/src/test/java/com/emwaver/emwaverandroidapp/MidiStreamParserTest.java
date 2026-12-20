package com.emwaver.emwaverandroidapp;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.util.List;
import org.junit.Test;

public class MidiStreamParserTest {
    @Test
    public void reassemblesSplitSysexWithInterleavedRealtime() {
        MidiStreamParser parser = new MidiStreamParser();
        List<byte[]> a = parser.feed(new byte[] { (byte) 0xF0, 0x7D, 'E' });
        assertTrue(a.isEmpty());

        List<byte[]> b = parser.feed(new byte[] { 'M', (byte) 0xF8, 'W', 0x01, (byte) 0xF7 });
        assertEquals(2, b.size());
        assertArrayEquals(new byte[] { (byte) 0xF8 }, b.get(0));
        assertArrayEquals(new byte[] { (byte) 0xF0, 0x7D, 'E', 'M', 'W', 0x01, (byte) 0xF7 }, b.get(1));
    }

    @Test
    public void handlesRunningStatusAndChannelMessages() {
        MidiStreamParser parser = new MidiStreamParser();
        List<byte[]> msgs = parser.feed(new byte[] {
            (byte) 0x90, 0x3C, 0x7F,
            0x40, 0x64,
            (byte) 0xC0, 0x05
        });
        assertEquals(3, msgs.size());
        assertArrayEquals(new byte[] { (byte) 0x90, 0x3C, 0x7F }, msgs.get(0));
        assertArrayEquals(new byte[] { (byte) 0x90, 0x40, 0x64 }, msgs.get(1));
        assertArrayEquals(new byte[] { (byte) 0xC0, 0x05 }, msgs.get(2));
    }

    @Test
    public void abortsUnterminatedSysexOnNewStatus() {
        MidiStreamParser parser = new MidiStreamParser();
        List<byte[]> msgs = parser.feed(new byte[] {
            (byte) 0xF0, 0x7D, 0x01,
            (byte) 0xB0, 0x07, 0x7F
        });
        assertEquals(1, msgs.size());
        assertArrayEquals(new byte[] { (byte) 0xB0, 0x07, 0x7F }, msgs.get(0));
    }
}
