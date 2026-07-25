// CC1101 RF maths — see Core/Inc/emw_cc1101_math.h.
//
// Everything is integer: the Cortex-M0 has no FPU, and soft-float would cost
// more flash than the whole driver. The two divisions that would otherwise need
// a 64-bit numerator go through cc1101_shift_div(), which keeps libgcc's
// __udivmoddi4 (~450 bytes) out of the image.

#include "emw_cc1101_math.h"

uint32_t cc1101_shift_div(uint32_t x, uint8_t shift, uint32_t divisor)
{
    uint32_t quotient = x / divisor;
    uint32_t rem = x % divisor;
    uint32_t frac = 0;

    // Long division, one bit at a time: every intermediate stays inside 32 bits
    // because rem < divisor, so rem << 1 < 2 * divisor.
    for (uint8_t i = 0; i < shift; i++) {
        rem <<= 1;
        frac <<= 1;
        if (rem >= divisor) {
            rem -= divisor;
            frac |= 1u;
        }
    }

    uint32_t result = (quotient << shift) | frac;
    // Round half up, matching the reference implementation. One synthesiser step
    // is ~397 Hz on the carrier, so rounding halves the worst-case tuning error.
    if ((rem << 1) >= divisor) {
        result++;
    }
    return result;
}

uint32_t cc1101_freq_word_from_hz(uint32_t hz)
{
    return cc1101_shift_div(hz, 16u, CC1101_F_XTAL_HZ);
}

uint32_t cc1101_hz_from_freq_word(uint32_t word)
{
    uint64_t n = (uint64_t)word * CC1101_F_XTAL_HZ + 32768u;
    return (uint32_t)(n >> 16);
}

void cc1101_encode_datarate(uint32_t bps, uint8_t *out_m, uint8_t *out_e)
{
    uint32_t target = cc1101_shift_div(bps, 28u, CC1101_F_XTAL_HZ);
    uint8_t best_m = 0, best_e = 0;
    uint32_t best_diff = 0xFFFFFFFFu;

    for (uint8_t e = 0; e <= 15u; e++) {
        for (uint16_t m = 0; m <= 255u; m++) {
            uint32_t current = ((uint32_t)(256u + m)) << e;
            uint32_t diff = (current > target) ? (current - target) : (target - current);
            if (diff < best_diff) {
                best_diff = diff;
                best_m = (uint8_t)m;
                best_e = e;
            }
        }
    }
    *out_m = best_m;
    *out_e = best_e;
}

uint32_t cc1101_datarate_from_mant_exp(uint8_t m, uint8_t e)
{
    uint64_t n = (uint64_t)((uint32_t)(256u + m) << e) * CC1101_F_XTAL_HZ;
    return (uint32_t)(n >> 28);
}

uint32_t cc1101_bandwidth_from_exp_mant(uint8_t exp, uint8_t mant)
{
    uint32_t divisor = (uint32_t)(8u * (4u + mant)) << exp;
    return CC1101_F_XTAL_HZ / divisor;
}

void cc1101_encode_bandwidth(uint32_t hz, uint8_t *out_exp, uint8_t *out_mant)
{
    uint8_t best_exp = 0, best_mant = 0;
    uint32_t best_diff = 0xFFFFFFFFu;

    for (uint8_t exp = 0; exp <= 3u; exp++) {
        for (uint8_t mant = 0; mant <= 3u; mant++) {
            uint32_t bw = cc1101_bandwidth_from_exp_mant(exp, mant);
            uint32_t diff = (bw > hz) ? (bw - hz) : (hz - bw);
            if (diff < best_diff) {
                best_diff = diff;
                best_exp = exp;
                best_mant = mant;
            }
        }
    }
    *out_exp = best_exp;
    *out_mant = best_mant;
}

uint32_t cc1101_deviation_from_exp_mant(uint8_t exp, uint8_t mant)
{
    uint64_t n = (uint64_t)((uint32_t)(8u + mant) << exp) * CC1101_F_XTAL_HZ;
    return (uint32_t)(n >> 17);
}

void cc1101_encode_deviation(uint32_t hz, uint8_t *out_exp, uint8_t *out_mant)
{
    uint8_t best_exp = 0, best_mant = 0;
    uint32_t best_diff = 0xFFFFFFFFu;

    for (uint8_t e = 0; e <= 7u; e++) {
        for (uint8_t m = 0; m <= 7u; m++) {
            uint32_t dev = cc1101_deviation_from_exp_mant(e, m);
            uint32_t diff = (dev > hz) ? (dev - hz) : (hz - dev);
            if (diff < best_diff) {
                best_diff = diff;
                best_exp = e;
                best_mant = m;
            }
        }
    }
    *out_exp = best_exp;
    *out_mant = best_mant;
}
