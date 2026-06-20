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
