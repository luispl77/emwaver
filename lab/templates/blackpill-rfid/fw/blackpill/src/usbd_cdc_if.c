/* CDC interface: byte rings between the USB ISR and the main loop. */
#include <string.h>
#include "usbd_cdc_if.h"

#define TXN 2048U
#define RXN 512U
static uint8_t txring[TXN], rxring[RXN];
static volatile uint32_t txh, txt, rxh, rxt;       /* head = write, tail = read */
static uint8_t usb_rx[CDC_DATA_FS_MAX_PACKET_SIZE];
static uint8_t usb_tx[CDC_DATA_FS_MAX_PACKET_SIZE];
static volatile uint8_t dtr;

static USBD_CDC_LineCodingTypeDef linecoding = { 115200, 0, 0, 8 };

static int8_t CDC_Init(void)
{
  USBD_CDC_SetRxBuffer(&hUsbDevice, usb_rx);
  USBD_CDC_ReceivePacket(&hUsbDevice);
  return USBD_OK;
}

static int8_t CDC_DeInit(void) { dtr = 0; return USBD_OK; }

static int8_t CDC_Control(uint8_t cmd, uint8_t *pbuf, uint16_t length)
{
  (void)length;
  switch (cmd) {
  case CDC_SET_LINE_CODING:
    linecoding.bitrate = (uint32_t)(pbuf[0] | (pbuf[1] << 8) | (pbuf[2] << 16) | ((uint32_t)pbuf[3] << 24));
    linecoding.format = pbuf[4];
    linecoding.paritytype = pbuf[5];
    linecoding.datatype = pbuf[6];
    break;
  case CDC_GET_LINE_CODING:
    pbuf[0] = (uint8_t)linecoding.bitrate;
    pbuf[1] = (uint8_t)(linecoding.bitrate >> 8);
    pbuf[2] = (uint8_t)(linecoding.bitrate >> 16);
    pbuf[3] = (uint8_t)(linecoding.bitrate >> 24);
    pbuf[4] = linecoding.format;
    pbuf[5] = linecoding.paritytype;
    pbuf[6] = linecoding.datatype;
    break;
  case CDC_SET_CONTROL_LINE_STATE:
    /* no-data request: pbuf points at the setup packet, wValue (bit0 = DTR) is at offset 2 */
    dtr = pbuf[2] & 1U;
    break;
  default:
    break;
  }
  return USBD_OK;
}

static int8_t CDC_Receive(uint8_t *buf, uint32_t *len)
{
  for (uint32_t i = 0; i < *len; i++) {
    uint32_t n = (rxh + 1U) % RXN;
    if (n != rxt) { rxring[rxh] = buf[i]; rxh = n; }   /* full: drop */
  }
  USBD_CDC_SetRxBuffer(&hUsbDevice, usb_rx);
  USBD_CDC_ReceivePacket(&hUsbDevice);
  return USBD_OK;
}

static int8_t CDC_TransmitCplt(uint8_t *buf, uint32_t *len, uint8_t epnum)
{ (void)buf; (void)len; (void)epnum; return USBD_OK; }

USBD_CDC_ItfTypeDef USBD_Interface_fops_FS = { CDC_Init, CDC_DeInit, CDC_Control, CDC_Receive, CDC_TransmitCplt };

int cdc_connected(void) { return hUsbDevice.dev_state == USBD_STATE_CONFIGURED; }
int cdc_dtr(void) { return cdc_connected() && dtr; }

void cdc_write(const char *s, uint32_t n)
{
  for (uint32_t i = 0; i < n; i++) {
    uint32_t nx = (txh + 1U) % TXN;
    if (nx == txt) return;                              /* full: drop the rest */
    txring[txh] = (uint8_t)s[i];
    txh = nx;
  }
}

void cdc_puts(const char *s) { cdc_write(s, (uint32_t)strlen(s)); }

int cdc_read(void)
{
  if (rxt == rxh) return -1;
  uint8_t b = rxring[rxt];
  rxt = (rxt + 1U) % RXN;
  return b;
}

void cdc_pump(void)
{
  if (!cdc_connected()) { txt = txh; return; }          /* nobody there: discard */
  USBD_CDC_HandleTypeDef *hcdc = (USBD_CDC_HandleTypeDef *)hUsbDevice.pClassData;
  if (hcdc == NULL || hcdc->TxState != 0U) return;      /* previous packet still in flight */
  uint32_t n = 0;
  while (txt != txh && n < sizeof usb_tx) { usb_tx[n++] = txring[txt]; txt = (txt + 1U) % TXN; }
  if (n == 0) return;
  USBD_CDC_SetTxBuffer(&hUsbDevice, usb_tx, n);
  USBD_CDC_TransmitPacket(&hUsbDevice);
}
