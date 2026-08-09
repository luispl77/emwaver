/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp;

import java.util.Locale;

/**
 * The terminal on the Home screen.
 *
 * The firmware speaks binary only — there is no command parser on the device
 * any more. This class is the whole terminal: it accepts a small fixed
 * vocabulary, emits the matching opcode, and pretty-prints the response. The
 * command set is deliberately closed; anything outside it is rejected rather
 * than forwarded, so the terminal can never put the device in a state the rest
 * of the app does not understand.
 */
public final class EmwTerminal {

    private final EmwDevice device;

    public EmwTerminal(EmwDevice device) {
        this.device = device;
    }

    public static final String HELP =
            "version                     firmware version\n"
          + "board                       board type\n"
          + "name [<new name>]           read or set the device name\n"
          + "uid                         MCU unique id\n"
          + "reset                       restart the device\n"
          + "dfu                         enter ROM DFU (destructive; needs a re-flash)\n"
          + "\n"
          + "cc1101 init                 probe the radio\n"
          + "cc1101 read <addr>          read a register (hex or decimal)\n"
          + "cc1101 write <addr> <val>   write a register\n"
          + "cc1101 strobe <cmd>         issue a command strobe\n"
          + "cc1101 rf                   decoded radio state\n"
          + "cc1101 freq <hz|mhz>        set the carrier\n"
          + "cc1101 mod <2fsk|gfsk|ask|4fsk|msk>\n"
          + "cc1101 drate <bps>          set the data rate\n"
          + "cc1101 bw <hz>              set RX bandwidth\n"
          + "cc1101 dev <hz>             set deviation\n"
          + "cc1101 power <dbm>          -30 -20 -15 -10 0 5 7 10\n"
          + "cc1101 async <on|off>       route demodulated OOK to GDO0\n"
          + "cc1101 gdo0 <high|low>      key GDO0 by hand (after preset ook_tx)\n"
          + "\n"
          + "preset <ook_rx|ook_tx|pkt_rx|pkt_tx|idle>\n"
          + "sample start [pin] [tickUs] / sample stop\n"
          + "help";

    /** Run one line and return what should be printed. Never throws. */
    public String run(String line) {
        if (line == null) {
            return "";
        }
        String trimmed = line.trim();
        if (trimmed.isEmpty()) {
            return "";
        }

        String[] parts = trimmed.split("\\s+");
        String verb = parts[0].toLowerCase(Locale.US);

        try {
            switch (verb) {
                case "help":
                case "?":
                    return HELP;
                case "version":
                    return device.version();
                case "board":
                    return device.board();
                case "uid":
                    return device.hardwareUid();
                case "name":
                    if (parts.length == 1) {
                        String name = device.name();
                        return name.isEmpty() ? "(unset)" : name;
                    }
                    device.setName(trimmed.substring(verb.length()).trim());
                    return "ok";
                case "reset":
                    device.reset();
                    return "resetting";
                case "dfu":
                    device.enterDfu();
                    return "entering DFU — the device now needs a re-flash from the web flasher";
                case "cc1101":
                    return cc1101(parts);
                case "preset":
                    return preset(parts);
                case "sample":
                    return sample(parts);
                default:
                    return "unknown command: " + verb + " (try 'help')";
            }
        } catch (EmwDevice.DeviceException e) {
            return "error: " + e.getMessage();
        } catch (IllegalArgumentException e) {
            return "error: " + e.getMessage();
        }
    }

    private String cc1101(String[] parts) throws EmwDevice.DeviceException {
        if (parts.length < 2) {
            return "usage: cc1101 <init|read|write|strobe|rf|freq|mod|drate|bw|dev|power|async|gdo0>";
        }
        String sub = parts[1].toLowerCase(Locale.US);
        switch (sub) {
            case "init": {
                int[] id = device.cc1101Init();
                return String.format(Locale.US, "partnum 0x%02X  version 0x%02X%s",
                        id[0], id[1],
                        (id[0] == 0x00 && id[1] == 0x14) ? "  (ok)" : "  (unexpected)");
            }
            case "read": {
                requireArgs(parts, 3, "cc1101 read <addr>");
                int addr = parseNumber(parts[2]);
                return String.format(Locale.US, "0x%02X = 0x%02X", addr, device.cc1101Read(addr));
            }
            case "write": {
                requireArgs(parts, 4, "cc1101 write <addr> <value>");
                device.cc1101Write(parseNumber(parts[2]), parseNumber(parts[3]));
                return "ok";
            }
            case "strobe": {
                requireArgs(parts, 3, "cc1101 strobe <cmd>");
                return String.format(Locale.US, "status 0x%02X",
                        device.cc1101Strobe(parseNumber(parts[2])));
            }
            case "rf": {
                EmwDevice.RadioState s = device.cc1101GetRf();
                return String.format(Locale.US,
                        "%.5f MHz  %s  %d bps  bw %d kHz  dev %.1f kHz  %+d dBm  marc 0x%02X",
                        s.frequencyHz / 1e6, s.modulationLabel(), s.dataRateBps,
                        s.bandwidthKHz, s.deviationHz / 1000.0, s.powerDbm, s.marcState);
            }
            case "freq": {
                requireArgs(parts, 3, "cc1101 freq <hz|mhz>");
                device.cc1101SetFrequencyHz(parseFrequencyHz(parts[2]));
                return "ok";
            }
            case "mod": {
                requireArgs(parts, 3, "cc1101 mod <2fsk|gfsk|ask|4fsk|msk>");
                device.cc1101SetModulation(parseModulation(parts[2]));
                return "ok";
            }
            case "drate": {
                requireArgs(parts, 3, "cc1101 drate <bps>");
                device.cc1101SetDataRate(parseNumber(parts[2]));
                return "ok";
            }
            case "bw": {
                requireArgs(parts, 3, "cc1101 bw <hz>");
                device.cc1101SetBandwidthHz(parseNumber(parts[2]));
                return "ok";
            }
            case "dev": {
                requireArgs(parts, 3, "cc1101 dev <hz>");
                device.cc1101SetDeviationHz(parseNumber(parts[2]));
                return "ok";
            }
            case "power": {
                requireArgs(parts, 3, "cc1101 power <dbm>");
                device.cc1101SetPowerIndex(powerIndexForDbm(parseNumber(parts[2])));
                return "ok";
            }
            case "async": {
                requireArgs(parts, 3, "cc1101 async <on|off>");
                device.cc1101GdoAsync(parseOnOff(parts[2]));
                return "ok";
            }
            case "gdo0": {
                requireArgs(parts, 3, "cc1101 gdo0 <high|low>");
                device.cc1101Gdo0Drive(parseHighLow(parts[2]));
                return "ok";
            }
            default:
                return "unknown cc1101 subcommand: " + sub;
        }
    }

    private String preset(String[] parts) throws EmwDevice.DeviceException {
        requireArgs(parts, 2, "preset <ook_rx|ook_tx|pkt_rx|pkt_tx|idle>");
        String id = parts[1].toLowerCase(Locale.US);
        int preset;
        switch (id) {
            case "ook_rx": preset = EmwDevice.PRESET_OOK_RX; break;
            case "ook_tx": preset = EmwDevice.PRESET_OOK_TX; break;
            case "pkt_rx": preset = EmwDevice.PRESET_PKT_RX; break;
            case "pkt_tx": preset = EmwDevice.PRESET_PKT_TX; break;
            case "idle": preset = EmwDevice.PRESET_IDLE; break;
            default: return "unknown preset: " + id;
        }
        device.cc1101Preset(preset);
        return "ok";
    }

    private String sample(String[] parts) throws EmwDevice.DeviceException {
        requireArgs(parts, 2, "sample <start|stop>");
        String action = parts[1].toLowerCase(Locale.US);
        if ("stop".equals(action)) {
            device.sampleStop();
            return "ok";
        }
        if ("start".equals(action)) {
            int pin = parts.length > 2 ? parseNumber(parts[2]) : EmwDevice.PIN_GDO0;
            int tick = parts.length > 3 ? parseNumber(parts[3]) : 5;
            device.sampleStart(pin, tick);
            return "sampling pin " + pin + " at " + tick + " us/bit";
        }
        return "usage: sample <start|stop>";
    }

    // ---------------------------------------------------------------
    // Parsing
    // ---------------------------------------------------------------

    private static void requireArgs(String[] parts, int needed, String usage) {
        if (parts.length < needed) {
            throw new IllegalArgumentException("usage: " + usage);
        }
    }

    /** Accepts decimal or 0x-prefixed hex. */
    static int parseNumber(String token) {
        String t = token.trim().toLowerCase(Locale.US);
        boolean negative = t.startsWith("-");
        if (negative) {
            t = t.substring(1);
        }
        int value;
        try {
            value = t.startsWith("0x")
                    ? Integer.parseInt(t.substring(2), 16)
                    : Integer.parseInt(t);
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException("not a number: " + token);
        }
        return negative ? -value : value;
    }

    /** "433920000", "433.92", and "433.92mhz" all mean the same carrier. */
    static long parseFrequencyHz(String token) {
        String t = token.trim().toLowerCase(Locale.US).replace("hz", "");
        boolean mhz = t.endsWith("m");
        if (mhz) {
            t = t.substring(0, t.length() - 1);
        }
        try {
            double value = Double.parseDouble(t);
            // A bare number below 1000 is only sensible as MHz.
            if (mhz || value < 1000.0) {
                return Math.round(value * 1e6);
            }
            return Math.round(value);
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException("not a frequency: " + token);
        }
    }

    static int parseModulation(String token) {
        switch (token.trim().toLowerCase(Locale.US)) {
            case "2fsk": case "fsk": return EmwDevice.MOD_2FSK;
            case "gfsk": return EmwDevice.MOD_GFSK;
            case "ask": case "ook": case "ask/ook": return EmwDevice.MOD_ASK;
            case "4fsk": return EmwDevice.MOD_4FSK;
            case "msk": return EmwDevice.MOD_MSK;
            default: throw new IllegalArgumentException("unknown modulation: " + token);
        }
    }

    /** Pin levels read as high/low rather than on/off, so the error says so. */
    static boolean parseHighLow(String token) {
        String t = token.trim().toLowerCase(Locale.US);
        if ("high".equals(t) || "1".equals(t)) return true;
        if ("low".equals(t) || "0".equals(t)) return false;
        throw new IllegalArgumentException("expected high or low, got: " + token);
    }

    static boolean parseOnOff(String token) {
        String t = token.trim().toLowerCase(Locale.US);
        if ("on".equals(t) || "1".equals(t) || "true".equals(t)) return true;
        if ("off".equals(t) || "0".equals(t) || "false".equals(t)) return false;
        throw new IllegalArgumentException("expected on or off, got: " + token);
    }

    static int powerIndexForDbm(int dbm) {
        for (int i = 0; i < EmwDevice.POWER_LEVELS_DBM.length; i++) {
            if (EmwDevice.POWER_LEVELS_DBM[i] == dbm) {
                return i;
            }
        }
        throw new IllegalArgumentException(
                "power must be one of -30 -20 -15 -10 0 5 7 10 dBm, got " + dbm);
    }
}
