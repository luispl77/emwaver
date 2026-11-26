// Host test for the CC1101 RF encoders.
//
// The maths moved from the browser (web/lib/emwaver/subghz/cc1101.ts, which used
// doubles) onto a Cortex-M0 with no FPU, so every encoder was rewritten in
// integer arithmetic. These cases pin the integer results to what the
// floating-point reference produced, and check the round trips close.
//
//   make -C .. test

#include <stdio.h>
#include <stdlib.h>

#include "emw_cc1101_math.h"

static int failures = 0;

static void check_u32(const char *what, uint32_t got, uint32_t want)
{
    if (got != want) {
        printf("  FAIL %-42s got %u, want %u\n", what, got, want);
        failures++;
    }
}

static void check_near(const char *what, uint32_t got, uint32_t want, uint32_t tolerance)
{
    uint32_t diff = (got > want) ? (got - want) : (want - got);
    if (diff > tolerance) {
        printf("  FAIL %-42s got %u, want %u (+/-%u)\n", what, got, want, tolerance);
        failures++;
    }
}

static void check_pair(const char *what, uint8_t got_a, uint8_t got_b, uint8_t want_a, uint8_t want_b)
{
    if (got_a != want_a || got_b != want_b) {
        printf("  FAIL %-42s got (%u,%u), want (%u,%u)\n", what, got_a, got_b, want_a, want_b);
        failures++;
    }
}

// shift_div must equal (x << shift) / divisor computed in 64 bits.
static void test_shift_div(void)
{
    puts("shift_div");
    const uint32_t xs[] = {0u, 1u, 433920000u, 315000000u, 868350000u, 100000u, 4294967295u / 2u};
    const uint8_t shifts[] = {0u, 1u, 16u, 28u};

    for (size_t i = 0; i < sizeof(xs) / sizeof(xs[0]); i++) {
        for (size_t j = 0; j < sizeof(shifts) / sizeof(shifts[0]); j++) {
            uint64_t num = (uint64_t)xs[i] << shifts[j];
            uint64_t want = (num + CC1101_F_XTAL_HZ / 2u) / CC1101_F_XTAL_HZ;
            uint32_t got = cc1101_shift_div(xs[i], shifts[j], CC1101_F_XTAL_HZ);
            if (got != (uint32_t)want) {
                printf("  FAIL shift_div(%u, %u) got %u, want %llu\n",
                       xs[i], shifts[j], got, (unsigned long long)want);
                failures++;
            }
        }
    }
}

static void test_frequency(void)
{
    puts("frequency");
    // 433.92 MHz -> round(433920000 * 2^16 / 26e6) = 0x10B071
    check_u32("freq_word(433.92 MHz)", cc1101_freq_word_from_hz(433920000u), 0x10B071u);
    check_u32("freq_word(315 MHz)",    cc1101_freq_word_from_hz(315000000u), 793994u);
    check_u32("freq_word(868.35 MHz)", cc1101_freq_word_from_hz(868350000u), 2188776u);
    check_u32("freq_word(915 MHz)",    cc1101_freq_word_from_hz(915000000u), 2306363u);

    // Round trips land within one synthesiser step (~397 Hz).
    const uint32_t carriers[] = {315000000u, 433050000u, 433920000u, 434790000u, 868350000u, 915000000u};
    for (size_t i = 0; i < sizeof(carriers) / sizeof(carriers[0]); i++) {
        uint32_t back = cc1101_hz_from_freq_word(cc1101_freq_word_from_hz(carriers[i]));
        check_near("freq round trip", back, carriers[i], 400u);
    }

    // The EU 433 SRD band edges must not round outside the band.
    uint32_t low = cc1101_hz_from_freq_word(cc1101_freq_word_from_hz(433050000u));
    uint32_t high = cc1101_hz_from_freq_word(cc1101_freq_word_from_hz(434790000u));
    if (low < 433050000u - 400u || high > 434790000u + 400u) {
        printf("  FAIL 433 band edges drift outside the SRD allocation\n");
        failures++;
    }
}

static void test_datarate(void)
{
    puts("data rate");
    uint8_t m = 0, e = 0;

    // The 100 kbps OOK preset: reference encoder gives m=248, e=11 -> 99975.6 bps.
    cc1101_encode_datarate(100000u, &m, &e);
    check_pair("encode_datarate(100k)", m, e, 248u, 11u);
    check_near("datarate(248,11)", cc1101_datarate_from_mant_exp(248u, 11u), 99975u, 2u);

    // A spread of rates must round trip to within 1%.
    const uint32_t rates[] = {1200u, 2400u, 4800u, 9600u, 19200u, 38400u, 100000u, 250000u, 500000u};
    for (size_t i = 0; i < sizeof(rates) / sizeof(rates[0]); i++) {
        cc1101_encode_datarate(rates[i], &m, &e);
        uint32_t back = cc1101_datarate_from_mant_exp(m, e);
        check_near("datarate round trip", back, rates[i], rates[i] / 100u + 1u);
    }
}

static void test_bandwidth(void)
{
    puts("bandwidth");
    // bw = 26e6 / (8 * (4 + mant) * 2^exp); the 16 reachable values.
    check_u32("bw(exp=0,mant=0)", cc1101_bandwidth_from_exp_mant(0u, 0u), 812500u);
    check_u32("bw(exp=3,mant=3)", cc1101_bandwidth_from_exp_mant(3u, 3u), 58035u);

    uint8_t exp = 0, mant = 0;
    cc1101_encode_bandwidth(812500u, &exp, &mant);
    check_pair("encode_bandwidth(812.5k)", exp, mant, 0u, 0u);

    cc1101_encode_bandwidth(58000u, &exp, &mant);
    check_pair("encode_bandwidth(58k)", exp, mant, 3u, 3u);

    // Anything in range must snap to the nearest reachable setting.
    const uint32_t targets[] = {58000u, 100000u, 200000u, 400000u, 650000u, 812500u};
    for (size_t i = 0; i < sizeof(targets) / sizeof(targets[0]); i++) {
        cc1101_encode_bandwidth(targets[i], &exp, &mant);
        uint32_t chosen = cc1101_bandwidth_from_exp_mant(exp, mant);
        uint32_t best_diff = 0xFFFFFFFFu;
        for (uint8_t e2 = 0; e2 <= 3u; e2++) {
            for (uint8_t m2 = 0; m2 <= 3u; m2++) {
                uint32_t bw = cc1101_bandwidth_from_exp_mant(e2, m2);
                uint32_t d = (bw > targets[i]) ? (bw - targets[i]) : (targets[i] - bw);
                if (d < best_diff) best_diff = d;
            }
        }
        uint32_t diff = (chosen > targets[i]) ? (chosen - targets[i]) : (targets[i] - chosen);
        check_u32("bandwidth picks the nearest", diff, best_diff);
    }
}

static void test_deviation(void)
{
    puts("deviation");
    // dev = (8 + mant) * 2^exp * 26e6 / 2^17
    check_u32("dev(exp=0,mant=0)", cc1101_deviation_from_exp_mant(0u, 0u), 1586u);
    // DEVIATN 0x47 (exp=4, mant=7) is the default block's value: ~47.6 kHz.
    check_near("dev(exp=4,mant=7)", cc1101_deviation_from_exp_mant(4u, 7u), 47607u, 2u);

    uint8_t exp = 0, mant = 0;
    cc1101_encode_deviation(47607u, &exp, &mant);
    check_pair("encode_deviation(47.6k)", exp, mant, 4u, 7u);

    const uint32_t devs[] = {1586u, 5157u, 19042u, 47607u, 190430u, 380859u};
    for (size_t i = 0; i < sizeof(devs) / sizeof(devs[0]); i++) {
        cc1101_encode_deviation(devs[i], &exp, &mant);
        uint32_t back = cc1101_deviation_from_exp_mant(exp, mant);
        check_near("deviation round trip", back, devs[i], devs[i] / 50u + 2u);
    }
}

int main(void)
{
    test_shift_div();
    test_frequency();
    test_datarate();
    test_bandwidth();
    test_deviation();

    if (failures == 0) {
        puts("\nAll CC1101 RF maths checks passed.");
        return 0;
    }
    printf("\n%d check(s) failed.\n", failures);
    return 1;
}
