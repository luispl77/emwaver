#include <string.h>
#include <stdio.h>
#include "stm32f4xx.h"
#include "emw_link.h"
#include "emw_proto.h"
#include "emw_mfrc522.h"
#include "usbd_cdc_if.h"

#define FW_MAJOR 0
#define FW_MINOR 1
#define FW_PATCH 0
#define LANE 18u

extern void rc522_spi_init(void);
extern uint32_t HAL_GetTick(void);

static uint8_t rx[EMW_FRAME_SIZE];
static uint32_t rxn;            /* 0 = idle, 1 = got SYNC0, 2.. = sync1 seen, filling */
static uint32_t rx_started;
static uint8_t staged[16];
static volatile uint8_t active;
static uint8_t rc522_ok;

void emw_link_init(void)
{
  rc522_spi_init();
  uint8_t v = 0;
  rc522_ok = mfrc522_init(&v) ? 1 : 0;
}

int emw_link_active(void) { return active; }
int emw_link_rfid_present(void) { return rc522_ok; }

static void reply(uint8_t status, const uint8_t *payload, uint32_t n)
{
  uint8_t pkt[2 + EMW_FRAME_SIZE] = { EMW_SYNC0, EMW_SYNC1 };
  if (n > EMW_RESP_MAX_PAYLOAD) n = EMW_RESP_MAX_PAYLOAD;
  pkt[2] = status;
  if (payload && n) memcpy(&pkt[3], payload, n);
  cdc_write((const char *)pkt, sizeof pkt);
}
static void ok(const uint8_t *p, uint32_t n) { reply(EMW_RESP_STATUS_OK, p, n); }
static void err(void) { reply(EMW_RESP_STATUS_ERR, NULL, 0); }
static void err_st(uint8_t st) { reply(EMW_RESP_STATUS_ERR, &st, 1); }

/* The driver halts the card (HLTA) after every transaction, and a HALTed card ignores REQA. Cycling the
 * field resets the card to IDLE so each request is self-contained, as emw_proto.h promises. */
static void recycle_field(void)
{
  mfrc522_field(false);
  HAL_Delay(5);
  mfrc522_field(true);
  HAL_Delay(10);
}

static int key_type_ok(uint8_t t) { return t == MFRC522_KEY_A || t == MFRC522_KEY_B; }

static void do_rfid(const uint8_t *c)
{
  uint8_t sub = c[1];
  mfrc522_card_t card;
  uint8_t st;

  if (sub == EMW_RFID_INIT) {            /* allowed when absent: lets the host retry after wiring */
    uint8_t v = 0;
    rc522_ok = mfrc522_init(&v) ? 1 : 0;
    if (rc522_ok) ok(&v, 1); else err_st(v);   /* v = what VersionReg returned (0x00/0xFF = no chip) */
    return;
  }
  if (!rc522_ok) { err(); return; }

  switch (sub) {
  case EMW_RFID_FIELD:
    mfrc522_field(c[2] != 0);
    ok(NULL, 0);
    break;
  case EMW_RFID_SELECT:
    recycle_field();
    st = (uint8_t)mfrc522_select(&card);
    if (st == MFRC522_OK) {
      uint8_t out[7] = { card.atqa[0], card.atqa[1], card.uid[0], card.uid[1], card.uid[2], card.uid[3], card.sak };
      ok(out, sizeof out);
    } else err_st(st);
    break;
  case EMW_RFID_READ: {
    uint8_t blk[16];
    if (!key_type_ok(c[3])) { err(); break; }
    recycle_field();
    st = (uint8_t)mfrc522_read_block(c[2], c[3], &c[4], &card, blk);
    if (st == MFRC522_OK) ok(blk, 16); else err_st(st);
    break;
  }
  case EMW_RFID_STAGE:
    memcpy(staged, &c[2], 16);
    ok(NULL, 0);
    break;
  case EMW_RFID_WRITE:
    if (!key_type_ok(c[3])) { err(); break; }
    recycle_field();
    st = (uint8_t)mfrc522_write_block(c[2], c[3], &c[4], &card, staged);
    if (st == MFRC522_OK) ok(NULL, 0); else err_st(st);
    break;
  default:
    err();
  }
}

static void dispatch(const uint8_t *frame)
{
  const uint8_t *c = frame;              /* cmd lane; the stream lane is unused by this firmware */
  switch (c[0]) {
  case EMW_OP_VERSION: {
    uint8_t v[3] = { FW_MAJOR, FW_MINOR, FW_PATCH };
    ok(v, 3);
    break;
  }
  case EMW_OP_RESET:
    ok(NULL, 0);
    cdc_pump();
    HAL_Delay(20);
    NVIC_SystemReset();
    break;
  case EMW_OP_ENTER_DFU:                 /* non-destructive on the F4: flag + reset into the ROM bootloader */
    ok(NULL, 0);
    cdc_pump();
    HAL_Delay(100);
    app_reboot_to_dfu();
    break;
  case EMW_OP_HARDWARE_UID_GET: {
    uint8_t out[12];
    for (int w = 0; w < 3; w++) {
      uint32_t x = *(volatile uint32_t *)(UID_BASE + 4 * w);
      for (int b = 0; b < 4; b++) out[4 * w + b] = (uint8_t)(x >> (8 * b));
    }
    ok(out, 12);
    break;
  }
  case EMW_OP_BOARD_GET: {
    static const char rfid[] = "rfid-waver", bare[] = "blackpill";
    if (rc522_ok) ok((const uint8_t *)rfid, sizeof rfid - 1);
    else ok((const uint8_t *)bare, sizeof bare - 1);
    break;
  }
  case EMW_OP_RFID:
    do_rfid(c);
    break;
  default:
    err();
  }
}

int emw_link_byte(uint8_t c, uint32_t now)
{
  if (rxn == 0) {
    if (c != EMW_SYNC0) return 0;
    rxn = 1; rx_started = now;
    return 1;
  }
  if (rxn == 1) {
    if (c == EMW_SYNC1) { rxn = 2; return 1; }
    rxn = 0;                             /* lone 0xA5: junk, drop it and reprocess this byte as text */
    return emw_link_byte(c, now);
  }
  rx[rxn - 2] = c;
  if (++rxn == 2 + EMW_FRAME_SIZE) {
    rxn = 0;
    active = 1;
    dispatch(rx);
  }
  return 1;
}

void emw_link_tick(uint32_t now)
{
  if (rxn && (now - rx_started) > 300U) rxn = 0;   /* half a packet never finished: resync */
}

/* ---- text console helpers: handy in the stream log without the page ---- */
void emw_link_text_rfid(void)
{
  char buf[64];
  uint8_t v = 0;
  rc522_ok = mfrc522_init(&v) ? 1 : 0;
  int n = snprintf(buf, sizeof buf, "rc522 %s, VersionReg=0x%02X\r\n", rc522_ok ? "found" : "NOT found", (unsigned)v);
  cdc_write(buf, (uint32_t)n);
}

void emw_link_text_scan(void)
{
  char buf[80];
  mfrc522_card_t card;
  if (!rc522_ok) { cdc_puts("rc522 not initialised (run: rfid)\r\n"); return; }
  recycle_field();
  mfrc522_status_t st = mfrc522_select(&card);
  int n;
  if (st == MFRC522_OK)
    n = snprintf(buf, sizeof buf, "card uid=%02X%02X%02X%02X sak=%02X atqa=%02X%02X\r\n",
                 card.uid[0], card.uid[1], card.uid[2], card.uid[3], card.sak, card.atqa[1], card.atqa[0]);
  else
    n = snprintf(buf, sizeof buf, "no card (status %d)\r\n", (int)st);
  cdc_write(buf, (uint32_t)n);
}
