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
