/*
 * EMWaver binary opcodes — TypeScript mirror of esp/main/libraries/emw_proto.h.
 *
 * The .emw bootstrap library (emw-protocol.emw) references these as bare globals
 * (EMW_OP_GPIO, EMW_GPIO_HIGH, ...). The engine injects EMW_OPCODES into every
 * module scope so the canonical scripts run unchanged.
 */

export const EMW_OPCODES = {
  EMW_RESP_STATUS_OK: 0x80,
  EMW_RESP_STATUS_ERR: 0x81,
  EMW_RESP_STATUS_BUSY: 0x82,

  EMW_OP_VERSION: 0x01,
  EMW_OP_RESET: 0x02,
  EMW_OP_HARDWARE_UID_GET: 0x08,
  EMW_OP_BOARD_GET: 0x09,

  // Transport session: control commands (non-discovery) require a claimed
  // session for the requesting source before the device will accept them.
  EMW_OP_TRANSPORT_SESSION: 0x0b,
  EMW_TRANSPORT_SESSION_STATUS: 0x00,
  EMW_TRANSPORT_SESSION_CONNECT: 0x01,
  EMW_TRANSPORT_SESSION_DISCONNECT: 0x02,
  EMW_TRANSPORT_SESSION_HEARTBEAT: 0x03,

  // Command sources (mirror command_registry.h); the browser-over-USB-CDC path
  // is source 5 and must send that byte when claiming a session.
  EMW_COMMAND_SOURCE_USB_CDC: 0x05,

  // Wi-Fi / relay provisioning (EMW_OP_WIFI_CONFIG), used over USB-CDC.
  EMW_OP_WIFI_CONFIG: 0x0a,
  EMW_WIFI_CFG_BEGIN: 0x00,
  EMW_WIFI_CFG_FIELD: 0x01,
  EMW_WIFI_CFG_APPLY: 0x02,
  EMW_WIFI_CFG_CLEAR: 0x03,
  EMW_WIFI_CFG_STATUS: 0x04,
  EMW_WIFI_FIELD_SSID: 0x00,
  EMW_WIFI_FIELD_PASSWORD: 0x01,
  EMW_WIFI_FIELD_RELAY_URI: 0x02,

  EMW_OP_GPIO: 0x10,
  EMW_GPIO_IN: 0x00,
  EMW_GPIO_OUT: 0x01,
  EMW_GPIO_READ: 0x02,
  EMW_GPIO_HIGH: 0x03,
  EMW_GPIO_LOW: 0x04,
  EMW_GPIO_PULL: 0x05,
  EMW_GPIO_INFO: 0x06,

  EMW_OP_ADC_READ: 0x20,
  EMW_ADC_SRC_PIN: 0x00,
  EMW_ADC_SRC_TEMP: 0x01,
  EMW_ADC_SRC_VREFINT: 0x02,
  EMW_ADC_SRC_VBAT: 0x03,

  EMW_OP_UART: 0x30,
  EMW_UART_OPEN: 0x00,
  EMW_UART_CLOSE: 0x01,
  EMW_UART_WRITE: 0x02,
  EMW_UART_READ: 0x03,

  EMW_OP_I2C: 0x40,
  EMW_I2C_OPEN: 0x00,
  EMW_I2C_CLOSE: 0x01,
  EMW_I2C_WRITE: 0x02,
  EMW_I2C_READ: 0x03,
  EMW_I2C_XFER: 0x04,

  EMW_OP_SPI_XFER: 0x50,

  EMW_OP_SAMPLE: 0x60,
  EMW_SAMPLE_START: 0x00,
  EMW_SAMPLE_STOP: 0x01,

  EMW_OP_PWM: 0x70,
  EMW_PWM_FREQ: 0x00,
  EMW_PWM_WRITE: 0x01,
  EMW_PWM_STOP: 0x02,

  EMW_OP_TRANSMIT: 0x80,
  EMW_TRANSMIT_START: 0x00,
  EMW_TRANSMIT_STOP: 0x01,
} as const;

export type OpcodeName = keyof typeof EMW_OPCODES;
