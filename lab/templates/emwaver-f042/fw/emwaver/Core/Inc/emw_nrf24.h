// nRF24L01+ (2.4 GHz) on the EMWaver's CN1 header (fw 1.0.5).
//
// CN1 carries the nRF24L01+ module pinout, so the module plugs straight in:
//   1 GND  2 3.3V  3 CE (PB6)  4 CSN (PA14)  5 SCK (PA5)  6 MOSI (PA7)  7 MISO (PA6)  8 IRQ (PB7, unused: poll STATUS)
// SCK/MOSI/MISO are SPI1, shared with the CC1101 (its CS, PA4, stays high). SPI1 runs mode 0 at 750 kHz for both
// chips (the nRF24 takes mode 0 up to 8 MHz), so nothing is reconfigured between them.
//
// The driver is deliberately thin: the host builds every register access from XFER (one CSN-low SPI transaction),
// the firmware only does what needs microsecond timing (the CE pulse, the RPD channel sweep).

#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "main.h"

#define NRF24_CHANNELS 126u   // RF_CH 0..125 = 2400..2525 MHz
#define NRF24_XFER_MAX 16u    // bytes per XFER (command byte included): the request lane less op, sub, n
#define NRF24_SCAN_MAX_PASSES 32u

// Takes CSN/CE (outputs, CSN high, CE low), probes the chip by writing SETUP_AW and reading it back twice, then
// leaves it powered down with its IRQ flags cleared and both FIFOs flushed. False when nothing answers.
bool nrf24_init(GPIO_TypeDef *csn_port, uint16_t csn_pin, GPIO_TypeDef *ce_port, uint16_t ce_pin, uint8_t *out_status);
bool nrf24_present(void);

// One SPI transaction with CSN low: tx[0] is the command, rx[0] the STATUS byte. n is 1..NRF24_XFER_MAX.
void nrf24_xfer(const uint8_t *tx, uint8_t *rx, uint8_t n);

// 0 low, 1 high, 2 a 20 us high pulse (one PTX packet).
void nrf24_ce(uint8_t level);

// Carrier sweep: per pass and channel, RX for 170 us (130 us settling + 40 us AGC) and read RPD (>= -64 dBm).
// counts[ch] = passes that saw a carrier. CONFIG and RF_CH are put back, CE ends low.
void nrf24_scan(uint8_t passes, uint8_t counts[NRF24_CHANNELS]);
