#ifndef WIFI_TRANSPORT_H
#define WIFI_TRANSPORT_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "esp_err.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"

#ifdef __cplusplus
extern "C" {
#endif

void wifi_transport_init(QueueHandle_t cmd_queue);
esp_err_t wifi_transport_provision(const char *ssid, const char *password);
esp_err_t wifi_transport_clear_config(void);
void wifi_transport_suspend_runtime(void);
void wifi_transport_resume_runtime(void);
bool wifi_transport_is_provisioned(void);
bool wifi_transport_is_session_connected(void);
bool wifi_transport_is_station_online(void);
bool wifi_transport_is_reconnecting(void);
uint16_t wifi_transport_last_disconnect_reason(void);
bool wifi_transport_station_ipv4(uint8_t out[4]);

#ifdef __cplusplus
}
#endif

#endif /* WIFI_TRANSPORT_H */
