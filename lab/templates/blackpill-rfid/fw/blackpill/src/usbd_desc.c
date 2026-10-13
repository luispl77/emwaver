/* USB descriptors: CDC ACM virtual COM port, ST VCP ids (0483:5740). */
#include "usbd_core.h"
#include "usbd_desc.h"
#include "usbd_conf.h"

#define USBD_VID                 0x0483
#define USBD_PID                 0x5740
#define USBD_LANGID_STRING       0x0409
#define USBD_MANUFACTURER_STRING "EMWaver Lab"
#define USBD_PRODUCT_STRING      "Black Pill F411 (EMWaver Lab)"
#define USBD_CONFIGURATION_STRING "CDC Config"
#define USBD_INTERFACE_STRING    "CDC Interface"
#define USB_SIZ_STRING_SERIAL    0x1AU

static uint8_t *DeviceDescriptor(USBD_SpeedTypeDef s, uint16_t *l);
static uint8_t *LangIDStr(USBD_SpeedTypeDef s, uint16_t *l);
static uint8_t *ManufacturerStr(USBD_SpeedTypeDef s, uint16_t *l);
static uint8_t *ProductStr(USBD_SpeedTypeDef s, uint16_t *l);
static uint8_t *SerialStr(USBD_SpeedTypeDef s, uint16_t *l);
static uint8_t *ConfigStr(USBD_SpeedTypeDef s, uint16_t *l);
static uint8_t *InterfaceStr(USBD_SpeedTypeDef s, uint16_t *l);

USBD_DescriptorsTypeDef FS_Desc = {
  DeviceDescriptor, LangIDStr, ManufacturerStr, ProductStr, SerialStr, ConfigStr, InterfaceStr
};

__ALIGN_BEGIN static uint8_t DeviceDesc[USB_LEN_DEV_DESC] __ALIGN_END = {
  0x12, USB_DESC_TYPE_DEVICE,
  0x00, 0x02,             /* bcdUSB 2.00 */
  0x02, 0x00, 0x00,       /* class CDC (so Windows binds usbser), subclass, protocol */
  USB_MAX_EP0_SIZE,
  LOBYTE(USBD_VID), HIBYTE(USBD_VID),
  LOBYTE(USBD_PID), HIBYTE(USBD_PID),
  0x00, 0x02,             /* bcdDevice 2.00 */
  USBD_IDX_MFC_STR, USBD_IDX_PRODUCT_STR, USBD_IDX_SERIAL_STR,
  USBD_MAX_NUM_CONFIGURATION
};

__ALIGN_BEGIN static uint8_t LangIDDesc[USB_LEN_LANGID_STR_DESC] __ALIGN_END = {
  USB_LEN_LANGID_STR_DESC, USB_DESC_TYPE_STRING, LOBYTE(USBD_LANGID_STRING), HIBYTE(USBD_LANGID_STRING)
};

__ALIGN_BEGIN static uint8_t StringSerial[USB_SIZ_STRING_SERIAL] __ALIGN_END = {
  USB_SIZ_STRING_SERIAL, USB_DESC_TYPE_STRING
};

__ALIGN_BEGIN static uint8_t StrDesc[USBD_MAX_STR_DESC_SIZ] __ALIGN_END;

static uint8_t *DeviceDescriptor(USBD_SpeedTypeDef s, uint16_t *l)
{ (void)s; *l = sizeof(DeviceDesc); return DeviceDesc; }

static uint8_t *LangIDStr(USBD_SpeedTypeDef s, uint16_t *l)
{ (void)s; *l = sizeof(LangIDDesc); return LangIDDesc; }

static uint8_t *ProductStr(USBD_SpeedTypeDef s, uint16_t *l)
{ (void)s; USBD_GetString((uint8_t *)USBD_PRODUCT_STRING, StrDesc, l); return StrDesc; }

static uint8_t *ManufacturerStr(USBD_SpeedTypeDef s, uint16_t *l)
{ (void)s; USBD_GetString((uint8_t *)USBD_MANUFACTURER_STRING, StrDesc, l); return StrDesc; }

static uint8_t *ConfigStr(USBD_SpeedTypeDef s, uint16_t *l)
{ (void)s; USBD_GetString((uint8_t *)USBD_CONFIGURATION_STRING, StrDesc, l); return StrDesc; }

static uint8_t *InterfaceStr(USBD_SpeedTypeDef s, uint16_t *l)
{ (void)s; USBD_GetString((uint8_t *)USBD_INTERFACE_STRING, StrDesc, l); return StrDesc; }

static void IntToUnicode(uint32_t value, uint8_t *pbuf, uint8_t len)
{
  for (uint8_t i = 0; i < len; i++) {
    uint8_t nib = value >> 28;
    pbuf[2 * i] = nib < 10 ? nib + '0' : nib - 10 + 'A';
    pbuf[2 * i + 1] = 0;
    value <<= 4;
  }
}

static uint8_t *SerialStr(USBD_SpeedTypeDef s, uint16_t *l)
{
  (void)s;
  uint32_t a = *(uint32_t *)UID_BASE;
  uint32_t b = *(uint32_t *)(UID_BASE + 4);
  uint32_t c = *(uint32_t *)(UID_BASE + 8);
  a += c;
  IntToUnicode(a, &StringSerial[2], 8);
  IntToUnicode(b, &StringSerial[18], 4);
  *l = USB_SIZ_STRING_SERIAL;
  return StringSerial;
}
