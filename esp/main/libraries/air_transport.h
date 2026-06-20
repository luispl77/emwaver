/*
 * EMWaver
 * Copyright (c) 2026 Luis Marnoto
 * SPDX-License-Identifier: Apache-2.0
 *
 * EMWaver Air transport: a device-initiated (outbound) WebSocket client that
 * dials the emwaver.ai pairing relay instead of hosting an inbound LAN server.
 * This is the only control transport on the EMWaver Air; it reuses the existing
 * command registry and binary-packet protocol (the same superframe the LAN
 * Wi-Fi transport speaks) and swaps only the envelope: the device connects out,
 * the relay pairs it with the browser. See AGENTS.md and web/runtime/.
 *
 * Gated behind CONFIG_EMWAVER_AIR_TRANSPORT so the default ESP build is
 * unchanged. The Wi-Fi station (provisioning + association) is still brought up
 * by wifi_transport; this module rides on top once the station has an IP.
 */

#ifndef AIR_TRANSPORT_H
#define AIR_TRANSPORT_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "esp_err.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"

#ifdef __cplusplus
extern "C" {
#endif

/** Register commands and (when a station IP arrives) dial the relay. */
void air_transport_init(QueueHandle_t cmd_queue);

/** Send a binary command response over the relay (status byte + payload). */
esp_err_t air_transport_send_cmd_response(uint8_t status, const uint8_t *payload, size_t payload_len);

/** Send a stream lane (18 bytes of sample data) over the relay. */
esp_err_t air_transport_send_stream_lane(const uint8_t *stream_lane, bool nonblocking);

/** True while the outbound WebSocket to the relay is connected. */
bool air_transport_is_connected(void);

/** Persist a relay base URI to NVS (overrides CONFIG_EMWAVER_AIR_RELAY_URI on
 *  the next boot). Set by USB-CDC/WebSerial provisioning. */
esp_err_t air_transport_set_relay_uri(const char *uri);

#ifdef __cplusplus
}
#endif

#endif // AIR_TRANSPORT_H
