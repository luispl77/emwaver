/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * SPDX-License-Identifier: Apache-2.0
 *
 * EMWaver USB-CDC serial control transport. A USB-CDC ACM serial port that
 * carries the exact same 48-byte SysEx superframe the USB-MIDI transport
 * speaks (F0 7D 'E' 'M' 'W' <42 7-bit bytes> F7), so the command registry,
 * binary-packet protocol and the browser-side codec are reused unchanged; only
 * the USB device class differs. This exists so a WebSerial browser client can
 * flash and provision the device (Wi-Fi credentials, relay URI) over one USB
 * cable.
 *
 * Gated behind CONFIG_EMWAVER_USB_CDC. TinyUSB allows a single device class at
 * a time, so enabling this replaces the USB-MIDI transport (init.c calls one or
 * the other, never both).
 */

#ifndef CDC_TRANSPORT_H
#define CDC_TRANSPORT_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "esp_err.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"

#ifdef __cplusplus
extern "C" {
#endif

/** Install TinyUSB as a CDC-ACM device and start the RX framer. */
void cdc_transport_init(QueueHandle_t cmd_queue);

/** Send a binary command response over CDC (status byte + payload). */
esp_err_t cdc_transport_send_cmd_response(uint8_t status, const uint8_t *payload, size_t payload_len);

/** True while a host has opened the CDC port (DTR asserted). */
bool cdc_transport_is_ready(void);

#ifdef __cplusplus
}
#endif

#endif // CDC_TRANSPORT_H
