// MFRC522 driver — see Core/Inc/emw_mfrc522.h.

#include "emw_mfrc522.h"

#include <string.h>

#include "main.h"

extern SPI_HandleTypeDef hspi1;

#define SPI_TIMEOUT_MS   20u
#define CARD_TIMEOUT_MS  30u

// Registers (datasheet table 20).
#define REG_COMMAND     0x01u
#define REG_COMM_IEN    0x02u
#define REG_COMM_IRQ    0x04u
#define REG_DIV_IRQ     0x05u
#define REG_ERROR       0x06u
#define REG_STATUS2     0x08u
#define REG_FIFO_DATA   0x09u
#define REG_FIFO_LEVEL  0x0Au
#define REG_CONTROL     0x0Cu
#define REG_BIT_FRAMING 0x0Du
#define REG_MODE        0x11u
#define REG_TX_CONTROL  0x14u
#define REG_TX_AUTO     0x15u
#define REG_CRC_RESULT_H 0x21u
#define REG_CRC_RESULT_L 0x22u
#define REG_T_MODE      0x2Au
#define REG_T_PRESCALER 0x2Bu
#define REG_T_RELOAD_H  0x2Cu
#define REG_T_RELOAD_L  0x2Du
#define REG_VERSION     0x37u

// Commands.
#define CMD_IDLE        0x00u
#define CMD_CALC_CRC    0x03u
#define CMD_TRANSCEIVE  0x0Cu
#define CMD_MF_AUTHENT  0x0Eu
#define CMD_SOFT_RESET  0x0Fu

// ISO14443A / MIFARE Classic.
#define PICC_WUPA       0x52u
#define PICC_SEL_CL1    0x93u
#define PICC_HALT       0x50u
#define PICC_READ       0x30u
#define PICC_WRITE      0xA0u
#define MIFARE_ACK      0x0Au

#define ERR_MASK        0x1Bu // BufferOvfl | CollErr | ParityErr | ProtocolErr

static bool s_present = false;

// NSS and RST: PA4/PA3 on the RFID Waver (the boot probe), header pins when set.
static GPIO_TypeDef *s_cs_port = GPIOA;
static uint16_t s_cs_pin = GPIO_PIN_4;
static GPIO_TypeDef *s_rst_port = GPIOA;
static uint16_t s_rst_pin = GPIO_PIN_3;

void mfrc522_set_pins(GPIO_TypeDef *cs_port, uint16_t cs_pin, GPIO_TypeDef *rst_port, uint16_t rst_pin)
{
    // Let go of the pins in use before (1.0.5): after a wiring change, e.g. from jumpers (NSS PB6, RST PB7) to the
    // header module (NSS PA14, RST PB6), the old RST would otherwise keep driving what may be the new IRQ line.
    // PA4 stays as it is (the CC1101's CS, or the RFID Waver's own NSS); mfrc522_init then takes the new pins.
    GPIO_InitTypeDef gpio = {0};
    gpio.Mode = GPIO_MODE_INPUT;
    gpio.Pin = s_rst_pin;
    HAL_GPIO_Init(s_rst_port, &gpio);
    if (s_cs_port != GPIOA || s_cs_pin != GPIO_PIN_4) {
        gpio.Pin = s_cs_pin;
        gpio.Pull = GPIO_PULLUP;
        HAL_GPIO_Init(s_cs_port, &gpio);
    }
    s_cs_port = cs_port;
    s_cs_pin = cs_pin;
    s_rst_port = rst_port;
    s_rst_pin = rst_pin;
}

// ---------------------------------------------------------------------------
// SPI plumbing
// ---------------------------------------------------------------------------

static void nss(bool low)
{
    HAL_GPIO_WritePin(s_cs_port, s_cs_pin, low ? GPIO_PIN_RESET : GPIO_PIN_SET);
}

// Address byte: bit7 = read, bits6..1 = address, bit0 = 0.
static void reg_write(uint8_t reg, uint8_t value)
{
    uint8_t tx[2] = {(uint8_t)((reg << 1) & 0x7Eu), value};
    nss(true);
    (void)HAL_SPI_Transmit(&hspi1, tx, 2u, SPI_TIMEOUT_MS);
    nss(false);
}

static uint8_t reg_read(uint8_t reg)
{
    uint8_t tx[2] = {(uint8_t)(((reg << 1) & 0x7Eu) | 0x80u), 0x00u};
    uint8_t rx[2] = {0, 0};
    nss(true);
    (void)HAL_SPI_TransmitReceive(&hspi1, tx, rx, 2u, SPI_TIMEOUT_MS);
    nss(false);
    return rx[1];
}

static void set_bits(uint8_t reg, uint8_t mask)
{
    reg_write(reg, (uint8_t)(reg_read(reg) | mask));
}

static void clear_bits(uint8_t reg, uint8_t mask)
{
    reg_write(reg, (uint8_t)(reg_read(reg) & (uint8_t)~mask));
}

// ---------------------------------------------------------------------------
// Chip control
// ---------------------------------------------------------------------------

static bool version_ok(uint8_t v)
{
    return v == 0x91u || v == 0x92u || v == 0xB2u;
}

void mfrc522_field(bool on)
{
    if (on) {
        set_bits(REG_TX_CONTROL, 0x03u);
    } else {
        clear_bits(REG_TX_CONTROL, 0x03u);
    }
}

bool mfrc522_init(uint8_t *out_version)
{
    GPIO_InitTypeDef gpio = {0};
    __HAL_RCC_GPIOA_CLK_ENABLE();
    __HAL_RCC_GPIOB_CLK_ENABLE();

    // NSS idles high.
    HAL_GPIO_WritePin(s_cs_port, s_cs_pin, GPIO_PIN_SET);
    gpio.Pin = s_cs_pin;
    gpio.Mode = GPIO_MODE_OUTPUT_PP;
    gpio.Pull = GPIO_NOPULL;
    gpio.Speed = GPIO_SPEED_FREQ_HIGH;
    HAL_GPIO_Init(s_cs_port, &gpio);

    // Release the chip from power-down. The oscillator needs ~40 ms to settle.
    HAL_GPIO_WritePin(s_rst_port, s_rst_pin, GPIO_PIN_SET);
    gpio.Pin = s_rst_pin;
    HAL_GPIO_Init(s_rst_port, &gpio);
    HAL_Delay(50);

    uint8_t version = reg_read(REG_VERSION);
    if (out_version) *out_version = version;
    s_present = version_ok(version);

    if (!s_present) {
        // Nothing answered: give the pin back so a different board is not driven.
        gpio.Mode = GPIO_MODE_INPUT;
        HAL_GPIO_Init(s_rst_port, &gpio);
        // A header NSS goes back too, pulled up so a module there stays deselected (PA14 boots that way, 1.0.5);
        // PA4 stays high (it is the CC1101's CS).
        if (s_cs_port != GPIOA || s_cs_pin != GPIO_PIN_4) {
            gpio.Pin = s_cs_pin;
            gpio.Pull = GPIO_PULLUP;
            HAL_GPIO_Init(s_cs_port, &gpio);
        }
        return false;
    }

    reg_write(REG_COMMAND, CMD_SOFT_RESET);
    HAL_Delay(5);

    // Timer: ~24 ms auto-reload, prescaler for 6.78 MHz.
    reg_write(REG_T_MODE, 0x80u);
    reg_write(REG_T_PRESCALER, 0xA9u);
    reg_write(REG_T_RELOAD_H, 0x03u);
    reg_write(REG_T_RELOAD_L, 0xE8u);
    reg_write(REG_TX_AUTO, 0x40u); // force 100% ASK
    reg_write(REG_MODE, 0x3Du);    // CRC preset 0x6363
    mfrc522_field(true);
    return true;
}

bool mfrc522_present(void)
{
    return s_present;
}

// ---------------------------------------------------------------------------
// Card transport
// ---------------------------------------------------------------------------

static void calc_crc(const uint8_t *data, uint8_t len, uint8_t out[2])
{
    reg_write(REG_COMMAND, CMD_IDLE);
    clear_bits(REG_DIV_IRQ, 0x04u);
    set_bits(REG_FIFO_LEVEL, 0x80u);
    for (uint8_t i = 0; i < len; i++) {
        reg_write(REG_FIFO_DATA, data[i]);
    }
    reg_write(REG_COMMAND, CMD_CALC_CRC);

    uint32_t start = HAL_GetTick();
    while (!(reg_read(REG_DIV_IRQ) & 0x04u)) {
        if ((HAL_GetTick() - start) > 5u) break;
    }
    reg_write(REG_COMMAND, CMD_IDLE);
    out[0] = reg_read(REG_CRC_RESULT_L);
    out[1] = reg_read(REG_CRC_RESULT_H);
}

// Send `send` (command `cmd`), collect up to `back_cap` bytes into `back`.
// `*back_bits` receives the received length in bits. `tx_last_bits` is the
// number of valid bits in the last byte sent (0 = all 8; REQA uses 7).
static mfrc522_status_t transceive(uint8_t cmd, const uint8_t *send, uint8_t send_len,
                                   uint8_t *back, uint8_t back_cap, uint16_t *back_bits,
                                   uint8_t tx_last_bits)
{
    const uint8_t irq_en = (cmd == CMD_MF_AUTHENT) ? 0x12u : 0x77u;
    const uint8_t wait_irq = (cmd == CMD_MF_AUTHENT) ? 0x10u : 0x30u;

    reg_write(REG_COMM_IEN, (uint8_t)(irq_en | 0x80u));
    clear_bits(REG_COMM_IRQ, 0x80u);
    set_bits(REG_FIFO_LEVEL, 0x80u);
    reg_write(REG_COMMAND, CMD_IDLE);

    for (uint8_t i = 0; i < send_len; i++) {
        reg_write(REG_FIFO_DATA, send[i]);
    }
    reg_write(REG_BIT_FRAMING, tx_last_bits & 0x07u);
    reg_write(REG_COMMAND, cmd);
    if (cmd == CMD_TRANSCEIVE) {
        set_bits(REG_BIT_FRAMING, 0x80u); // StartSend
    }

    uint32_t start = HAL_GetTick();
    uint8_t n;
    for (;;) {
        n = reg_read(REG_COMM_IRQ);
        if (n & (wait_irq | 0x01u)) break;
        if ((HAL_GetTick() - start) > CARD_TIMEOUT_MS) {
            clear_bits(REG_BIT_FRAMING, 0x80u);
            return MFRC522_ERR_NOTAG;
        }
    }
    clear_bits(REG_BIT_FRAMING, 0x80u);

    if (reg_read(REG_ERROR) & ERR_MASK) {
        return MFRC522_ERR_PROTOCOL;
    }
    if ((n & 0x01u) && !(n & wait_irq)) {
        return MFRC522_ERR_NOTAG; // chip timer fired with nothing received
    }

    if (cmd == CMD_TRANSCEIVE) {
        uint8_t level = reg_read(REG_FIFO_LEVEL);
        uint8_t last = reg_read(REG_CONTROL) & 0x07u;
        if (back_bits) {
            *back_bits = last ? (uint16_t)((level - 1u) * 8u + last) : (uint16_t)(level * 8u);
        }
        if (level > back_cap) level = back_cap;
        for (uint8_t i = 0; i < level; i++) {
            back[i] = reg_read(REG_FIFO_DATA);
        }
    }
    return MFRC522_OK;
}

static void halt(void)
{
    uint8_t buf[4] = {PICC_HALT, 0x00u, 0, 0};
    calc_crc(buf, 2u, &buf[2]);
    (void)transceive(CMD_TRANSCEIVE, buf, 4u, buf, sizeof(buf), NULL, 0u);
    clear_bits(REG_STATUS2, 0x08u); // drop MFCrypto1On
}

mfrc522_status_t mfrc522_select(mfrc522_card_t *card)
{
    uint8_t buf[9];
    uint16_t bits = 0;

    // WUPA — 7-bit frame. Not REQA: every READ/WRITE ends in HLTA, and a halted card answers WUPA only. Twice
    // when unanswered: a card still ACTIVE from the last SELECT drops back to IDLE/HALT on the first, silently.
    mfrc522_status_t st = MFRC522_ERR_NOTAG;
    for (uint8_t i = 0; i < 2u && st == MFRC522_ERR_NOTAG; i++) {
        buf[0] = PICC_WUPA;
        st = transceive(CMD_TRANSCEIVE, buf, 1u, buf, 2u, &bits, 7u);
    }
    if (st != MFRC522_OK) return st;
    if (bits != 16u) return MFRC522_ERR_PROTOCOL;
    card->atqa[0] = buf[0];
    card->atqa[1] = buf[1];

    // Anticollision, cascade level 1.
    buf[0] = PICC_SEL_CL1;
    buf[1] = 0x20u;
    st = transceive(CMD_TRANSCEIVE, buf, 2u, buf, 5u, &bits, 0u);
    if (st != MFRC522_OK) return st;
    if (bits != 40u) return MFRC522_ERR_PROTOCOL;
    if ((uint8_t)(buf[0] ^ buf[1] ^ buf[2] ^ buf[3]) != buf[4]) return MFRC522_ERR_UID;
    if (buf[0] == 0x88u) return MFRC522_ERR_UNSUPPORTED; // cascade tag: 7/10-byte UID
    memcpy(card->uid, buf, 4);

    // Select.
    uint8_t sel[9] = {PICC_SEL_CL1, 0x70u, buf[0], buf[1], buf[2], buf[3], buf[4], 0, 0};
    calc_crc(sel, 7u, &sel[7]);
    st = transceive(CMD_TRANSCEIVE, sel, 9u, buf, 3u, &bits, 0u);
    if (st != MFRC522_OK) return st;
    if (bits != 24u) return MFRC522_ERR_PROTOCOL;
    card->sak = buf[0];
    return MFRC522_OK;
}

static mfrc522_status_t select_and_auth(uint8_t block, uint8_t key_type, const uint8_t key[6],
                                        mfrc522_card_t *card)
{
    mfrc522_status_t st = mfrc522_select(card);
    if (st != MFRC522_OK) return st;

    uint8_t auth[12];
    auth[0] = key_type;
    auth[1] = block;
    memcpy(&auth[2], key, 6);
    memcpy(&auth[8], card->uid, 4);
    st = transceive(CMD_MF_AUTHENT, auth, 12u, auth, sizeof(auth), NULL, 0u);
    if (st != MFRC522_OK || !(reg_read(REG_STATUS2) & 0x08u)) {
        clear_bits(REG_STATUS2, 0x08u);
        return MFRC522_ERR_AUTH;
    }
    return MFRC522_OK;
}

mfrc522_status_t mfrc522_read_block(uint8_t block, uint8_t key_type, const uint8_t key[6],
                                    mfrc522_card_t *card, uint8_t out[16])
{
    mfrc522_status_t st = select_and_auth(block, key_type, key, card);
    if (st != MFRC522_OK) return st;

    uint8_t buf[18] = {PICC_READ, block, 0, 0};
    uint16_t bits = 0;
    calc_crc(buf, 2u, &buf[2]);
    st = transceive(CMD_TRANSCEIVE, buf, 4u, buf, sizeof(buf), &bits, 0u);
    if (st == MFRC522_OK && bits != 144u) st = MFRC522_ERR_PROTOCOL;
    if (st == MFRC522_OK) memcpy(out, buf, 16);

    halt();
    return st;
}

mfrc522_status_t mfrc522_write_block(uint8_t block, uint8_t key_type, const uint8_t key[6],
                                     mfrc522_card_t *card, const uint8_t data[16])
{
    mfrc522_status_t st = select_and_auth(block, key_type, key, card);
    if (st != MFRC522_OK) return st;

    uint8_t buf[18] = {PICC_WRITE, block, 0, 0};
    uint16_t bits = 0;

    // Step 1: the write command; the card answers with a 4-bit ACK.
    calc_crc(buf, 2u, &buf[2]);
    st = transceive(CMD_TRANSCEIVE, buf, 4u, buf, sizeof(buf), &bits, 0u);
    if (st == MFRC522_OK && (bits != 4u || (buf[0] & 0x0Fu) != MIFARE_ACK)) st = MFRC522_ERR_NAK;

    // Step 2: the 16 data bytes + CRC; a second ACK confirms the write.
    if (st == MFRC522_OK) {
        memcpy(buf, data, 16);
        calc_crc(buf, 16u, &buf[16]);
        st = transceive(CMD_TRANSCEIVE, buf, 18u, buf, sizeof(buf), &bits, 0u);
        if (st == MFRC522_OK && (bits != 4u || (buf[0] & 0x0Fu) != MIFARE_ACK)) st = MFRC522_ERR_NAK;
    }

    halt();
    return st;
}
