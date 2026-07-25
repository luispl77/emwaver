// CC1101 sub-GHz radio driver — see Core/Inc/emw_cc1101.h.
//
// Ported from the register maps, RF encoders and preset sequences that used to
// live host-side (web/lib/emwaver/subghz/cc1101.ts, itself ported from the
// retired cc1101.emw script). Moving them on-device turns the ISM screen's
// "Initialize & Read" from ~75 USB round trips into one.

#include "emw_cc1101.h"
#include "emw_cc1101_math.h"

#include "main.h"

extern SPI_HandleTypeDef hspi1;

// ISM Waver signal map (STM32F042G6U6):
//   PA2 GDO0   PA3 GDO2   PA4 NSS   PA5 SCK   PA6 MISO   PA7 MOSI
//   PB0 VCTL — RF switch; low selects the 433 MHz antenna path.
#define CC1101_CS_PORT   GPIOA
#define CC1101_CS_PIN    GPIO_PIN_4
#define CC1101_MISO_PORT GPIOA
#define CC1101_MISO_PIN  GPIO_PIN_6

#define CC1101_SPI_TIMEOUT_MS 50u

// SPI header byte: bit7 = read, bit6 = burst.
#define CC1101_HDR_READ  0x80u
#define CC1101_HDR_BURST 0x40u

static bool s_present = false;
// The CC1101 PATABLE is write-only, so keep a shadow copy for READ_ALL.
static uint8_t s_patable[CC1101_PA_TABLE_SIZE];

// ---------------------------------------------------------------------------
// SPI plumbing
// ---------------------------------------------------------------------------

static void cs_low(void)
{
    HAL_GPIO_WritePin(CC1101_CS_PORT, CC1101_CS_PIN, GPIO_PIN_RESET);
}

static void cs_high(void)
{
    HAL_GPIO_WritePin(CC1101_CS_PORT, CC1101_CS_PIN, GPIO_PIN_SET);
}

// After CS goes low the CC1101 holds SO high until its crystal is stable.
// Bounded so a missing/held-down radio cannot wedge the command loop.
static void wait_chip_ready(void)
{
    for (uint32_t spins = 0; spins < 200000u; spins++) {
        if (HAL_GPIO_ReadPin(CC1101_MISO_PORT, CC1101_MISO_PIN) == GPIO_PIN_RESET) {
            return;
        }
    }
}

static uint8_t spi_xfer_byte(uint8_t value)
{
    uint8_t rx = 0;
    if (HAL_SPI_TransmitReceive(&hspi1, &value, &rx, 1u, CC1101_SPI_TIMEOUT_MS) != HAL_OK) {
        return 0xFFu;
    }
    return rx;
}

// Status registers share addresses with the command strobes; reads of them must
// set the burst bit to disambiguate.
static bool is_status_reg(uint8_t addr)
{
    return addr >= 0x30u && addr <= 0x3Du;
}

uint8_t cc1101_read_reg(uint8_t addr)
{
    uint8_t hdr = (uint8_t)((addr & 0x3Fu) | CC1101_HDR_READ);
    if (is_status_reg(addr)) {
        hdr |= CC1101_HDR_BURST;
    }

    cs_low();
    wait_chip_ready();
    (void)spi_xfer_byte(hdr);
    uint8_t value = spi_xfer_byte(0x00u);
    cs_high();
    return value;
}

void cc1101_write_reg(uint8_t addr, uint8_t value)
{
    cs_low();
    wait_chip_ready();
    (void)spi_xfer_byte((uint8_t)(addr & 0x3Fu));
    (void)spi_xfer_byte(value);
    cs_high();

    // Mirror PATABLE writes into the shadow copy.
    if ((addr & 0x3Fu) == CC1101_PATABLE_ADDR) {
        s_patable[0] = value;
    }
}

uint8_t cc1101_strobe(uint8_t cmd)
{
    cs_low();
    wait_chip_ready();
    uint8_t status = spi_xfer_byte((uint8_t)(cmd & 0x3Fu));
    cs_high();
    return status;
}

void cc1101_read_burst(uint8_t addr, uint8_t *out, uint8_t len)
{
    if (!out || len == 0u) {
        return;
    }
    cs_low();
    wait_chip_ready();
    (void)spi_xfer_byte((uint8_t)((addr & 0x3Fu) | CC1101_HDR_READ | CC1101_HDR_BURST));
    for (uint8_t i = 0; i < len; i++) {
        out[i] = spi_xfer_byte(0x00u);
    }
    cs_high();
}

void cc1101_write_burst(uint8_t addr, const uint8_t *data, uint8_t len)
{
    if (!data || len == 0u) {
        return;
    }
    cs_low();
    wait_chip_ready();
    (void)spi_xfer_byte((uint8_t)((addr & 0x3Fu) | CC1101_HDR_BURST));
    for (uint8_t i = 0; i < len; i++) {
        (void)spi_xfer_byte(data[i]);
    }
    cs_high();

    if ((addr & 0x3Fu) == CC1101_PATABLE_ADDR) {
        uint8_t n = (len < CC1101_PA_TABLE_SIZE) ? len : (uint8_t)CC1101_PA_TABLE_SIZE;
        for (uint8_t i = 0; i < n; i++) {
            s_patable[i] = data[i];
        }
    }
}

// ---------------------------------------------------------------------------
// TX power
// ---------------------------------------------------------------------------

static const int8_t k_power_dbm[8] = {-30, -20, -15, -10, 0, 5, 7, 10};

// PATABLE bytes per band, indexed the same as k_power_dbm.
static const uint8_t k_pa_315[8] = {0x12, 0x0D, 0x1C, 0x34, 0x51, 0x85, 0xCB, 0xC2};
static const uint8_t k_pa_433[8] = {0x12, 0x0E, 0x1D, 0x34, 0x60, 0x84, 0xC8, 0xC0};
static const uint8_t k_pa_868[8] = {0x03, 0x0F, 0x1E, 0x27, 0x50, 0x81, 0xCB, 0xC2};
static const uint8_t k_pa_915[8] = {0x03, 0x0E, 0x1E, 0x27, 0x8E, 0xCD, 0xC7, 0xC0};

static const uint8_t *pa_table_for_hz(uint32_t hz)
{
    uint32_t mhz = hz / 1000000u;
    if (mhz >= 300u && mhz <= 348u) return k_pa_315;
    if (mhz >= 378u && mhz <= 464u) return k_pa_433;
    if (mhz >= 779u && mhz <= 899u) return k_pa_868;
    if (mhz >= 900u && mhz <= 928u) return k_pa_915;
    return NULL;
}

// Recover the configured dBm by matching the live PATABLE byte back to a table.
static int8_t power_dbm_from_shadow(uint32_t hz, uint8_t mod)
{
    const uint8_t *table = pa_table_for_hz(hz);
    if (!table) {
        return 0;
    }
    // ASK/OOK carries the "on" level in PATABLE[1]; every other modulation uses [0].
    uint8_t byte = (mod == CC1101_MOD_ASK) ? s_patable[1] : s_patable[0];
    for (uint8_t i = 0; i < 8u; i++) {
        if (table[i] == byte) {
            return k_power_dbm[i];
        }
    }
    return 0;
}

// ---------------------------------------------------------------------------
// Setters
// ---------------------------------------------------------------------------

void cc1101_set_freq_hz(uint32_t hz)
{
    uint32_t word = cc1101_freq_word_from_hz(hz);
    cc1101_write_reg(CC1101_FREQ2, (uint8_t)((word >> 16) & 0xFFu));
    cc1101_write_reg(CC1101_FREQ1, (uint8_t)((word >> 8) & 0xFFu));
    cc1101_write_reg(CC1101_FREQ0, (uint8_t)(word & 0xFFu));
    // The synthesiser must recalibrate after a frequency change.
    (void)cc1101_strobe(CC1101_SIDLE);
    (void)cc1101_strobe(CC1101_SCAL);
}

uint32_t cc1101_get_freq_hz(void)
{
    uint32_t word = ((uint32_t)cc1101_read_reg(CC1101_FREQ2) << 16)
                  | ((uint32_t)cc1101_read_reg(CC1101_FREQ1) << 8)
                  | (uint32_t)cc1101_read_reg(CC1101_FREQ0);
    return cc1101_hz_from_freq_word(word);
}

void cc1101_set_modulation(uint8_t mod)
{
    uint8_t mdmcfg2 = cc1101_read_reg(CC1101_MDMCFG2);
    mdmcfg2 = (uint8_t)((mdmcfg2 & 0x0Fu) | ((mod & 0x07u) << 4));
    cc1101_write_reg(CC1101_MDMCFG2, mdmcfg2);
    // ASK/OOK needs FREND0 to point at the second PA power index.
    cc1101_write_reg(CC1101_FREND0, (mod == CC1101_MOD_ASK) ? 0x11u : 0x10u);
}

void cc1101_set_datarate(uint32_t bps)
{
    uint8_t m = 0, e = 0;
    cc1101_encode_datarate(bps, &m, &e);
    uint8_t mdmcfg4 = cc1101_read_reg(CC1101_MDMCFG4);
    mdmcfg4 = (uint8_t)((mdmcfg4 & 0xF0u) | (e & 0x0Fu));
    cc1101_write_reg(CC1101_MDMCFG4, mdmcfg4);
    cc1101_write_reg(CC1101_MDMCFG3, m);
}

void cc1101_set_bandwidth(uint32_t hz)
{
    uint8_t exp = 0, mant = 0;
    cc1101_encode_bandwidth(hz, &exp, &mant);
    uint8_t mdmcfg4 = cc1101_read_reg(CC1101_MDMCFG4);
    mdmcfg4 = (uint8_t)((mdmcfg4 & 0x0Fu) | ((exp & 0x03u) << 6) | ((mant & 0x03u) << 4));
    cc1101_write_reg(CC1101_MDMCFG4, mdmcfg4);
}

void cc1101_set_deviation(uint32_t hz)
{
    uint8_t exp = 0, mant = 0;
    cc1101_encode_deviation(hz, &exp, &mant);
    cc1101_write_reg(CC1101_DEVIATN, (uint8_t)(((exp & 0x07u) << 4) | (mant & 0x07u)));
}

bool cc1101_set_power_index(uint8_t index)
{
    if (index > 7u) {
        return false;
    }
    const uint8_t *table = pa_table_for_hz(cc1101_get_freq_hz());
    if (!table) {
        return false;
    }

    uint8_t mod = (uint8_t)((cc1101_read_reg(CC1101_MDMCFG2) >> 4) & 0x07u);
    uint8_t pa[CC1101_PA_TABLE_SIZE] = {0};
    if (mod == CC1101_MOD_ASK) {
        pa[1] = table[index]; // OOK: [0] is the "off" level, [1] the "on" level
    } else {
        pa[0] = table[index];
    }
    cc1101_write_burst(CC1101_PATABLE_ADDR, pa, CC1101_PA_TABLE_SIZE);
    return true;
}

// ---------------------------------------------------------------------------
// Defaults + presets
// ---------------------------------------------------------------------------

// The cc1101ApplyDefaults() register block, as {addr, value} pairs.
static const uint8_t k_defaults[][2] = {
    {CC1101_FSCTRL1,  0x06}, {CC1101_MDMCFG1,  0x02}, {CC1101_MDMCFG0,  0xF8},
    {CC1101_CHANNR,   0x00}, {CC1101_DEVIATN,  0x47}, {CC1101_MCSM0,    0x18},
    {CC1101_FOCCFG,   0x16}, {CC1101_BSCFG,    0x1C}, {CC1101_AGCCTRL2, 0xC7},
    {CC1101_AGCCTRL1, 0x00}, {CC1101_AGCCTRL0, 0xB2}, {CC1101_FREND1,   0x56},
    {CC1101_FSCAL3,   0xE9}, {CC1101_FSCAL2,   0x2A}, {CC1101_FSCAL1,   0x00},
    {CC1101_FSCAL0,   0x1F}, {CC1101_FSTEST,   0x59}, {CC1101_TEST2,    0x81},
    {CC1101_TEST1,    0x35}, {CC1101_TEST0,    0x09}, {CC1101_PKTCTRL0, 0x00},
    {CC1101_PKTCTRL1, 0x04}, {CC1101_ADDR,     0x00}, {CC1101_PKTLEN,   0xFF},
};

static void apply_defaults(void)
{
    for (size_t i = 0; i < (sizeof(k_defaults) / sizeof(k_defaults[0])); i++) {
        cc1101_write_reg(k_defaults[i][0], k_defaults[i][1]);
    }
}

// GDO0 output selections (IOCFG0).
#define GDO_SERIAL_DATA 0x0Du // asynchronous serial data out / in
#define GDO_CHIP_RDY    0x2Eu // 3-state (the default "nothing" selection)

void cc1101_gdo_async(bool on)
{
    cc1101_write_reg(CC1101_IOCFG0, on ? GDO_SERIAL_DATA : GDO_CHIP_RDY);
    // Asynchronous serial mode also needs PKTCTRL0 out of packet mode.
    cc1101_write_reg(CC1101_PKTCTRL0, on ? 0x32u : 0x00u);
}

// 433.92 MHz ASK/OOK at 100 kbps with asynchronous serial on GDO0 — the
// known-good raw capture/replay configuration.
static void apply_ook_43392(void)
{
    (void)cc1101_strobe(CC1101_SRES);
    apply_defaults();
    cc1101_write_reg(CC1101_PKTCTRL0, 0x32u); // async serial, infinite length
    cc1101_write_reg(CC1101_IOCFG2, GDO_CHIP_RDY);
    cc1101_write_reg(CC1101_IOCFG1, GDO_CHIP_RDY);
    cc1101_write_reg(CC1101_IOCFG0, GDO_SERIAL_DATA);
    cc1101_set_freq_hz(433920000u);
    cc1101_set_datarate(100000u);
    cc1101_set_modulation(CC1101_MOD_ASK);
    (void)cc1101_set_power_index(7u); // +10 dBm
}

// Fixed-length synchronous packet mode on the current carrier.
static void apply_packet_mode(void)
{
    (void)cc1101_strobe(CC1101_SRES);
    apply_defaults();
    (void)cc1101_strobe(CC1101_SIDLE);
    (void)cc1101_strobe(CC1101_SFTX);
    (void)cc1101_strobe(CC1101_SFRX);
    cc1101_write_reg(CC1101_PKTCTRL1, 0x04u);
    cc1101_write_reg(CC1101_PKTCTRL0, 0x00u); // fixed length
    cc1101_write_reg(CC1101_PKTLEN, CC1101_PKT_MAX);
    cc1101_set_freq_hz(433920000u);
    cc1101_set_datarate(100000u);
    cc1101_set_modulation(CC1101_MOD_ASK);
    (void)cc1101_set_power_index(7u);
}

bool cc1101_preset(uint8_t preset_id)
{
    switch (preset_id) {
        case CC1101_PRESET_OOK_RX:
            apply_ook_43392();
            (void)cc1101_strobe(CC1101_SRX);
            return true;
        case CC1101_PRESET_OOK_TX:
            apply_ook_43392();
            (void)cc1101_strobe(CC1101_STX);
            return true;
        case CC1101_PRESET_PKT_RX:
            apply_packet_mode();
            (void)cc1101_strobe(CC1101_SRX);
            return true;
        case CC1101_PRESET_PKT_TX:
            apply_packet_mode();
            return true;
        case CC1101_PRESET_IDLE:
            (void)cc1101_strobe(CC1101_SIDLE);
            return true;
        default:
            return false;
    }
}

// ---------------------------------------------------------------------------
// Bulk read + decoded state
// ---------------------------------------------------------------------------

void cc1101_read_all(uint8_t *out)
{
    if (!out) {
        return;
    }
    // Config space reads back cleanly as one burst.
    cc1101_read_burst(0x00u, out, (uint8_t)CC1101_CONFIG_REG_COUNT);
    // Status registers must be read one at a time: a burst read of 0x30+ walks
    // the FIFO instead of the status space.
    for (uint8_t i = 0; i < CC1101_STATUS_REG_COUNT; i++) {
        out[CC1101_CONFIG_REG_COUNT + i] = cc1101_read_reg((uint8_t)(0x30u + i));
    }
    for (uint8_t i = 0; i < CC1101_PA_TABLE_SIZE; i++) {
        out[CC1101_CONFIG_REG_COUNT + CC1101_STATUS_REG_COUNT + i] = s_patable[i];
    }
}

void cc1101_get_rf(cc1101_rf_t *out)
{
    if (!out) {
        return;
    }

    uint8_t mdmcfg4 = cc1101_read_reg(CC1101_MDMCFG4);
    uint8_t mdmcfg3 = cc1101_read_reg(CC1101_MDMCFG3);
    uint8_t mdmcfg2 = cc1101_read_reg(CC1101_MDMCFG2);
    uint8_t deviatn = cc1101_read_reg(CC1101_DEVIATN);

    out->freq_hz = cc1101_get_freq_hz();
    out->datarate_bps = cc1101_datarate_from_mant_exp(mdmcfg3, (uint8_t)(mdmcfg4 & 0x0Fu));
    out->bandwidth_khz = (uint16_t)(cc1101_bandwidth_from_exp_mant((uint8_t)((mdmcfg4 >> 6) & 0x03u),
                                                           (uint8_t)((mdmcfg4 >> 4) & 0x03u))
                                    / 1000u);
    out->deviation_hz_x100 = (uint16_t)(cc1101_deviation_from_exp_mant((uint8_t)((deviatn >> 4) & 0x07u),
                                                               (uint8_t)(deviatn & 0x07u))
                                        / 100u);
    out->modulation = (uint8_t)((mdmcfg2 >> 4) & 0x07u);
    out->power_dbm = power_dbm_from_shadow(out->freq_hz, out->modulation);
    out->marcstate = (uint8_t)(cc1101_read_reg(CC1101_MARCSTATE) & 0x1Fu);
}

// ---------------------------------------------------------------------------
// Packet mode
// ---------------------------------------------------------------------------

bool cc1101_pkt_send(const uint8_t *data, uint8_t len)
{
    if (!data || len == 0u || len > CC1101_PKT_MAX) {
        return false;
    }
    (void)cc1101_strobe(CC1101_SIDLE);
    (void)cc1101_strobe(CC1101_SFTX);
    cc1101_write_reg(CC1101_PKTLEN, len);
    cc1101_write_burst(CC1101_FIFO_ADDR, data, len);
    (void)cc1101_strobe(CC1101_STX);

    // Wait for the transmission to drain, then park in IDLE. Bounded so a stuck
    // radio cannot block the command loop.
    for (uint32_t spins = 0; spins < 100000u; spins++) {
        if ((cc1101_read_reg(CC1101_MARCSTATE) & 0x1Fu) == 0x01u) { // IDLE
            return true;
        }
    }
    (void)cc1101_strobe(CC1101_SIDLE);
    (void)cc1101_strobe(CC1101_SFTX);
    return false;
}

uint8_t cc1101_pkt_recv(uint8_t *out, uint8_t max_len, uint8_t *out_rssi, uint8_t *out_lqi)
{
    if (!out || max_len == 0u) {
        return 0u;
    }

    uint8_t rxbytes = cc1101_read_reg(CC1101_RXBYTES);
    if ((rxbytes & 0x80u) != 0u) { // overflow
        (void)cc1101_strobe(CC1101_SIDLE);
        (void)cc1101_strobe(CC1101_SFRX);
        (void)cc1101_strobe(CC1101_SRX);
        return 0u;
    }

    uint8_t available = (uint8_t)(rxbytes & 0x7Fu);
    if (available == 0u) {
        return 0u;
    }

    uint8_t len = cc1101_read_reg(CC1101_PKTLEN);
    if (len > available) len = available;
    if (len > max_len) len = max_len;

    cc1101_read_burst(CC1101_FIFO_ADDR, out, len);
    if (out_rssi) *out_rssi = cc1101_read_reg(CC1101_RSSI);
    if (out_lqi)  *out_lqi = cc1101_read_reg(0x33u); // LQI

    (void)cc1101_strobe(CC1101_SFRX);
    (void)cc1101_strobe(CC1101_SRX);
    return len;
}

// ---------------------------------------------------------------------------
// Bring-up
// ---------------------------------------------------------------------------

bool cc1101_present(void)
{
    return s_present;
}

bool cc1101_init(uint8_t *out_partnum, uint8_t *out_version)
{
    GPIO_InitTypeDef gpio = {0};

    __HAL_RCC_GPIOA_CLK_ENABLE();
    __HAL_RCC_GPIOB_CLK_ENABLE();

    // CS idles high.
    HAL_GPIO_WritePin(CC1101_CS_PORT, CC1101_CS_PIN, GPIO_PIN_SET);
    gpio.Pin = CC1101_CS_PIN;
    gpio.Mode = GPIO_MODE_OUTPUT_PP;
    gpio.Pull = GPIO_NOPULL;
    gpio.Speed = GPIO_SPEED_FREQ_HIGH;
    HAL_GPIO_Init(CC1101_CS_PORT, &gpio);

    // VCTL low selects the 433 MHz antenna path on the dual-band ISM Waver.
    // The merged single-band board has no switch, so this is a harmless write.
    HAL_GPIO_WritePin(GPIOB, GPIO_PIN_0, GPIO_PIN_RESET);

    (void)cc1101_strobe(CC1101_SRES);
    HAL_Delay(1);

    uint8_t partnum = cc1101_read_reg(CC1101_PARTNUM);
    uint8_t version = cc1101_read_reg(CC1101_VERSION);
    if (out_partnum) *out_partnum = partnum;
    if (out_version) *out_version = version;

    // A board with no radio floats MISO; the identity check is what separates
    // the ISM Waver from the Infrared Waver.
    s_present = (partnum == CC1101_EXPECT_PARTNUM && version == CC1101_EXPECT_VERSION);
    if (s_present) {
        apply_defaults();
    }
    return s_present;
}
