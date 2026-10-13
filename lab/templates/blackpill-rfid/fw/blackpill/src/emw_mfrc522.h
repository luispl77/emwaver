#pragma once

// MFRC522 13.56 MHz reader driver (RFID Waver).
//
// Ported from the MFRC522 driver that shipped in the old emwaver-rfid-firmware
// (stm/emwaver-rfid-firmware, last present in fca4737c), which is what cloned
// MIFARE Classic cards from the Android app. The driver is the same chip
// sequence — REQA, anticollision, select, authenticate, read/write — with the
// pieces that were fragile fixed: a wall-clock deadline instead of a spin count,
// the write ACK nibble actually checked, and explicit status codes.
//
// ISO14443A cascade level 1 only (4-byte UIDs), which is every MIFARE Classic
// 1K/4K card. 7- and 10-byte UIDs are reported as unsupported, not misread.
//
// The chip shares SPI1 and PA4 (NSS) with the CC1101 footprint; the two are
// never fitted on the same board.

#include <stdbool.h>
#include <stdint.h>

// RFID Waver signal map (STM32F042G6U6, GPIO Waver U4/U2 headers):
//   PA4 SDA (NSS)   PA5 SCK   PA6 MISO   PA7 MOSI   — SPI1, mode 0
//   PA3 RST         — MFRC522 NRSTPD, low = power-down
//   PA2 IRQ         — not used by this driver (polled)
#define MFRC522_RST_PORT GPIOA
#define MFRC522_RST_PIN  GPIO_PIN_3

typedef enum {
    MFRC522_OK = 0,
    MFRC522_ERR_NOTAG,       // no card answered (timeout)
    MFRC522_ERR_PROTOCOL,    // collision / parity / framing error
    MFRC522_ERR_UID,         // UID check byte mismatch
    MFRC522_ERR_UNSUPPORTED, // 7/10-byte UID (cascade tag)
    MFRC522_ERR_AUTH,        // key rejected
    MFRC522_ERR_NAK,         // card answered, but with a NAK
} mfrc522_status_t;

// MIFARE Classic key slot, as sent on the wire.
#define MFRC522_KEY_A 0x60u
#define MFRC522_KEY_B 0x61u

typedef struct {
    uint8_t atqa[2];
    uint8_t uid[4];
    uint8_t sak;
} mfrc522_card_t;

// Probe the chip, reset it and switch the field on. Returns true and the
// VersionReg value (0x91 / 0x92 / 0xB2) when an MFRC522 answers.
bool mfrc522_init(uint8_t *out_version);
bool mfrc522_present(void);

void mfrc522_field(bool on);

// REQA + anticollision + select.
mfrc522_status_t mfrc522_select(mfrc522_card_t *card);

// Full single-block transactions: select, authenticate with `key`, transfer,
// halt. Each is self-contained so the host never holds card state.
mfrc522_status_t mfrc522_read_block(uint8_t block, uint8_t key_type, const uint8_t key[6],
                                    mfrc522_card_t *card, uint8_t out[16]);
mfrc522_status_t mfrc522_write_block(uint8_t block, uint8_t key_type, const uint8_t key[6],
                                     mfrc522_card_t *card, const uint8_t data[16]);
