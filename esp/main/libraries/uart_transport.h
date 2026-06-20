/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * SPDX-License-Identifier: Apache-2.0
 *
 * EMWaver UART text transport — debug + provisioning over the board's
 * USB-to-UART bridge (CH340K on the EMWaver Air). Shares UART0 with the
 * ESP-IDF log console: log text goes out TX, text commands come in RX, both
 * newline-delimited on the same wire. No binary framing, no SysEx.
 *
 * The runtime control transport is the Wi-Fi relay (air_transport.c); this is
 * only for bench setup — flashing (ROM bootloader via DTR/RTS), reading logs,
 * and running provisioning/debug commands over a USB cable.
 *
 * Gated behind CONFIG_EMWAVER_UART_TRANSPORT.
 */

#ifndef UART_TRANSPORT_H
#define UART_TRANSPORT_H

#include <stddef.h>
#include <stdint.h>

#include "esp_err.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"

#ifdef __cplusplus
extern "C" {
#endif

/** Install the UART0 RX line reader (shares the console UART) and start
 *  enqueuing received text lines as commands. */
void uart_transport_init(QueueHandle_t cmd_queue);

/** Write a text line (response/log) to UART0 TX. Appends a newline. */
esp_err_t uart_transport_send_text(const char *line);

#ifdef __cplusplus
}
#endif

#endif // UART_TRANSPORT_H
