/*
 * EMWaver
 * Copyright (c) 2026 Luis Marnoto
 * SPDX-License-Identifier: Apache-2.0
 */

#include "air_transport.h"

#include "sdkconfig.h"

#if defined(CONFIG_EMWAVER_AIR_TRANSPORT) && CONFIG_EMWAVER_AIR_TRANSPORT

#include <stdio.h>
#include <string.h>

#include "command_registry.h"
#include "esp_event.h"
#include "esp_log.h"
#include "esp_mac.h"
#include "esp_netif.h"
#include "esp_websocket_client.h"
#include "nvs.h"
#include "usb.h" // EMW_USB_CMD_LANE_SIZE

// Typed WebSocket frames (see web/runtime/src/protocol.ts). The WS frame is
// self-length-delimiting and 8-bit clean, so no MIDI-SysEx envelope is needed.
//   [0x01] control-binary : 18-byte opcode lane (legacy, dual-path)
//   [0x02] stream         : raw sample bytes (device -> app)
//   [0x03] control-text   : UTF-8 CLI command / response
#define AIR_FRAME_TYPE_CONTROL 0x01u
#define AIR_FRAME_TYPE_STREAM 0x02u
#define AIR_FRAME_TYPE_CONTROL_TEXT 0x03u

#define EMW_LANE_SIZE EMW_USB_CMD_LANE_SIZE // 18
#define AIR_RELAY_URI CONFIG_EMWAVER_AIR_RELAY_URI
#define AIR_NVS_NAMESPACE "emwair"
#define AIR_NVS_KEY_RELAY "relay"
#define AIR_RELAY_URI_MAX 128u
#define AIR_WS_SEND_TIMEOUT_MS 1000
#define AIR_WS_RECONNECT_MS 5000
#define AIR_WS_NETWORK_TIMEOUT_MS 10000

static const char *TAG = "AIR_TRANSPORT";

static QueueHandle_t s_cmd_queue;
static esp_websocket_client_handle_t s_client;
static bool s_connected;
static char s_device_id[24];
static char s_uri[AIR_RELAY_URI_MAX + 48];

static void build_device_id(char *out, size_t out_len);
static void load_relay_base(char *out, size_t out_len);
static bool enqueue_command(const uint8_t *data, size_t len, bool is_text);
static esp_err_t send_frame(uint8_t type, const uint8_t *payload, size_t len);
static void websocket_event_handler(void *arg, esp_event_base_t base, int32_t event_id, void *event_data);
static void start_client(void);
static void ip_event_handler(void *arg, esp_event_base_t base, int32_t event_id, void *event_data);

void air_transport_init(QueueHandle_t cmd_queue)
{
    s_cmd_queue = cmd_queue;
    build_device_id(s_device_id, sizeof(s_device_id));

    // Relay base URI: NVS override (set by USB-CDC provisioning) wins over the
    // compile-time default, so the bench IP can change without a rebuild.
    char relay_base[AIR_RELAY_URI_MAX] = {0};
    load_relay_base(relay_base, sizeof(relay_base));
    snprintf(s_uri, sizeof(s_uri), "%s/device?id=%s", relay_base, s_device_id);

    // The Wi-Fi station is brought up by wifi_transport; dial the relay once we
    // actually have an IP, and let the client library handle reconnects.
    (void)esp_event_handler_instance_register(IP_EVENT, IP_EVENT_STA_GOT_IP, ip_event_handler, NULL, NULL);
    ESP_LOGI(TAG, "EMWaver Air transport armed; relay=%s id=%s", relay_base, s_device_id);
}

static void load_relay_base(char *out, size_t out_len)
{
    if (!out || out_len == 0) {
        return;
    }
    nvs_handle_t nvs = 0;
    if (nvs_open(AIR_NVS_NAMESPACE, NVS_READONLY, &nvs) == ESP_OK) {
        size_t len = out_len;
        esp_err_t err = nvs_get_str(nvs, AIR_NVS_KEY_RELAY, out, &len);
        nvs_close(nvs);
        if (err == ESP_OK && out[0] != '\0') {
            return;
        }
    }
    strlcpy(out, AIR_RELAY_URI, out_len);
}

esp_err_t air_transport_set_relay_uri(const char *uri)
{
    if (!uri || uri[0] == '\0' || strlen(uri) >= AIR_RELAY_URI_MAX) {
        return ESP_ERR_INVALID_ARG;
    }
    nvs_handle_t nvs = 0;
    esp_err_t err = nvs_open(AIR_NVS_NAMESPACE, NVS_READWRITE, &nvs);
    if (err != ESP_OK) {
        return err;
    }
    err = nvs_set_str(nvs, AIR_NVS_KEY_RELAY, uri);
    if (err == ESP_OK) {
        err = nvs_commit(nvs);
    }
    nvs_close(nvs);
    if (err == ESP_OK) {
        ESP_LOGI(TAG, "relay base URI provisioned: %s (takes effect on reboot)", uri);
    }
    return err;
}

bool air_transport_is_connected(void)
{
    return s_connected;
}

esp_err_t air_transport_send_cmd_response(uint8_t status, const uint8_t *payload, size_t payload_len)
{
    if (!s_client || !s_connected) {
        return ESP_ERR_INVALID_STATE;
    }
    if (payload_len > (EMW_LANE_SIZE - 1u)) {
        payload_len = EMW_LANE_SIZE - 1u;
    }
    uint8_t body[EMW_LANE_SIZE] = {0};
    body[0] = status;
    if (payload && payload_len > 0) {
        memcpy(&body[1], payload, payload_len);
    }
    return send_frame(AIR_FRAME_TYPE_CONTROL, body, 1u + payload_len);
}

esp_err_t air_transport_send_stream_lane(const uint8_t *stream_lane, bool nonblocking)
{
    (void)nonblocking;
    if (!s_client || !s_connected) {
        return ESP_ERR_INVALID_STATE;
    }
    if (!stream_lane) {
        return ESP_ERR_INVALID_ARG;
    }
    return send_frame(AIR_FRAME_TYPE_STREAM, stream_lane, EMW_LANE_SIZE);
}

esp_err_t air_transport_send_text(const char *line)
{
    if (!s_client || !s_connected) {
        return ESP_ERR_INVALID_STATE;
    }
    if (!line) {
        return ESP_ERR_INVALID_ARG;
    }
    return send_frame(AIR_FRAME_TYPE_CONTROL_TEXT, (const uint8_t *)line, strlen(line));
}

static void build_device_id(char *out, size_t out_len)
{
    uint8_t mac[6] = {0};
    if (esp_efuse_mac_get_default(mac) == ESP_OK) {
        snprintf(out, out_len, "air-%02x%02x%02x", mac[3], mac[4], mac[5]);
    } else {
        strlcpy(out, "air-unknown", out_len);
    }
}

static void ip_event_handler(void *arg, esp_event_base_t base, int32_t event_id, void *event_data)
{
    (void)arg;
    (void)base;
    (void)event_id;
    (void)event_data;
    start_client();
}

static void start_client(void)
{
    if (s_client) {
        return; // already created; the client manages its own reconnects
    }
    esp_websocket_client_config_t config = {
        .uri = s_uri,
        .reconnect_timeout_ms = AIR_WS_RECONNECT_MS,
        .network_timeout_ms = AIR_WS_NETWORK_TIMEOUT_MS,
    };
    s_client = esp_websocket_client_init(&config);
    if (!s_client) {
        ESP_LOGE(TAG, "failed to init WebSocket client for %s", s_uri);
        return;
    }
    (void)esp_websocket_register_events(s_client, WEBSOCKET_EVENT_ANY, websocket_event_handler, NULL);
    esp_err_t err = esp_websocket_client_start(s_client);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "failed to start WebSocket client: %s", esp_err_to_name(err));
        esp_websocket_client_destroy(s_client);
        s_client = NULL;
        return;
    }
    ESP_LOGI(TAG, "dialing relay %s", s_uri);
}

static void websocket_event_handler(void *arg, esp_event_base_t base, int32_t event_id, void *event_data)
{
    (void)arg;
    (void)base;
    const esp_websocket_event_data_t *data = (const esp_websocket_event_data_t *)event_data;
    switch (event_id) {
        case WEBSOCKET_EVENT_CONNECTED:
            s_connected = true;
            ESP_LOGI(TAG, "relay connected");
            break;
        case WEBSOCKET_EVENT_DISCONNECTED:
            s_connected = false;
            ESP_LOGW(TAG, "relay disconnected");
            break;
        case WEBSOCKET_EVENT_DATA:
            // WS binary opcode 0x02 only; require a whole, unfragmented frame.
            if (data && data->op_code == 0x02 && data->payload_offset == 0 &&
                data->data_len == data->payload_len && data->data_len >= 1) {
                const uint8_t *buf = (const uint8_t *)data->data_ptr;
                const uint8_t *body = buf + 1;
                size_t body_len = (size_t)data->data_len - 1u;
                if (buf[0] == AIR_FRAME_TYPE_CONTROL) {
                    (void)enqueue_command(body, body_len, false);
                } else if (buf[0] == AIR_FRAME_TYPE_CONTROL_TEXT) {
                    (void)enqueue_command(body, body_len, true);
                }
                // stream frames are device -> app only; ignore inbound
            }
            break;
        case WEBSOCKET_EVENT_ERROR:
            ESP_LOGW(TAG, "relay transport error");
            break;
        default:
            break;
    }
}

static bool enqueue_command(const uint8_t *data, size_t len, bool is_text)
{
    if (!data || !s_cmd_queue || len == 0) {
        return false;
    }
    command_t cmd = {0};
    if (len > sizeof(cmd.data)) {
        len = sizeof(cmd.data);
    }
    memcpy(cmd.data, data, len);
    cmd.length = (uint16_t)len;
    cmd.source = EMW_COMMAND_SOURCE_AIR;
    cmd.is_text = is_text;
    return xQueueSendToBack(s_cmd_queue, &cmd, 0) == pdTRUE;
}

static esp_err_t send_frame(uint8_t type, const uint8_t *payload, size_t len)
{
    // [type][payload...]; the WS frame supplies the length, so no envelope.
    uint8_t buf[1u + sizeof(((command_t *)0)->data)];
    if (len > sizeof(buf) - 1u) {
        len = sizeof(buf) - 1u;
    }
    buf[0] = type;
    if (payload && len > 0) {
        memcpy(&buf[1], payload, len);
    }
    int total = (int)(len + 1u);
    int sent = esp_websocket_client_send_bin(s_client, (const char *)buf, total,
                                             pdMS_TO_TICKS(AIR_WS_SEND_TIMEOUT_MS));
    return sent == total ? ESP_OK : ESP_FAIL;
}

#endif // CONFIG_EMWAVER_AIR_TRANSPORT
