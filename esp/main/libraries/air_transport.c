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
#include "usb.h" // EMW_USB_FRAME_SIZE, EMW_USB_CMD_LANE_SIZE

#define EMW_SYSEX_BYTES 48u
#define EMW_ENCODED_BYTES 42u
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
static bool decode_payload_7bit_fixed(const uint8_t *in, uint8_t *out);
static void encode_payload_7bit_fixed(const uint8_t *in, uint8_t *out);
static bool enqueue_sysex(const uint8_t *sysex);
static esp_err_t send_superframe(const uint8_t *frame);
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
    uint8_t frame[EMW_USB_FRAME_SIZE] = {0};
    frame[0] = status;
    if (payload && payload_len > 0) {
        memcpy(&frame[1], payload, payload_len);
    }
    return send_superframe(frame);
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
    uint8_t frame[EMW_USB_FRAME_SIZE] = {0};
    memcpy(&frame[EMW_LANE_SIZE], stream_lane, EMW_LANE_SIZE);
    return send_superframe(frame);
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
            // Binary opcode 0x02; only whole 48-byte superframes are commands.
            if (data && data->op_code == 0x02 && data->data_len == (int)EMW_SYSEX_BYTES &&
                data->payload_offset == 0) {
                (void)enqueue_sysex((const uint8_t *)data->data_ptr);
            }
            break;
        case WEBSOCKET_EVENT_ERROR:
            ESP_LOGW(TAG, "relay transport error");
            break;
        default:
            break;
    }
}

static bool enqueue_sysex(const uint8_t *sysex)
{
    if (!sysex || !s_cmd_queue) {
        return false;
    }
    if (sysex[0] != 0xF0 || sysex[1] != 0x7D ||
        sysex[2] != 'E' || sysex[3] != 'M' || sysex[4] != 'W' ||
        sysex[EMW_SYSEX_BYTES - 1u] != 0xF7) {
        return false;
    }

    uint8_t decoded[EMW_USB_FRAME_SIZE] = {0};
    if (!decode_payload_7bit_fixed(&sysex[5], decoded)) {
        return false;
    }

    bool cmd_any = false;
    for (size_t i = 0; i < EMW_LANE_SIZE; ++i) {
        if (decoded[i] != 0) {
            cmd_any = true;
            break;
        }
    }
    if (!cmd_any) {
        // Stream-lane-only frames are not used for the initial (blink) bring-up.
        return true;
    }

    command_t cmd = {0};
    cmd.length = EMW_LANE_SIZE;
    cmd.source = EMW_COMMAND_SOURCE_AIR;
    memcpy(cmd.data, decoded, EMW_LANE_SIZE);
    return xQueueSendToBack(s_cmd_queue, &cmd, 0) == pdTRUE;
}

static esp_err_t send_superframe(const uint8_t *frame)
{
    uint8_t sysex[EMW_SYSEX_BYTES] = {0};
    sysex[0] = 0xF0;
    sysex[1] = 0x7D;
    sysex[2] = 'E';
    sysex[3] = 'M';
    sysex[4] = 'W';
    encode_payload_7bit_fixed(frame, &sysex[5]);
    sysex[EMW_SYSEX_BYTES - 1u] = 0xF7;

    int sent = esp_websocket_client_send_bin(s_client, (const char *)sysex, sizeof(sysex),
                                             pdMS_TO_TICKS(AIR_WS_SEND_TIMEOUT_MS));
    return sent == (int)sizeof(sysex) ? ESP_OK : ESP_FAIL;
}

// 7-bit MIDI-SysEx codec, identical to wifi_transport.c so the same frames flow.
static bool decode_payload_7bit_fixed(const uint8_t *in, uint8_t *out)
{
    size_t in_pos = 0;
    size_t out_pos = 0;
    while (in_pos < EMW_ENCODED_BYTES && out_pos < EMW_USB_FRAME_SIZE) {
        uint8_t prefix = in[in_pos++];
        for (uint8_t j = 0; j < 7u && out_pos < EMW_USB_FRAME_SIZE; ++j) {
            if (in_pos >= EMW_ENCODED_BYTES) {
                return false;
            }
            uint8_t v = (uint8_t)(in[in_pos++] & 0x7Fu);
            if ((prefix & (uint8_t)(1u << j)) != 0u) {
                v |= 0x80u;
            }
            out[out_pos++] = v;
        }
    }
    return out_pos == EMW_USB_FRAME_SIZE;
}

static void encode_payload_7bit_fixed(const uint8_t *in, uint8_t *out)
{
    size_t in_pos = 0;
    size_t out_pos = 0;
    while (in_pos < EMW_USB_FRAME_SIZE && out_pos < EMW_ENCODED_BYTES) {
        uint8_t prefix = 0;
        uint8_t chunk[7] = {0};
        uint8_t chunk_len = 0;
        for (uint8_t j = 0; j < 7u && in_pos < EMW_USB_FRAME_SIZE; ++j) {
            uint8_t value = in[in_pos++];
            if ((value & 0x80u) != 0u) {
                prefix |= (uint8_t)(1u << j);
            }
            chunk[j] = (uint8_t)(value & 0x7Fu);
            chunk_len++;
        }
        out[out_pos++] = prefix;
        for (uint8_t j = 0; j < chunk_len; ++j) {
            out[out_pos++] = chunk[j];
        }
    }
}

#endif // CONFIG_EMWAVER_AIR_TRANSPORT
