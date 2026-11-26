#pragma once

// CC1101 RF maths — pure integer encoders, no HAL and no I/O.
//
// Split out from the driver so it builds and runs on the host: see
// test/test_cc1101_math.c, which checks these against the values the retired
// host-side implementation (web/lib/emwaver/subghz/cc1101.ts) produced.

#include <stdint.h>

#define CC1101_F_XTAL_HZ 26000000u

// (x << shift) / divisor, exactly, without ever forming the 64-bit numerator.
uint32_t cc1101_shift_div(uint32_t x, uint8_t shift, uint32_t divisor);

// Carrier: FREQ word = hz * 2^16 / f_xtal
uint32_t cc1101_freq_word_from_hz(uint32_t hz);
uint32_t cc1101_hz_from_freq_word(uint32_t word);

// Data rate: bps = (256 + m) * 2^e * f_xtal / 2^28
void     cc1101_encode_datarate(uint32_t bps, uint8_t *out_m, uint8_t *out_e);
uint32_t cc1101_datarate_from_mant_exp(uint8_t m, uint8_t e);

// RX channel bandwidth: bw = f_xtal / (8 * (4 + mant) * 2^exp)
uint32_t cc1101_bandwidth_from_exp_mant(uint8_t exp, uint8_t mant);
void     cc1101_encode_bandwidth(uint32_t hz, uint8_t *out_exp, uint8_t *out_mant);

// Deviation: dev = (8 + mant) * 2^exp * f_xtal / 2^17
uint32_t cc1101_deviation_from_exp_mant(uint8_t exp, uint8_t mant);
void     cc1101_encode_deviation(uint32_t hz, uint8_t *out_exp, uint8_t *out_mant);
