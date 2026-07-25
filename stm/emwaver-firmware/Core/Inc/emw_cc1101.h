#pragma once

// CC1101 sub-GHz radio driver.
//
// The register map, RF maths (frequency word, data rate, RX bandwidth and
// deviation mantissa/exponent encoders), per-band TX power tables, and the
// preset register sequences all live here — on the device — so that the phone
// apps issue one opcode instead of driving raw SPI transfers a byte at a time.
//
// Everything is integer maths: the Cortex-M0 has no FPU and soft-float would
// cost more flash than the whole driver.

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "emw_cc1101_math.h"

// ---------------------------------------------------------------------------
// Fixed addresses
// ---------------------------------------------------------------------------

#define CC1101_PATABLE_ADDR 0x3Eu
#define CC1101_FIFO_ADDR    0x3Fu
#define CC1101_PA_TABLE_SIZE 8u

#define CC1101_CONFIG_REG_COUNT 47u // 0x00..0x2E
#define CC1101_STATUS_REG_COUNT 14u // 0x30..0x3D
// One READ_ALL snapshot: config + status + PATABLE.
#define CC1101_SNAPSHOT_SIZE \
    (CC1101_CONFIG_REG_COUNT + CC1101_STATUS_REG_COUNT + CC1101_PA_TABLE_SIZE) // 69

// ---------------------------------------------------------------------------
// Config registers (0x00-0x2E)
// ---------------------------------------------------------------------------

#define CC1101_IOCFG2   0x00u
#define CC1101_IOCFG1   0x01u
#define CC1101_IOCFG0   0x02u
#define CC1101_FIFOTHR  0x03u
#define CC1101_SYNC1    0x04u
#define CC1101_SYNC0    0x05u
#define CC1101_PKTLEN   0x06u
#define CC1101_PKTCTRL1 0x07u
#define CC1101_PKTCTRL0 0x08u
#define CC1101_ADDR     0x09u
#define CC1101_CHANNR   0x0Au
#define CC1101_FSCTRL1  0x0Bu
#define CC1101_FSCTRL0  0x0Cu
#define CC1101_FREQ2    0x0Du
#define CC1101_FREQ1    0x0Eu
#define CC1101_FREQ0    0x0Fu
#define CC1101_MDMCFG4  0x10u
#define CC1101_MDMCFG3  0x11u
#define CC1101_MDMCFG2  0x12u
#define CC1101_MDMCFG1  0x13u
#define CC1101_MDMCFG0  0x14u
#define CC1101_DEVIATN  0x15u
#define CC1101_MCSM2    0x16u
#define CC1101_MCSM1    0x17u
#define CC1101_MCSM0    0x18u
#define CC1101_FOCCFG   0x19u
#define CC1101_BSCFG    0x1Au
#define CC1101_AGCCTRL2 0x1Bu
#define CC1101_AGCCTRL1 0x1Cu
#define CC1101_AGCCTRL0 0x1Du
#define CC1101_WORCTRL  0x20u
#define CC1101_FREND1   0x21u
#define CC1101_FREND0   0x22u
#define CC1101_FSCAL3   0x23u
#define CC1101_FSCAL2   0x24u
#define CC1101_FSCAL1   0x25u
#define CC1101_FSCAL0   0x26u
#define CC1101_FSTEST   0x29u
#define CC1101_TEST2    0x2Cu
#define CC1101_TEST1    0x2Du
#define CC1101_TEST0    0x2Eu

// Status registers (0x30-0x3D, read-only, need the burst bit set on read)
#define CC1101_PARTNUM   0x30u
#define CC1101_VERSION   0x31u
#define CC1101_RSSI      0x34u
#define CC1101_MARCSTATE 0x35u
#define CC1101_PKTSTATUS 0x38u
#define CC1101_TXBYTES   0x3Au
#define CC1101_RXBYTES   0x3Bu

// Command strobes (share the 0x30-0x3D space; distinguished by no burst bit)
#define CC1101_SRES    0x30u
#define CC1101_SCAL    0x33u
#define CC1101_SRX     0x34u
#define CC1101_STX     0x35u
#define CC1101_SIDLE   0x36u
#define CC1101_SFRX    0x3Au
#define CC1101_SFTX    0x3Bu
#define CC1101_SNOP    0x3Du

// Expected identity of a healthy CC1101.
#define CC1101_EXPECT_PARTNUM 0x00u
#define CC1101_EXPECT_VERSION 0x14u

// ---------------------------------------------------------------------------
// Modulation (MDMCFG2 bits 6:4)
// ---------------------------------------------------------------------------

#define CC1101_MOD_2FSK 0u
#define CC1101_MOD_GFSK 1u
#define CC1101_MOD_ASK  3u
#define CC1101_MOD_4FSK 4u
#define CC1101_MOD_MSK  7u

// ---------------------------------------------------------------------------
// Presets (EMW_CC1101_PRESET argument)
// ---------------------------------------------------------------------------

#define CC1101_PRESET_OOK_RX 0u // 433.92 ASK/OOK, async serial out on GDO0, SRX
#define CC1101_PRESET_OOK_TX 1u // 433.92 ASK/OOK, async serial in on GDO0, STX
#define CC1101_PRESET_PKT_RX 2u // fixed-length packet mode, SRX
#define CC1101_PRESET_PKT_TX 3u // fixed-length packet mode, idle awaiting STX
#define CC1101_PRESET_IDLE   4u

// Decoded radio state returned by EMW_CC1101_GET_RF.
typedef struct {
    uint32_t freq_hz;
    uint32_t datarate_bps;
    uint16_t bandwidth_khz;
    uint16_t deviation_hz_x100;
    uint8_t  modulation;
    int8_t   power_dbm;
    uint8_t  marcstate;
} cc1101_rf_t;

// ---------------------------------------------------------------------------
// Driver
// ---------------------------------------------------------------------------

// Bring up SPI + CS, reset the radio, apply the default register block and
// probe PARTNUM/VERSION. Returns false when no CC1101 answers (which is how the
// Infrared Waver — same MCU, no radio — is told apart from the ISM Waver).
bool cc1101_init(uint8_t *out_partnum, uint8_t *out_version);

// True once cc1101_init() has seen a radio answer.
bool cc1101_present(void);

uint8_t cc1101_read_reg(uint8_t addr);
void    cc1101_write_reg(uint8_t addr, uint8_t value);
uint8_t cc1101_strobe(uint8_t cmd);
void    cc1101_read_burst(uint8_t addr, uint8_t *out, uint8_t len);
void    cc1101_write_burst(uint8_t addr, const uint8_t *data, uint8_t len);

// Fill a CC1101_SNAPSHOT_SIZE buffer: 47 config + 14 status + 8 PATABLE bytes.
// PATABLE cannot be read back on the CC1101, so those 8 bytes are the shadow
// copy of whatever was last written.
void cc1101_read_all(uint8_t *out);

void     cc1101_set_freq_hz(uint32_t hz);
uint32_t cc1101_get_freq_hz(void);
void     cc1101_set_modulation(uint8_t mod);
void     cc1101_set_datarate(uint32_t bps);
void     cc1101_set_bandwidth(uint32_t hz);
void     cc1101_set_deviation(uint32_t hz);

// index is 0..7 into {-30,-20,-15,-10,0,5,7,10} dBm. The PA table is chosen
// from the band the radio is currently tuned to.
bool cc1101_set_power_index(uint8_t index);

bool cc1101_preset(uint8_t preset_id);
void cc1101_get_rf(cc1101_rf_t *out);

// Fixed-length packet mode. Both directions are bounded by the 18-byte command
// lane, so a packet is at most CC1101_PKT_MAX bytes.
#define CC1101_PKT_MAX 14u
bool    cc1101_pkt_send(const uint8_t *data, uint8_t len);
uint8_t cc1101_pkt_recv(uint8_t *out, uint8_t max_len, uint8_t *out_rssi, uint8_t *out_lqi);

// Route the demodulated OOK bitstream to GDO0 so the sampler can capture it
// (on) or restore GDO0 to the default chip-ready output (off).
void cc1101_gdo_async(bool on);
