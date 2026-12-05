// nRF24L01+ driver — see Core/Inc/emw_nrf24.h.
//
// Copyright (c) 2026 Luís Marnoto
// SPDX-License-Identifier: Apache-2.0

#include "emw_nrf24.h"

extern SPI_HandleTypeDef hspi1;

#define SPI_TIMEOUT_MS 20u

// Commands and registers (nRF24L01+ product specification 1.0, 8.3.1 and 9.1).
#define CMD_R_REGISTER 0x00u
#define CMD_W_REGISTER 0x20u
#define CMD_FLUSH_TX   0xE1u
#define CMD_FLUSH_RX   0xE2u
#define REG_CONFIG     0x00u
#define REG_SETUP_AW   0x03u
#define REG_RF_CH      0x05u
#define REG_STATUS     0x07u
#define REG_RPD        0x09u

#define CONFIG_PWR_UP  0x02u
#define CONFIG_PRIM_RX 0x01u

static bool s_present = false;
static GPIO_TypeDef *s_csn_port = GPIOA;
static uint16_t s_csn_pin = GPIO_PIN_14;
static GPIO_TypeDef *s_ce_port = GPIOB;
static uint16_t s_ce_pin = GPIO_PIN_6;

// Busy-wait on SysTick (HCLK 48 MHz, reloads every 1 ms for HAL_GetTick), so it is exact without a spare timer.
static void delay_us(uint32_t us)
{
    uint32_t load = SysTick->LOAD + 1u, prev = SysTick->VAL, want = us * 48u, gone = 0u;
    while (gone < want) {
        uint32_t now = SysTick->VAL;
        gone += (prev >= now) ? (prev - now) : (prev + load - now);
        prev = now;
    }
}

void nrf24_xfer(const uint8_t *tx, uint8_t *rx, uint8_t n)
{
    s_csn_port->BRR = s_csn_pin;
    (void)HAL_SPI_TransmitReceive(&hspi1, (uint8_t *)tx, rx, n, SPI_TIMEOUT_MS);
    s_csn_port->BSRR = s_csn_pin;
}

static uint8_t reg_read(uint8_t reg)
{
    uint8_t tx[2] = {(uint8_t)(CMD_R_REGISTER | reg), 0xFFu}, rx[2];
    nrf24_xfer(tx, rx, 2u);
    return rx[1];
}

static void cmd2(uint8_t cmd, uint8_t value)
{
    uint8_t tx[2] = {cmd, value}, rx[2];
    nrf24_xfer(tx, rx, 2u);
}

static void reg_write(uint8_t reg, uint8_t value)
{
    cmd2((uint8_t)(CMD_W_REGISTER | reg), value);
}

void nrf24_ce(uint8_t level)
{
    if (level == 2u) {
        s_ce_port->BSRR = s_ce_pin;
        delay_us(20u);
        level = 0u;
    }
    if (level) {
        s_ce_port->BSRR = s_ce_pin;
    } else {
        s_ce_port->BRR = s_ce_pin;
    }
}

bool nrf24_init(GPIO_TypeDef *csn_port, uint16_t csn_pin, GPIO_TypeDef *ce_port, uint16_t ce_pin, uint8_t *out_status)
{
    s_csn_port = csn_port;
    s_csn_pin = csn_pin;
    s_ce_port = ce_port;
    s_ce_pin = ce_pin;

    // Levels first, then the mode, so neither pin glitches: CSN idles high (PA14 leaves SWCLK here), CE low.
    csn_port->BSRR = csn_pin;
    ce_port->BRR = ce_pin;
    GPIO_InitTypeDef gpio = {0};
    gpio.Pin = csn_pin;
    gpio.Mode = GPIO_MODE_OUTPUT_PP;
    gpio.Speed = GPIO_SPEED_FREQ_HIGH;
    HAL_GPIO_Init(csn_port, &gpio);
    gpio.Pin = ce_pin;
    HAL_GPIO_Init(ce_port, &gpio);

    // SETUP_AW takes 1..3; a floating or absent MISO cannot echo two different values back.
    reg_write(REG_SETUP_AW, 0x01u);
    bool ok = reg_read(REG_SETUP_AW) == 0x01u;
    reg_write(REG_SETUP_AW, 0x03u);
    s_present = ok && reg_read(REG_SETUP_AW) == 0x03u;
    if (!s_present) {
        // Nothing answered: give the pins back (CSN to a pull-up input, so a header module stays deselected).
        gpio.Mode = GPIO_MODE_INPUT;
        HAL_GPIO_Init(ce_port, &gpio);
        gpio.Pin = csn_pin;
        gpio.Pull = GPIO_PULLUP;
        HAL_GPIO_Init(csn_port, &gpio);
        return false;
    }

    reg_write(REG_CONFIG, 0x0Cu);   // CRC on, 2 bytes, powered down, PTX (the reset value but 2-byte CRC)
    reg_write(REG_STATUS, 0x70u);   // clear RX_DR, TX_DS, MAX_RT
    uint8_t tx = CMD_FLUSH_TX, rx;
    nrf24_xfer(&tx, &rx, 1u);
    tx = CMD_FLUSH_RX;
    nrf24_xfer(&tx, &rx, 1u);
    if (out_status) *out_status = rx;
    return true;
}

bool nrf24_present(void)
{
    return s_present;
}

void nrf24_scan(uint8_t passes, uint8_t counts[NRF24_CHANNELS])
{
    uint8_t config = reg_read(REG_CONFIG);
    uint8_t ch = reg_read(REG_RF_CH);

    nrf24_ce(0u);
    reg_write(REG_CONFIG, (uint8_t)(config | CONFIG_PWR_UP | CONFIG_PRIM_RX));
    if (!(config & CONFIG_PWR_UP)) {
        HAL_Delay(2u);              // Tpd2stby: 1.5 ms with the crystal on the module
    }

    for (uint8_t i = 0; i < NRF24_CHANNELS; i++) {
        counts[i] = 0u;
    }
    while (passes--) {
        for (uint8_t i = 0; i < NRF24_CHANNELS; i++) {
            reg_write(REG_RF_CH, i);
            nrf24_ce(1u);
            delay_us(170u);         // Tstby2a 130 us + Tdelay_AGC 40 us before RPD is valid
            nrf24_ce(0u);           // RPD is latched as RX ends
            if (reg_read(REG_RPD) & 0x01u) {
                counts[i]++;
            }
        }
    }

    reg_write(REG_RF_CH, ch);
    reg_write(REG_CONFIG, config);
}
