/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * SPDX-License-Identifier: Apache-2.0
 */

#include "uart_transport.h"

#include "sdkconfig.h"

#if defined(CONFIG_EMWAVER_UART_TRANSPORT) && CONFIG_EMWAVER_UART_TRANSPORT

#include <string.h>

#include "driver/uart.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/semphr.h"
#include "command_registry.h"

static const char *TAG = "UART";

#define UART_NUM UART_NUM_0
#define UART_RX_BUF 512u
#define UART_TX_TIMEOUT_MS 100u
#define UART_LINE_MAX 255u

static QueueHandle_t s_cmd_queue;
static SemaphoreHandle_t s_tx_mutex;

static void uart_rx_task(void *arg);
static void uart_enqueue_line(const char *text, size_t text_len);

void uart_transport_init(QueueHandle_t cmd_queue)
{
    s_cmd_queue = cmd_queue;
    s_tx_mutex = xSemaphoreCreateMutex();
    configASSERT(s_tx_mutex != NULL);

    // UART0 is already configured by the ESP-IDF console (115200 8N1 on the
    // board's U0TXD/U0RXD pins, which the CH340K bridges to USB). Installing
    // the driver takes the RX side; the console keeps writing TX via the ROM
    // and our responses go out through the driver. Both share the same TX FIFO
    // — all text, all newline-delimited, no framing collisions.
    esp_err_t err = uart_driver_install(UART_NUM, UART_RX_BUF, UART_RX_BUF, 0, NULL, 0);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "uart_driver_install failed: %s", esp_err_to_name(err));
        return;
    }
    uart_set_baudrate(UART_NUM, CONFIG_ESP_CONSOLE_UART_BAUDRATE);

    BaseType_t created = xTaskCreate(uart_rx_task, "uart_rx", 4096, NULL, 5, NULL);
    configASSERT(created == pdPASS);
    ESP_LOGI(TAG, "uart0 text transport ready (115200 8N1) — type a command, e.g. 'version'");
}

esp_err_t uart_transport_send_text(const char *line)
{
    if (!line) {
        return ESP_ERR_INVALID_ARG;
    }
    size_t len = strlen(line);
    if (len == 0) {
        return ESP_OK;
    }
    if (!s_tx_mutex || xSemaphoreTake(s_tx_mutex, pdMS_TO_TICKS(UART_TX_TIMEOUT_MS)) != pdTRUE) {
        return ESP_FAIL;
    }
    int written = uart_write_bytes(UART_NUM, line, len);
    // Append a newline unless the line already ends with one.
    if (written == (int)len && len > 0 && line[len - 1] != '\n') {
        written += uart_write_bytes(UART_NUM, "\n", 1);
    }
    xSemaphoreGive(s_tx_mutex);
    return written > 0 ? ESP_OK : ESP_FAIL;
}

static void uart_rx_task(void *arg)
{
    (void)arg;
    char line[UART_LINE_MAX + 1];
    size_t len = 0;
    uint8_t buf[64];

    for (;;) {
        int n = uart_read_bytes(UART_NUM, buf, sizeof(buf), pdMS_TO_TICKS(100));
        if (n <= 0) {
            continue;
        }
        for (int i = 0; i < n; ++i) {
            uint8_t ch = buf[i];
            if (ch == '\r') {
                continue; // strip CR; LF terminates a line
            }
            if (ch == '\n') {
                line[len] = '\0';
                if (len > 0) {
                    uart_enqueue_line(line, len);
                }
                len = 0;
                continue;
            }
            if (len < UART_LINE_MAX) {
                line[len++] = (char)ch;
            }
        }
    }
}

static void uart_enqueue_line(const char *text, size_t text_len)
{
    if (!s_cmd_queue || !text || text_len == 0) {
        return;
    }
    command_t cmd;
    memset(&cmd, 0, sizeof(cmd));
    size_t copy = text_len;
    if (copy >= sizeof(cmd.data)) {
        copy = sizeof(cmd.data) - 1;
    }
    memcpy(cmd.data, text, copy);
    cmd.data[copy] = '\0';
    cmd.length = (uint16_t)copy;
    cmd.source = EMW_COMMAND_SOURCE_UART;
    cmd.is_text = true; // UART0 is a newline-delimited text console, never binary
    if (xQueueSendToBack(s_cmd_queue, &cmd, 0) != pdTRUE) {
        ESP_LOGW(TAG, "rx queue full; dropping: %s", text);
    }
}

#endif // CONFIG_EMWAVER_UART_TRANSPORT
