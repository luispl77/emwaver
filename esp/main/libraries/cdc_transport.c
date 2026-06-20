/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

#include "cdc_transport.h"

#include "sdkconfig.h"

#if defined(CONFIG_EMWAVER_USB_CDC) && CONFIG_EMWAVER_USB_CDC

#include <string.h>

#include "esp_log.h"
#include "esp_mac.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "tinyusb.h"
#include "tusb.h"
#include "tusb_cdc_acm.h"
#include "emw_proto.h"
#include "command_registry.h"

static const char *TAG = "CDC";

#define EMW_SYSEX_BYTES 48u
#define EMW_ENCODED_BYTES 42u
#define EMW_LANE_SIZE 18u
#define EMW_FRAME_SIZE 36u
#define CDC_PORT TINYUSB_CDC_ACM_0
#define CDC_RX_TMP 64u
#define CDC_TX_TIMEOUT_MS 100u

// esp_tinyusb auto-generates only the device descriptor; the CDC configuration
// descriptor must be provided explicitly (a NULL config descriptor aborts in
// tinyusb_set_descriptors). Mirror usb.c's MIDI pattern for CDC-ACM.
enum {
    ITF_NUM_CDC = 0,
    ITF_NUM_CDC_DATA,
    ITF_NUM_TOTAL,
};
enum {
    EPNUM_CDC_NOTIF = 0x81,
    EPNUM_CDC_OUT = 0x02,
    EPNUM_CDC_IN = 0x82,
};

#define CDC_DESC_TOTAL_LEN (TUD_CONFIG_DESC_LEN + TUD_CDC_DESC_LEN)

static const uint8_t s_cdc_cfg_desc[] = {
    TUD_CONFIG_DESCRIPTOR(1, ITF_NUM_TOTAL, 0, CDC_DESC_TOTAL_LEN, 0, 100),
    TUD_CDC_DESCRIPTOR(ITF_NUM_CDC, 4, EPNUM_CDC_NOTIF, 8, EPNUM_CDC_OUT, EPNUM_CDC_IN, 64),
};

static char s_serial_string[13];
static const char *s_string_desc[] = {
    (char[]){0x09, 0x04}, // 0: supported language = English (0x0409)
    "EMWaver",            // 1: manufacturer
    "EMWaver Air",        // 2: product
    s_serial_string,      // 3: serial (MAC)
    "EMWaver CDC",        // 4: CDC interface
};

static void build_serial_string(void);

static QueueHandle_t s_cmd_queue;
static SemaphoreHandle_t s_tx_mutex;
static volatile bool s_connected;

// SysEx reassembly state. CDC is a raw byte stream, so we frame on the SysEx
// start (0xF0) and accept a fixed 48-byte envelope ending in 0xF7.
static uint8_t s_frame[EMW_SYSEX_BYTES];
static size_t s_frame_len;

static bool decode_payload_7bit_fixed(const uint8_t *in, uint8_t *out);
static void encode_payload_7bit_fixed(const uint8_t *in, uint8_t *out);
static void process_sysex_frame(const uint8_t *sysex);
static void feed_byte(uint8_t b);
static void cdc_rx_cb(int itf, cdcacm_event_t *event);
static void cdc_line_state_cb(int itf, cdcacm_event_t *event);

void cdc_transport_init(QueueHandle_t cmd_queue)
{
    s_cmd_queue = cmd_queue;
    s_tx_mutex = xSemaphoreCreateMutex();
    configASSERT(s_tx_mutex != NULL);
    s_frame_len = 0;
    build_serial_string();

    const tinyusb_config_t tusb_cfg = {
        .device_descriptor = NULL, // default device descriptor (VID/PID from Kconfig)
        .string_descriptor = s_string_desc,
        .string_descriptor_count = sizeof(s_string_desc) / sizeof(s_string_desc[0]),
        .external_phy = false,
#if (TUD_OPT_HIGH_SPEED)
        .fs_configuration_descriptor = s_cdc_cfg_desc,
        .hs_configuration_descriptor = s_cdc_cfg_desc,
        .qualifier_descriptor = NULL,
#else
        .configuration_descriptor = s_cdc_cfg_desc,
#endif
    };
    ESP_ERROR_CHECK(tinyusb_driver_install(&tusb_cfg));

    const tinyusb_config_cdcacm_t acm_cfg = {
        .usb_dev = TINYUSB_USBDEV_0,
        .cdc_port = CDC_PORT,
        .callback_rx = &cdc_rx_cb,
        .callback_line_state_changed = &cdc_line_state_cb,
    };
    ESP_ERROR_CHECK(tusb_cdc_acm_init(&acm_cfg));
    ESP_LOGI(TAG, "usb-cdc transport initialized");
}

bool cdc_transport_is_ready(void)
{
    return s_connected && tusb_cdc_acm_initialized(CDC_PORT);
}

esp_err_t cdc_transport_send_cmd_response(uint8_t status, const uint8_t *payload, size_t payload_len)
{
    if (payload_len > (EMW_LANE_SIZE - 1u)) {
        payload_len = EMW_LANE_SIZE - 1u;
    }

    uint8_t frame[EMW_FRAME_SIZE] = {0};
    frame[0] = status;
    if (payload && payload_len > 0) {
        memcpy(&frame[1], payload, payload_len);
    }

    uint8_t sysex[EMW_SYSEX_BYTES] = {0};
    sysex[0] = 0xF0;
    sysex[1] = 0x7D;
    sysex[2] = 'E';
    sysex[3] = 'M';
    sysex[4] = 'W';
    encode_payload_7bit_fixed(frame, &sysex[5]);
    sysex[EMW_SYSEX_BYTES - 1u] = 0xF7;

    if (!s_tx_mutex || xSemaphoreTake(s_tx_mutex, pdMS_TO_TICKS(CDC_TX_TIMEOUT_MS)) != pdTRUE) {
        return ESP_FAIL;
    }

    size_t queued = tinyusb_cdcacm_write_queue(CDC_PORT, sysex, sizeof(sysex));
    esp_err_t err = (queued == sizeof(sysex)) ? ESP_OK : ESP_FAIL;
    if (err == ESP_OK) {
        err = tinyusb_cdcacm_write_flush(CDC_PORT, pdMS_TO_TICKS(CDC_TX_TIMEOUT_MS));
    }
    xSemaphoreGive(s_tx_mutex);
    return err;
}

static void cdc_rx_cb(int itf, cdcacm_event_t *event)
{
    (void)event;
    uint8_t buf[CDC_RX_TMP];
    size_t rx = 0;
    do {
        if (tinyusb_cdcacm_read((tinyusb_cdcacm_itf_t)itf, buf, sizeof(buf), &rx) != ESP_OK) {
            break;
        }
        for (size_t i = 0; i < rx; ++i) {
            feed_byte(buf[i]);
        }
    } while (rx == sizeof(buf));
}

static void cdc_line_state_cb(int itf, cdcacm_event_t *event)
{
    (void)itf;
    s_connected = event != NULL && event->line_state_changed_data.dtr;
}

static void feed_byte(uint8_t b)
{
    if (s_frame_len == 0 && b != 0xF0) {
        return; // resync: wait for a SysEx start byte
    }
    s_frame[s_frame_len++] = b;
    if (s_frame_len == EMW_SYSEX_BYTES) {
        if (s_frame[EMW_SYSEX_BYTES - 1u] == 0xF7) {
            process_sysex_frame(s_frame);
        }
        s_frame_len = 0;
    }
}

static void process_sysex_frame(const uint8_t *sysex)
{
    if (sysex[1] != 0x7D || sysex[2] != 'E' || sysex[3] != 'M' || sysex[4] != 'W') {
        return;
    }

    uint8_t decoded[EMW_FRAME_SIZE] = {0};
    if (!decode_payload_7bit_fixed(&sysex[5], decoded)) {
        return;
    }

    bool cmd_any = false;
    for (size_t i = 0; i < EMW_LANE_SIZE; ++i) {
        if (decoded[i] != 0) {
            cmd_any = true;
            break;
        }
    }
    if (!cmd_any || s_cmd_queue == NULL) {
        // Stream-lane-only frames are not used by the CDC provisioning path.
        return;
    }

    command_t cmd = {0};
    cmd.length = EMW_LANE_SIZE;
    cmd.source = EMW_COMMAND_SOURCE_USB_CDC;
    memcpy(cmd.data, decoded, EMW_LANE_SIZE);
    if (xQueueSendToBack(s_cmd_queue, &cmd, 0) != pdTRUE) {
        ESP_LOGW(TAG, "cdc rx queue full; dropping frame");
    }
}

// 7-bit MIDI-SysEx codec, identical to usb.c/air_transport.c so the same frames
// flow over any envelope.
static bool decode_payload_7bit_fixed(const uint8_t *in, uint8_t *out)
{
    size_t in_pos = 0;
    size_t out_pos = 0;
    while (in_pos < EMW_ENCODED_BYTES && out_pos < EMW_FRAME_SIZE) {
        uint8_t prefix = in[in_pos++];
        for (uint8_t j = 0; j < 7u && out_pos < EMW_FRAME_SIZE; ++j) {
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
    return out_pos == EMW_FRAME_SIZE;
}

static void encode_payload_7bit_fixed(const uint8_t *in, uint8_t *out)
{
    size_t in_pos = 0;
    size_t out_pos = 0;
    while (in_pos < EMW_FRAME_SIZE && out_pos < EMW_ENCODED_BYTES) {
        uint8_t prefix = 0;
        uint8_t chunk[7] = {0};
        uint8_t chunk_len = 0;
        for (uint8_t j = 0; j < 7u && in_pos < EMW_FRAME_SIZE; ++j) {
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

static void build_serial_string(void)
{
    uint8_t mac[6] = {0};
    if (esp_efuse_mac_get_default(mac) != ESP_OK) {
        return;
    }
    snprintf(s_serial_string, sizeof(s_serial_string), "%02X%02X%02X%02X%02X%02X",
             mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
}

#endif // CONFIG_EMWAVER_USB_CDC
