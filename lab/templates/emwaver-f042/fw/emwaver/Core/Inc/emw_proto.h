#pragma once

// EMWaver binary command protocol (cmd lane: 18 bytes)
//
// Request: [opcode, args...]
// Response: [status, payload...]
// - status: 0x80 = OK, 0x81 = error
// - payload: command-specific (length is implied by the opcode and/or request)
// - responses are returned in the cmd lane of the next outgoing frame
//
// The terminal is host-side: the phone apps parse a small fixed vocabulary and
// emit the matching opcode. The firmware speaks binary only.

#include <stdint.h>

// Response status bytes are >= 0x80 so an "empty" cmd lane (all zeros) is unambiguous.
#define EMW_RESP_STATUS_OK  0x80u
#define EMW_RESP_STATUS_ERR 0x81u

#define EMW_RESP_MAX_PAYLOAD 17u

// ---------------------------------------------------------------------------
// Core
// ---------------------------------------------------------------------------

#define EMW_OP_VERSION 0x01u
#define EMW_OP_RESET   0x02u

// Name (persisted in the last flash page)
#define EMW_OP_NAME_GET 0x04u
#define EMW_OP_NAME_SET 0x05u

// Enter ROM DFU update mode. Destructive by design on the STM32F042: it erases
// the first four flash pages so the ROM empty-check falls through to the
// bootloader, then resets. The device stays in DFU until re-flashed.
#define EMW_OP_ENTER_DFU 0x06u

// Reads the MCU factory-programmed 96-bit unique ID.
#define EMW_OP_HARDWARE_UID_GET 0x08u

// Returns a board slug: "emwaver", "ism-waver", "rfid-waver" or "infrared-waver". Boards share
// one MCU and one firmware, so the slug comes from boot-time probes (CC1101,
// then the PA0 strap) rather than a build flag.
#define EMW_OP_BOARD_GET 0x09u

// ---------------------------------------------------------------------------
// Capture / replay — both boards
// ---------------------------------------------------------------------------

// Sampler: capture a 1-bit digital trace into the stream lane.
#define EMW_OP_SAMPLE 0x60u
#define EMW_SAMPLE_START 0x00u // (pin, tickUs)
#define EMW_SAMPLE_STOP  0x01u

// PWM: the IR carrier generator.
#define EMW_OP_PWM 0x70u
#define EMW_PWM_FREQ  0x00u // (u32 Hz)
#define EMW_PWM_WRITE 0x01u // (pin, u16 duty12, u32 Hz)
#define EMW_PWM_STOP  0x02u // (pin)

// Transmit: credit-paced replay of a captured bitstream.
#define EMW_OP_TRANSMIT 0x80u
#define EMW_TRANSMIT_START 0x00u // (pin, duty%, u32 freqHz, tickUs)
// pin 0-3: PA0-PA3 through TIM2, as always. Since fw 1.0.4 any other encoded pin except the SPI bus (PA4-PA7):
// duty 100 = flat (the pin itself follows the bits), duty 1-99 = carrier, only where the pin has a timer route
// (pwm_route_from_pin: PB6 TIM16 CH1N, PB7 TIM17 CH1N, PB8 TIM16 CH1).
#define EMW_TRANSMIT_STOP  0x01u

// ---------------------------------------------------------------------------
// CC1101 — ISM Waver only
//
// Replaces the generic SPI_XFER that used to live at 0x50. The register maths
// runs on-device, so a full register sweep is one round trip instead of ~75.
// ---------------------------------------------------------------------------

#define EMW_OP_CC1101 0x50u

#define EMW_CC1101_INIT       0x00u // -> partnum, version
#define EMW_CC1101_READ       0x01u // (addr) -> value
#define EMW_CC1101_WRITE      0x02u // (addr, value)
#define EMW_CC1101_STROBE     0x03u // (cmd) -> status byte
#define EMW_CC1101_READ_ALL   0x04u // -> 69 bytes over the stream lane
#define EMW_CC1101_GET_RF     0x05u // -> decoded radio state (15 bytes)
#define EMW_CC1101_SET_FREQ   0x06u // (u32 Hz)
#define EMW_CC1101_SET_MOD    0x07u // (mod) 2FSK=0 GFSK=1 ASK=3 4FSK=4 MSK=7
#define EMW_CC1101_SET_DRATE  0x08u // (u32 bps)
#define EMW_CC1101_SET_BW     0x09u // (u32 Hz)
#define EMW_CC1101_SET_DEV    0x0Au // (u32 Hz)
#define EMW_CC1101_SET_POWER  0x0Bu // (index 0..7 into -30/-20/-15/-10/0/5/7/10 dBm)
#define EMW_CC1101_PRESET     0x0Cu // (id) OOK_RX/OOK_TX/PKT_RX/PKT_TX/IDLE
#define EMW_CC1101_PKT_SEND   0x0Du // (len, data...)
#define EMW_CC1101_PKT_RECV   0x0Eu // -> len, rssi, lqi, payload...
#define EMW_CC1101_GDO_ASYNC  0x0Fu // (0|1) route demodulated OOK to GDO0
#define EMW_CC1101_GDO0_DRIVE 0x10u // (0|1) drive GDO0 low/high — manual OOK keying

// GDO0 (PA2) is a shared net, and which end drives it depends on the mode: in
// async RX the CC1101 drives it as serial data out, in async TX the MCU drives
// it as serial data in and the carrier is gated by its level. The direction is
// therefore owned by the preset, and GDO0_DRIVE only writes a level — it errors
// rather than seizing a pin the modem may be driving.

// EMW_CC1101_READ_ALL is larger than one response payload, so it is streamed
// out with this marker in the first byte of the stream lane.
#define EMW_STREAM_TAG_CC1101_SNAPSHOT 0xC1u

// ---------------------------------------------------------------------------
// RFID — RFID Waver, or an RC522 module on the EMWaver's header (1.0.4) (MFRC522, 13.56 MHz, MIFARE Classic)
//
// Every block transaction is self-contained on the device (REQA, anticollision,
// select, authenticate, transfer, halt), so the host never holds card state and
// a card leaving the field mid-sequence cannot wedge anything. A 16-byte block
// is the whole response payload; a write is too large for one request lane, so
// the data is staged first and WRITE consumes it.
// ---------------------------------------------------------------------------

#define EMW_OP_RFID 0x90u

#define EMW_RFID_INIT   0x00u // [cs, rst] -> version (0x91/0x92/0xB2)
// INIT's optional pins (fw 1.0.4) are encoded like every pin (PA0-15 = 0-15, PB0-15 = 16-31): 90 00 16 17 is an
// RC522 on the EMWaver's CN1 header (NSS PB6, RST PB7). No pins (both 0, i.e. 90 00) re-inits on the pins in use,
// PA4/PA3 from boot, and errs unless a reader answered before. cs == rst, a pin past PB15, or PA2-PA7 on a board
// with a CC1101 answer ERR without touching a pin.
#define EMW_RFID_FIELD  0x01u // (0|1) antenna off/on
#define EMW_RFID_SELECT 0x02u // -> atqa[2], uid[4], sak
#define EMW_RFID_READ   0x03u // (block, keyType 0x60|0x61, key[6]) -> data[16]
#define EMW_RFID_STAGE  0x04u // (data[16]) stage the next write
#define EMW_RFID_WRITE  0x05u // (block, keyType, key[6]) writes the staged block

// ERR responses carry one payload byte: an mfrc522_status_t.
// The EMWaver RFID module (1.0.5) plugs into CN1 with NSS on pin 4 (PA14) and RST on pin 3 (PB6): 90 00 0E 16.
// PA14 leaves SWCLK when INIT makes it an output (SWD is back after a reset); from boot it is pulled up so a header
// module stays deselected while the CC1101 talks.

// ---------------------------------------------------------------------------
// nRF24L01+ — a 2.4 GHz module on the EMWaver's CN1 header (fw 1.0.5)
//
// CN1 is the nRF24 module pinout: CE = PB6 (pin 3), CSN = PA14 (pin 4), SPI1 shared with the CC1101 (PA4 stays high;
// both chips run SPI mode 0 at 750 kHz), IRQ = PB7 (pin 8) unused (poll STATUS). Register access is built host-side
// from XFER; the firmware does what needs microsecond timing: the CE pulse and the RPD sweep.
// ---------------------------------------------------------------------------

#define EMW_OP_NRF24 0xA0u

#define EMW_NRF24_INIT 0x00u // [csn, ce] -> STATUS. A0 00 = CSN PA14, CE PB6 (same as A0 00 0E 16). Probes by
                             // writing SETUP_AW 1 then 3 and reading each back; ERR when nothing answers (pins
                             // released) or on cs == ce, a pin past PB15, PA2-PA7 with a CC1101. Leaves CONFIG 0x0C
                             // (powered down, CRC 2 bytes), STATUS flags cleared, FIFOs flushed, CE low.
#define EMW_NRF24_XFER 0x01u // (n 1..16, bytes[n]) -> rx[n]: one CSN-low transaction, bytes[0] the command
                             // (R_REGISTER 0x00|reg, W_REGISTER 0x20|reg, W_TX_PAYLOAD 0xA0, R_RX_PAYLOAD 0x61,
                             // FLUSH 0xE1/0xE2, NOP 0xFF), rx[0] = STATUS. Payloads are at most 15 bytes here.
#define EMW_NRF24_CE   0x02u // (0 low | 1 high | 2 a 20 us pulse) -> OK. Only this op leaves CE high.
#define EMW_NRF24_SCAN 0x03u // (passes 0..32, 0 = 1) -> OK {126, 8}, then 8 stream frames tagged
                             // EMW_STREAM_TAG_NRF24_SCAN, [tag, index, 16 counts] (the last 14): counts[ch] for
                             // RF_CH 0..125 = passes with RPD set (carrier >= -64 dBm). About 30 ms per pass. CONFIG
                             // and RF_CH are put back, CE ends low. Other subs ERR until an INIT answered.
#define EMW_STREAM_TAG_NRF24_SCAN 0xC2u
