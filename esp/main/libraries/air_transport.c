#include "air_transport.h"

#include "sdkconfig.h"

#if defined(CONFIG_EMWAVER_AIR_TRANSPORT) && CONFIG_EMWAVER_AIR_TRANSPORT

#include <stdio.h>
#include <string.h>

#include "command_registry.h"
#include "esp_crt_bundle.h" // CA bundle for wss:// (relay over TLS)
#include "esp_event.h"
#include "esp_log.h"
#include "esp_mac.h"
#include "esp_netif.h"
#include "esp_ota_ops.h" // esp_ota_mark_app_valid_cancel_rollback (self-test)
#include "esp_websocket_client.h"
#include "nvs.h"
#include "ota_core.h" // relay OTA: stream image bytes to ota_core_write
#include "sampler.h" // sampler_tx_ring_write
#include "usb.h" // EMW_USB_CMD_LANE_SIZE

// Typed WebSocket frames (see web/runtime/src/protocol.ts). The WS frame is
// self-length-delimiting and 8-bit clean, so no MIDI-SysEx envelope is needed.
//   [0x01] control-binary : 18-byte opcode lane (legacy, dual-path)
//   [0x02] stream         : raw sample bytes (device -> app)
//   [0x03] control-text   : UTF-8 CLI command / response
//   [0x04] tx-data        : raw waveform bytes (app -> device) -> transmit ring
//   [0x05] tx-credit      : u32 LE cumulative bytes consumed (device -> app)
//   [0x06] ota-data       : raw firmware image bytes (app -> device) -> ota_core
//   [0x07] ota-progress   : u32 LE received + u8 phase (device -> app)
#define AIR_FRAME_TYPE_CONTROL 0x01u
#define AIR_FRAME_TYPE_STREAM 0x02u
#define AIR_FRAME_TYPE_CONTROL_TEXT 0x03u
#define AIR_FRAME_TYPE_TX_DATA 0x04u
#define AIR_FRAME_TYPE_TX_CREDIT 0x05u
#define AIR_FRAME_TYPE_OTA_DATA 0x06u
#define AIR_FRAME_TYPE_OTA_PROGRESS 0x07u

// ota-progress phase byte
#define AIR_OTA_PHASE_WRITING 0x00u
#define AIR_OTA_PHASE_DONE 0x01u
#define AIR_OTA_PHASE_ERROR 0x02u

#define EMW_LANE_SIZE EMW_USB_CMD_LANE_SIZE // 18
#define AIR_RELAY_URI CONFIG_EMWAVER_AIR_RELAY_URI
#define AIR_NVS_NAMESPACE "emwair"
#define AIR_NVS_KEY_RELAY "relay"
#define AIR_RELAY_URI_MAX 128u
#define AIR_WS_SEND_TIMEOUT_MS 1000
#define AIR_WS_RECONNECT_MS 5000
#define AIR_WS_NETWORK_TIMEOUT_MS 10000
// RX buffer for inbound WS frames. The default (CONFIG_WS_BUFFER_SIZE=1024)
// fragments larger frames, and the DATA handler only accepts whole frames — so
// tx-data (0x04) chunks must stay under this. 4 KiB gives comfortable margin for
// 1 KiB chunks (the app caps chunk size accordingly).
#define AIR_WS_RX_BUFFER_SIZE 4096

static const char *TAG = "AIR_TRANSPORT";

static QueueHandle_t s_cmd_queue;
static esp_websocket_client_handle_t s_client;
static bool s_connected;
static char s_device_id[24];
static char s_uri[AIR_RELAY_URI_MAX + 48];

// Inbound-frame reassembly. A single WS frame can be delivered across several
// DATA events (TCP segmentation / the client's RX buffer), so we accumulate by
// payload_offset until the whole frame (payload_len bytes) has arrived.
static uint8_t s_rx_frame[AIR_WS_RX_BUFFER_SIZE];
static size_t s_rx_expected;
static size_t s_rx_have;

static void build_device_id(char *out, size_t out_len);
static void load_relay_base(char *out, size_t out_len);
static bool enqueue_command(const uint8_t *data, size_t len, bool is_text);
static esp_err_t send_frame(uint8_t type, const uint8_t *payload, size_t len);
static void websocket_event_handler(void *arg, esp_event_base_t base, int32_t event_id, void *event_data);
static void start_client(void);
static void ip_event_handler(void *arg, esp_event_base_t base, int32_t event_id, void *event_data);
static esp_err_t air_transport_send_ota_progress(uint32_t received, uint8_t phase);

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

// Coalesced stream send: many sampler lanes in one frame. send_frame caps at the
// 256-byte command buffer, so this builds its own larger frame. Called only from
// sampler_task, so a static buffer is safe.
static uint8_t s_stream_buf[1u + 2048u];

esp_err_t air_transport_send_stream(const uint8_t *data, size_t len, bool nonblocking)
{
    (void)nonblocking;
    if (!s_client || !s_connected) {
        return ESP_ERR_INVALID_STATE;
    }
    if (!data || len == 0) {
        return ESP_ERR_INVALID_ARG;
    }
    if (len > sizeof(s_stream_buf) - 1u) {
        len = sizeof(s_stream_buf) - 1u;
    }
    s_stream_buf[0] = AIR_FRAME_TYPE_STREAM;
    memcpy(&s_stream_buf[1], data, len);
    int total = (int)len + 1;
    int sent = esp_websocket_client_send_bin(s_client, (const char *)s_stream_buf, total,
                                             pdMS_TO_TICKS(AIR_WS_SEND_TIMEOUT_MS));
    return sent == total ? ESP_OK : ESP_FAIL;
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

esp_err_t air_transport_send_tx_credit(uint32_t consumed, uint32_t ring_count)
{
    if (!s_client || !s_connected) {
        return ESP_ERR_INVALID_STATE;
    }
    uint8_t payload[8] = {
        (uint8_t)(consumed & 0xffu),
        (uint8_t)((consumed >> 8) & 0xffu),
        (uint8_t)((consumed >> 16) & 0xffu),
        (uint8_t)((consumed >> 24) & 0xffu),
        (uint8_t)(ring_count & 0xffu),
        (uint8_t)((ring_count >> 8) & 0xffu),
        (uint8_t)((ring_count >> 16) & 0xffu),
        (uint8_t)((ring_count >> 24) & 0xffu),
    };
    return send_frame(AIR_FRAME_TYPE_TX_CREDIT, payload, sizeof(payload));
}

// ota-progress (0x07): u32 LE received bytes + phase byte. Doubles as the app's
// flow-control credit (it paces the next ota-data chunk on this ack).
static esp_err_t air_transport_send_ota_progress(uint32_t received, uint8_t phase)
{
    if (!s_client || !s_connected) {
        return ESP_ERR_INVALID_STATE;
    }
    uint8_t payload[5] = {
        (uint8_t)(received & 0xffu),
        (uint8_t)((received >> 8) & 0xffu),
        (uint8_t)((received >> 16) & 0xffu),
        (uint8_t)((received >> 24) & 0xffu),
        phase,
    };
    return send_frame(AIR_FRAME_TYPE_OTA_PROGRESS, payload, sizeof(payload));
}

void air_transport_mark_self_test_ok(void)
{
    const esp_partition_t *running = esp_ota_get_running_partition();
    esp_ota_img_states_t state;
    if (running == NULL || esp_ota_get_state_partition(running, &state) != ESP_OK) {
        return;
    }
    if (state == ESP_OTA_IMG_PENDING_VERIFY) {
        if (esp_ota_mark_app_valid_cancel_rollback() == ESP_OK) {
            ESP_LOGI(TAG, "OTA self-test passed: image marked valid (rollback cancelled)");
        } else {
            ESP_LOGW(TAG, "OTA self-test: failed to mark image valid");
        }
    }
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
        .buffer_size = AIR_WS_RX_BUFFER_SIZE,
        // Attach the Mozilla CA bundle so wss:// to the cloud relay
        // (emwaver.ai / *.azurecontainerapps.io) verifies the server cert. Unused
        // for ws:// (LAN bench relay), so it is safe to set unconditionally.
        .crt_bundle_attach = esp_crt_bundle_attach,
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

// Route a complete typed frame ([type][payload]) to its lane.
static void dispatch_frame(const uint8_t *frame, size_t len)
{
    if (len < 1) {
        return;
    }
    const uint8_t *body = frame + 1;
    size_t body_len = len - 1u;
    if (frame[0] == AIR_FRAME_TYPE_CONTROL) {
        (void)enqueue_command(body, body_len, false);
    } else if (frame[0] == AIR_FRAME_TYPE_CONTROL_TEXT) {
        (void)enqueue_command(body, body_len, true);
    } else if (frame[0] == AIR_FRAME_TYPE_TX_DATA) {
        // Bulk transmit data: append straight to the sampler's TX ring (bypasses
        // the command queue). Runs in the WS-client task, not an ISR, so safe.
        sampler_tx_ring_write(body, body_len);
    } else if (frame[0] == AIR_FRAME_TYPE_OTA_DATA) {
        // Bulk firmware image bytes: write straight to the OTA engine (bypasses
        // the command queue, like tx-data). Runs in the WS-client task, not an
        // ISR. Reply with an ota-progress frame so the app can pace + show %.
        if (!ota_core_is_active()) {
            air_transport_send_ota_progress(0, AIR_OTA_PHASE_ERROR);
            return;
        }
        esp_err_t err = ota_core_write(body, body_len);
        if (err != ESP_OK) {
            ota_core_abort();
            ESP_LOGE(TAG, "ota_core_write failed: %s", esp_err_to_name(err));
            air_transport_send_ota_progress(ota_core_received_size(), AIR_OTA_PHASE_ERROR);
            return;
        }
        air_transport_send_ota_progress(ota_core_received_size(), AIR_OTA_PHASE_WRITING);
    }
    // stream / tx-credit / ota-progress frames are device -> app only; ignore inbound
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
            // OTA self-test: reaching the relay is the post-OTA health check. If
            // the running image is pending verification, confirm it now so the
            // A/B bootloader keeps it; a bad image that never gets here rolls
            // back to the previous slot on the next boot.
            air_transport_mark_self_test_ok();
            break;
        case WEBSOCKET_EVENT_DISCONNECTED:
            s_connected = false;
            ESP_LOGW(TAG, "relay disconnected");
            break;
        case WEBSOCKET_EVENT_DATA: {
            // Binary frames only (op_code 0x02; 0x00 = continuation of one). A
            // single frame may span several DATA events, so reassemble it by
            // payload_offset before dispatching.
            if (!data || (data->op_code != 0x02 && data->op_code != 0x00) || data->payload_len == 0) {
                break;
            }
            if (data->payload_len > sizeof(s_rx_frame)) {
                ESP_LOGW(TAG, "dropping oversize WS frame (%d bytes > %u); raise AIR_WS_RX_BUFFER_SIZE",
                         (int)data->payload_len, (unsigned)sizeof(s_rx_frame));
                break;
            }
            if (data->payload_offset == 0) {
                s_rx_expected = data->payload_len;
                s_rx_have = 0;
            }
            if ((size_t)data->payload_offset + (size_t)data->data_len <= s_rx_expected && data->data_len > 0) {
                memcpy(s_rx_frame + data->payload_offset, data->data_ptr, data->data_len);
                s_rx_have += data->data_len;
            }
            if (s_rx_expected > 0 && s_rx_have >= s_rx_expected) {
                dispatch_frame(s_rx_frame, s_rx_expected);
                s_rx_expected = 0;
                s_rx_have = 0;
            }
            break;
        }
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
