/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp;

import com.emwaver.emwaverandroidapp.rfid.RfidLogic;

import java.util.Arrays;

/**
 * Typed access to the firmware's binary opcode protocol.
 *
 * Every screen talks to the device through this class rather than assembling
 * command bytes itself. The CC1101 register maths lives in firmware now
 * (Core/Src/emw_cc1101.c), so what used to be a screenful of SPI header
 * fiddling per operation is a single call here.
 *
 * Frame shape, unchanged from the transport the apps have always spoken:
 *   request  [opcode, args...]           in the 18-byte command lane
 *   response [status, payload...]        status 0x80 = OK, 0x81 = error
 */
public final class EmwDevice {

    // ---- Core ----------------------------------------------------------
    public static final int OP_VERSION = 0x01;
    public static final int OP_RESET = 0x02;
    public static final int OP_NAME_GET = 0x04;
    public static final int OP_NAME_SET = 0x05;
    public static final int OP_ENTER_DFU = 0x06;
    public static final int OP_UID_GET = 0x08;
    public static final int OP_BOARD_GET = 0x09;

    // ---- CC1101 (ISM Waver only) ---------------------------------------
    public static final int OP_CC1101 = 0x50;
    public static final int CC_INIT = 0x00;
    public static final int CC_READ = 0x01;
    public static final int CC_WRITE = 0x02;
    public static final int CC_STROBE = 0x03;
    public static final int CC_READ_ALL = 0x04;
    public static final int CC_GET_RF = 0x05;
    public static final int CC_SET_FREQ = 0x06;
    public static final int CC_SET_MOD = 0x07;
    public static final int CC_SET_DRATE = 0x08;
    public static final int CC_SET_BW = 0x09;
    public static final int CC_SET_DEV = 0x0A;
    public static final int CC_SET_POWER = 0x0B;
    public static final int CC_PRESET = 0x0C;
    public static final int CC_PKT_SEND = 0x0D;
    public static final int CC_PKT_RECV = 0x0E;
    public static final int CC_GDO_ASYNC = 0x0F;
    public static final int CC_GDO0_DRIVE = 0x10;

    // ---- Capture / replay ----------------------------------------------
    public static final int OP_SAMPLE = 0x60;
    public static final int SAMPLE_START = 0x00;
    public static final int SAMPLE_STOP = 0x01;

    public static final int OP_PWM = 0x70;
    public static final int PWM_FREQ = 0x00;
    public static final int PWM_WRITE = 0x01;
    public static final int PWM_STOP = 0x02;

    public static final int OP_TRANSMIT = 0x80;
    public static final int TRANSMIT_START = 0x00;
    public static final int TRANSMIT_STOP = 0x01;

    // ---- RFID (RFID Waver only; MFRC522, 13.56 MHz) --------------------
    public static final int OP_RFID = 0x90;
    public static final int RFID_INIT = 0x00;
    public static final int RFID_FIELD = 0x01;
    public static final int RFID_SELECT = 0x02;
    public static final int RFID_READ = 0x03;
    public static final int RFID_STAGE = 0x04;
    public static final int RFID_WRITE = 0x05;
    public static final int RFID_KEY_A = 0x60;
    public static final int RFID_KEY_B = 0x61;

    public static final int STATUS_OK = 0x80;
    public static final int STATUS_ERR = 0x81;

    /** Stream-lane tag for a chunked CC1101 register snapshot. */
    public static final int STREAM_TAG_CC1101_SNAPSHOT = 0xC1;

    /** 47 config + 14 status + 8 PATABLE. */
    public static final int CC1101_SNAPSHOT_SIZE = 69;

    /** Bounded by the 18-byte command lane. */
    public static final int CC1101_PKT_MAX = 14;

    // ---- Presets -------------------------------------------------------
    public static final int PRESET_OOK_RX = 0;
    public static final int PRESET_OOK_TX = 1;
    public static final int PRESET_PKT_RX = 2;
    public static final int PRESET_PKT_TX = 3;
    public static final int PRESET_IDLE = 4;

    // ---- Modulation (MDMCFG2 bits 6:4) ---------------------------------
    public static final int MOD_2FSK = 0;
    public static final int MOD_GFSK = 1;
    public static final int MOD_ASK = 3;
    public static final int MOD_4FSK = 4;
    public static final int MOD_MSK = 7;

    /** Selectable TX levels; the index is what SET_POWER takes. */
    public static final int[] POWER_LEVELS_DBM = {-30, -20, -15, -10, 0, 5, 7, 10};

    // ---- Board pin encoding (0..15 = PA0..PA15, 16..31 = PB0..PB15) -----
    public static final int PIN_IR_RX = 1;   // PA1
    public static final int PIN_IR_TX = 2;   // PA2, TIM2 CH3 on the Infrared Waver
    public static final int PIN_IR_TX_EMWAVER = 0; // PA0, TIM2 CH1 — PA2 is GDO0 there
    public static final int PIN_GDO0 = 2;    // PA2 on the ISM Waver
    public static final int PIN_GDO2 = 3;    // PA3

    public static final String BOARD_ISM = "ism-waver";
    public static final String BOARD_INFRARED = "infrared-waver";
    public static final String BOARD_EMWAVER = "emwaver";
    public static final String BOARD_RFID = "rfid-waver";

    private static final int DEFAULT_TIMEOUT_MS = 2000;

    private final DeviceConnectionService connection;

    public EmwDevice(DeviceConnectionService connection) {
        this.connection = connection;
    }

    /** Raised when the device answers with the error status or does not answer. */
    public static class DeviceException extends Exception {
        public DeviceException(String message) {
            super(message);
        }
    }

    // ---------------------------------------------------------------
    // Transport
    // ---------------------------------------------------------------

    /**
     * The 0x90 group's error: ERR carries one payload byte, the reason, which
     * {@link #call} drops. Code 0 means the reader itself did not answer.
     */
    public static final class RfidException extends DeviceException {
        public final int code;

        public RfidException(int code) {
            super(RfidLogic.errorText(code));
            this.code = code;
        }
    }

    /**
     * Send a command and return its payload (the response minus the status
     * byte). Throws when the device reports an error or does not answer.
     */
    public byte[] call(byte[] command, int expectedPayload) throws DeviceException {
        return send(command, false);
    }

    private byte[] send(byte[] command, boolean keepErrorCode) throws DeviceException {
        // The transport always returns the whole response lane, zero-padded.
        byte[] response = connection.sendCommand(command, DEFAULT_TIMEOUT_MS);
        if (response == null || response.length < 1) {
            return failed("no response from device");
        }
        int status = response[0] & 0xFF;
        if (status != STATUS_OK) {
            if (keepErrorCode && status == STATUS_ERR) {
                throw new RfidException(response.length > 1 ? response[1] & 0xFF : 0);
            }
            return failed(status == STATUS_ERR
                    ? "device rejected the command"
                    : "unexpected status 0x" + Integer.toHexString(status));
        }
        byte[] payload = new byte[Math.max(0, response.length - 1)];
        System.arraycopy(response, 1, payload, 0, payload.length);
        return payload;
    }

    private byte[] failed(String reason) throws DeviceException {
        throw new DeviceException(reason);
    }

    private static byte[] frame(int... bytes) {
        byte[] out = new byte[bytes.length];
        for (int i = 0; i < bytes.length; i++) {
            out[i] = (byte) (bytes[i] & 0xFF);
        }
        return out;
    }

    /** Little-endian u32, the argument encoding every SET_* opcode uses. */
    private static byte[] frameU32(int opcode, int sub, long value) {
        return frame(opcode, sub,
                (int) (value & 0xFF),
                (int) ((value >> 8) & 0xFF),
                (int) ((value >> 16) & 0xFF),
                (int) ((value >> 24) & 0xFF));
    }

    private static long readU32(byte[] b, int offset) {
        return (b[offset] & 0xFFL)
                | ((b[offset + 1] & 0xFFL) << 8)
                | ((b[offset + 2] & 0xFFL) << 16)
                | ((b[offset + 3] & 0xFFL) << 24);
    }

    private static int readU16(byte[] b, int offset) {
        return (b[offset] & 0xFF) | ((b[offset + 1] & 0xFF) << 8);
    }

    // ---------------------------------------------------------------
    // Core
    // ---------------------------------------------------------------

    /** Firmware version as "major.minor.patch". */
    public String version() throws DeviceException {
        byte[] p = call(frame(OP_VERSION), 3);
        if (p.length < 3) {
            return failedString("short version response");
        }
        return (p[0] & 0xFF) + "." + (p[1] & 0xFF) + "." + (p[2] & 0xFF);
    }

    /**
     * "emwaver", "ism-waver", "infrared-waver" or "rfid-waver". Every board runs the same
     * firmware; the slug comes from boot-time probes (CC1101, then a PA0 strap).
     */
    public String board() throws DeviceException {
        byte[] p = call(frame(OP_BOARD_GET), 16);
        return new String(p, java.nio.charset.StandardCharsets.US_ASCII).trim();
    }

    public boolean hasRadio() {
        try {
            String b = board();
            return BOARD_ISM.equals(b) || BOARD_EMWAVER.equals(b);
        } catch (DeviceException e) {
            return false;
        }
    }

    public int irTxPin() throws DeviceException {
        return BOARD_EMWAVER.equals(board()) ? PIN_IR_TX_EMWAVER : PIN_IR_TX;
    }

    public String name() throws DeviceException {
        byte[] p = call(frame(OP_NAME_GET), 17);
        return new String(p, java.nio.charset.StandardCharsets.US_ASCII).trim();
    }

    public void setName(String name) throws DeviceException {
        byte[] raw = name.getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        int len = Math.min(raw.length, 16);
        byte[] cmd = new byte[2 + len];
        cmd[0] = (byte) OP_NAME_SET;
        cmd[1] = (byte) len;
        System.arraycopy(raw, 0, cmd, 2, len);
        call(cmd, 0);
    }

    public String hardwareUid() throws DeviceException {
        byte[] p = call(frame(OP_UID_GET), 12);
        StringBuilder sb = new StringBuilder();
        for (byte b : p) {
            sb.append(String.format("%02X", b));
        }
        return sb.toString();
    }

    public void reset() throws DeviceException {
        call(frame(OP_RESET), 0);
    }

    /**
     * Enter the ROM DFU bootloader. Destructive: this erases the start of flash
     * so the ROM empty-check falls through, and the device stays in DFU until it
     * is re-flashed. Recovery runs from the web flasher.
     */
    public void enterDfu() throws DeviceException {
        call(frame(OP_ENTER_DFU), 0);
    }

    // ---------------------------------------------------------------
    // CC1101
    // ---------------------------------------------------------------

    /** Returns {partnum, version}; a healthy CC1101 answers {0x00, 0x14}. */
    public int[] cc1101Init() throws DeviceException {
        byte[] p = call(frame(OP_CC1101, CC_INIT), 2);
        if (p.length < 2) {
            throw new DeviceException("short CC1101 identity response");
        }
        return new int[]{p[0] & 0xFF, p[1] & 0xFF};
    }

    public int cc1101Read(int addr) throws DeviceException {
        byte[] p = call(frame(OP_CC1101, CC_READ, addr), 1);
        if (p.length < 1) {
            throw new DeviceException("short register read");
        }
        return p[0] & 0xFF;
    }

    public void cc1101Write(int addr, int value) throws DeviceException {
        call(frame(OP_CC1101, CC_WRITE, addr, value), 0);
    }

    public int cc1101Strobe(int cmd) throws DeviceException {
        byte[] p = call(frame(OP_CC1101, CC_STROBE, cmd), 1);
        return p.length > 0 ? (p[0] & 0xFF) : 0;
    }

    public void cc1101SetFrequencyHz(long hz) throws DeviceException {
        call(frameU32(OP_CC1101, CC_SET_FREQ, hz), 0);
    }

    public void cc1101SetModulation(int mod) throws DeviceException {
        call(frame(OP_CC1101, CC_SET_MOD, mod), 0);
    }

    public void cc1101SetDataRate(long bps) throws DeviceException {
        call(frameU32(OP_CC1101, CC_SET_DRATE, bps), 0);
    }

    public void cc1101SetBandwidthHz(long hz) throws DeviceException {
        call(frameU32(OP_CC1101, CC_SET_BW, hz), 0);
    }

    public void cc1101SetDeviationHz(long hz) throws DeviceException {
        call(frameU32(OP_CC1101, CC_SET_DEV, hz), 0);
    }

    /** index is into {@link #POWER_LEVELS_DBM}. */
    public void cc1101SetPowerIndex(int index) throws DeviceException {
        call(frame(OP_CC1101, CC_SET_POWER, index), 0);
    }

    public void cc1101Preset(int presetId) throws DeviceException {
        call(frame(OP_CC1101, CC_PRESET, presetId), 0);
    }

    /** Route the demodulated OOK bitstream to GDO0 so the sampler can read it. */
    public void cc1101GdoAsync(boolean on) throws DeviceException {
        call(frame(OP_CC1101, CC_GDO_ASYNC, on ? 1 : 0), 0);
    }

    /**
     * Drive GDO0 (PA2) high or low — manual OOK keying, so high is carrier on.
     *
     * <p>Only valid once the OOK TX preset has handed the pin to the MCU. In RX
     * the CC1101 is driving that net, and the firmware answers with an error
     * rather than fighting it, so a failure here means "Init TX first".
     */
    public void cc1101Gdo0Drive(boolean high) throws DeviceException {
        call(frame(OP_CC1101, CC_GDO0_DRIVE, high ? 1 : 0), 0);
    }

    /** Decoded radio state, as returned by GET_RF. */
    public static final class RadioState {
        public long frequencyHz;
        public long dataRateBps;
        public int bandwidthKHz;
        public int deviationHz;
        public int modulation;
        public int powerDbm;
        public int marcState;

        public String modulationLabel() {
            switch (modulation) {
                case MOD_2FSK: return "2-FSK";
                case MOD_GFSK: return "GFSK";
                case MOD_ASK: return "ASK/OOK";
                case MOD_4FSK: return "4-FSK";
                case MOD_MSK: return "MSK";
                default: return "mod " + modulation;
            }
        }
    }

    public RadioState cc1101GetRf() throws DeviceException {
        byte[] p = call(frame(OP_CC1101, CC_GET_RF), 15);
        if (p.length < 15) {
            throw new DeviceException("short RF state response");
        }
        RadioState s = new RadioState();
        s.frequencyHz = readU32(p, 0);
        s.dataRateBps = readU32(p, 4);
        s.bandwidthKHz = readU16(p, 8);
        s.deviationHz = readU16(p, 10) * 100;
        s.modulation = p[12] & 0xFF;
        s.powerDbm = p[13]; // signed
        s.marcState = p[14] & 0xFF;
        return s;
    }

    /**
     * Ask for the full register snapshot. The command lane answers with
     * {total, chunkCount} and the bytes themselves arrive over the stream lane,
     * so the caller collects them through {@link #assembleSnapshot}.
     *
     * @return the number of stream chunks to expect
     */
    public int cc1101RequestSnapshot() throws DeviceException {
        byte[] p = call(frame(OP_CC1101, CC_READ_ALL), 2);
        if (p.length < 2) {
            throw new DeviceException("short snapshot header");
        }
        return p[1] & 0xFF;
    }

    /**
     * Fold one stream-lane frame into a snapshot buffer.
     *
     * @return true when the frame was a snapshot chunk and was consumed
     */
    public static boolean assembleSnapshot(byte[] streamLane, byte[] into) {
        if (streamLane == null || streamLane.length < 2 || into == null) {
            return false;
        }
        if ((streamLane[0] & 0xFF) != STREAM_TAG_CC1101_SNAPSHOT) {
            return false;
        }
        int chunk = streamLane[1] & 0xFF;
        int offset = chunk * 16;
        int available = Math.min(streamLane.length - 2, into.length - offset);
        if (offset < 0 || available <= 0) {
            return false;
        }
        System.arraycopy(streamLane, 2, into, offset, available);
        return true;
    }

    public void cc1101PacketSend(byte[] payload) throws DeviceException {
        int len = Math.min(payload.length, CC1101_PKT_MAX);
        byte[] cmd = new byte[3 + len];
        cmd[0] = (byte) OP_CC1101;
        cmd[1] = (byte) CC_PKT_SEND;
        cmd[2] = (byte) len;
        System.arraycopy(payload, 0, cmd, 3, len);
        call(cmd, 0);
    }

    /** A received packet, or null when nothing was waiting. */
    public static final class Packet {
        public byte[] data;
        public int rssi;
        public int lqi;
    }

    public Packet cc1101PacketReceive() throws DeviceException {
        byte[] p = call(frame(OP_CC1101, CC_PKT_RECV), 3 + CC1101_PKT_MAX);
        if (p.length < 3) {
            return null;
        }
        int len = p[0] & 0xFF;
        if (len == 0) {
            return null;
        }
        Packet packet = new Packet();
        packet.rssi = p[1] & 0xFF;
        packet.lqi = p[2] & 0xFF;
        packet.data = new byte[Math.min(len, Math.max(0, p.length - 3))];
        System.arraycopy(p, 3, packet.data, 0, packet.data.length);
        return packet;
    }

    // ---------------------------------------------------------------
    // RFID
    // ---------------------------------------------------------------

    private byte[] rfidCall(int sub, int payloadBytes, int... args) throws DeviceException {
        byte[] command = new byte[2 + args.length];
        command[0] = (byte) OP_RFID;
        command[1] = (byte) sub;
        for (int i = 0; i < args.length; i++) {
            command[2 + i] = (byte) args[i];
        }
        return rfidCall(command, payloadBytes);
    }

    private byte[] rfidCall(byte[] command, int payloadBytes) throws DeviceException {
        byte[] p = send(command, true);
        if (p.length < payloadBytes) {
            throw new DeviceException("short RFID response");
        }
        return Arrays.copyOf(p, payloadBytes);
    }

    /** The MFRC522 version byte (0x91, 0x92 or 0xB2). */
    public int rfidInit() throws DeviceException {
        return rfidCall(RFID_INIT, 1)[0] & 0xFF;
    }

    public void rfidField(boolean on) throws DeviceException {
        rfidCall(RFID_FIELD, 0, on ? 1 : 0);
    }

    /** ATQA[2], UID[4], SAK. */
    public byte[] rfidSelect() throws DeviceException {
        return rfidCall(RFID_SELECT, 7);
    }

    /** One block, authenticated with the key; keyType is {@link #RFID_KEY_A} or {@link #RFID_KEY_B}. */
    public byte[] rfidRead(int block, int keyType, byte[] key) throws DeviceException {
        return rfidCall(rfidBlockCommand(RFID_READ, block, keyType, key), 16);
    }

    /** STAGE the 16 data bytes, then WRITE them to the block: a write is 26 bytes of arguments. */
    public void rfidWrite(int block, int keyType, byte[] key, byte[] data) throws DeviceException {
        if (data.length != 16) {
            throw new IllegalArgumentException("a block is 16 bytes");
        }
        byte[] stage = new byte[2 + 16];
        stage[0] = (byte) OP_RFID;
        stage[1] = (byte) RFID_STAGE;
        System.arraycopy(data, 0, stage, 2, 16);
        rfidCall(stage, 0);
        rfidCall(rfidBlockCommand(RFID_WRITE, block, keyType, key), 0);
    }

    private static byte[] rfidBlockCommand(int sub, int block, int keyType, byte[] key) {
        if (key.length != 6) {
            throw new IllegalArgumentException("a key is 6 bytes");
        }
        byte[] command = new byte[4 + 6];
        command[0] = (byte) OP_RFID;
        command[1] = (byte) sub;
        command[2] = (byte) block;
        command[3] = (byte) keyType;
        System.arraycopy(key, 0, command, 4, 6);
        return command;
    }

    // ---------------------------------------------------------------
    // Capture / replay
    // ---------------------------------------------------------------

    /** Start sampling `pin` at `tickUs` per bit; samples arrive on the stream lane. */
    public void sampleStart(int pin, int tickUs) throws DeviceException {
        call(frame(OP_SAMPLE, SAMPLE_START, pin, tickUs), 0);
    }

    public void sampleStop() throws DeviceException {
        call(frame(OP_SAMPLE, SAMPLE_STOP), 0);
    }

    /**
     * Open a replay window. The reply carries the device's TX ring size, which
     * paces how much data may be pushed before waiting for credit.
     */
    public int transmitStart(int pin, int dutyPercent, long carrierHz, int tickUs)
            throws DeviceException {
        byte[] cmd = frame(OP_TRANSMIT, TRANSMIT_START, pin, dutyPercent,
                (int) (carrierHz & 0xFF),
                (int) ((carrierHz >> 8) & 0xFF),
                (int) ((carrierHz >> 16) & 0xFF),
                (int) ((carrierHz >> 24) & 0xFF),
                tickUs);
        byte[] p = call(cmd, 4);
        return p.length >= 4 ? (int) readU32(p, 0) : 0;
    }

    public void transmitStop() throws DeviceException {
        call(frame(OP_TRANSMIT, TRANSMIT_STOP), 0);
    }

    public void pwmFrequency(long hz, int dutyPercent) throws DeviceException {
        byte[] cmd = frame(OP_PWM, PWM_FREQ,
                (int) (hz & 0xFF), (int) ((hz >> 8) & 0xFF),
                (int) ((hz >> 16) & 0xFF), (int) ((hz >> 24) & 0xFF),
                dutyPercent);
        call(cmd, 0);
    }

    public void pwmStop(int pin) throws DeviceException {
        call(frame(OP_PWM, PWM_STOP, pin), 0);
    }

    private String failedString(String reason) throws DeviceException {
        throw new DeviceException(reason);
    }
}
