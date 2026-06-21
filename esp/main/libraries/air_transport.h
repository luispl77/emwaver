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

/** Send a text CLI response line (e.g. "OK 1") over the relay as a control-text
 *  frame. Routed here by command_send_ok/err for source = AIR. */
esp_err_t air_transport_send_text(const char *line);

/** Send a stream lane (18 bytes of sample data) over the relay. */
esp_err_t air_transport_send_stream_lane(const uint8_t *stream_lane, bool nonblocking);

/** Send a coalesced stream payload (many sampler lanes) over the relay in one
 *  frame — far fewer frames than one-per-lane, which the 100 Hz task can't keep
 *  up with at the 10 us sample tick. */
esp_err_t air_transport_send_stream(const uint8_t *data, size_t len, bool nonblocking);

/** Send a transmit credit frame (0x05): two u32 LE fields — cumulative bytes the
 *  device has clocked out of the transmit ring, and the current ring occupancy
 *  (live runway). The app uses consumed to pace tx-data (0x04); ring_count is
 *  instrumentation for measuring the buffer runway under real network jitter. */
esp_err_t air_transport_send_tx_credit(uint32_t consumed, uint32_t ring_count);

/** True while the outbound WebSocket to the relay is connected. */
bool air_transport_is_connected(void);

/** Persist a relay base URI to NVS (overrides CONFIG_EMWAVER_AIR_RELAY_URI on
 *  the next boot). Set by USB-CDC/WebSerial provisioning. */
esp_err_t air_transport_set_relay_uri(const char *uri);

/** OTA self-test confirmation: if the running image is pending verification (a
 *  freshly-OTA'd slot), mark it valid so the A/B bootloader keeps it. Called
 *  when the relay connection comes up — reaching the relay is the health check.
 *  A no-op once the image is already confirmed. */
void air_transport_mark_self_test_ok(void);

#ifdef __cplusplus
}
#endif

#endif // AIR_TRANSPORT_H
