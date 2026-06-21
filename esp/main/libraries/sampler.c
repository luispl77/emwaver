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

#include "sampler.h"

#include <limits.h>
#include <string.h>

#include "command_registry.h"
#include "driver/gpio.h"
#include "driver/ledc.h"
#include "driver/timer.h"
#include "esp_err.h"
#include "esp_intr_alloc.h"
#include "esp_ipc.h" // esp_ipc_call_blocking: register the bit-bang ISR on a chosen core
#include "esp_log.h"
#include "esp_private/esp_gpio_reserve.h" // esp_gpio_revoke: release pin LEDC reserved
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "hal/ledc_ll.h"
#include "usb.h"
#include "wifi_transport.h"
#if defined(CONFIG_EMWAVER_AIR_TRANSPORT) && CONFIG_EMWAVER_AIR_TRANSPORT
#include "air_transport.h"
#endif

// 64 lanes (~92 ms of runway at the 10 us tick) so the 100 Hz drain task can
// absorb send jitter without overflowing; lanes are coalesced into one frame.
#define SAMPLER_RING_LANES 64u
#define SAMPLER_RING_MASK (SAMPLER_RING_LANES - 1u)
#define SAMPLER_TIMER_GROUP TIMER_GROUP_0
#define SAMPLER_TIMER TIMER_0
#define TRANSMIT_TIMER TIMER_1
#define DEFAULT_TICK_US 10u
#define MIN_TICK_US 5u
#define TRANSMISSION_TIMEOUT_MS 2000u
#define TRANSMISSION_IDLE_EXIT_MS 100u
#define TRANSMISSION_START_FILL_BYTES 250u
#define MONITOR_CHECK_INTERVAL_MS 10u

// AIR (relay) transmit: the app streams waveform bytes into a device-side ring
// over WS frame 0x04, paced by credit frames (0x05, cumulative bytes consumed).
// The ring is the runway that hides the internet round-trip so the bit-banger
// never underruns: 64 KiB ~= 5.2 s at the 10 us / 100 kbit/s tick. We have ample
// internal SRAM (no PSRAM; ~173 KiB free DRAM with this ring), so size it
// generously: any waveform that fits is sent in one window and fully buffered
// before clocking, making it immune to network latency. Measured underrun cliff
// is ~RTT 1 s for streams larger than the ring; cloud RTT is 20-300 ms.
#define TX_RING_SIZE 65536u
#define TX_RING_MASK (TX_RING_SIZE - 1u)
#define TX_CREDIT_LOW_WATER (TX_RING_SIZE / 2u)   // announce room below half full
#define TX_CREDIT_MIN_DELTA (TX_RING_SIZE / 4u)   // hysteresis: bytes drained per credit
#define TRANSMISSION_AIR_IDLE_EXIT_MS 1000u        // generous: end-of-stream RTT
// Run the 100 kHz bit-bang ISRs (sampling + transmit) on APP_CPU so they don't
// starve the WiFi/lwIP/WebSocket path (which lives on PRO_CPU); on the WiFi core
// a 10 us ISR drops stream/tx-data/credit frames under load — which corrupts
// both capture fidelity and retransmission.
#define BITBANG_ISR_CORE 1
#define TRANSMIT_PWM_DEFAULT_FREQ_HZ 38000u
#define TRANSMIT_PWM_DEFAULT_DUTY_PERCENT 50u
#define TRANSMIT_PWM_MAX_FREQ_HZ 1000000u
#define TRANSMIT_PWM_MIN_FREQ_HZ 1u

static const char *TAG = "SAMPLER";

static portMUX_TYPE s_sampler_lock = portMUX_INITIALIZER_UNLOCKED;

static volatile uint8_t sampler_ring[SAMPLER_RING_LANES][EMW_USB_CMD_LANE_SIZE];
static volatile uint8_t sampler_overflow_lane[EMW_USB_CMD_LANE_SIZE];
static volatile uint8_t sampler_ring_head;
static volatile uint8_t sampler_ring_tail;
static volatile uint8_t sampler_ring_count;
static volatile uint8_t sampler_overflow_active;
static volatile uint8_t sampler_bit_index;
static volatile uint8_t sampler_byte_index;
static volatile uint8_t sampler_current_byte;
static volatile uint8_t sampler_stream_source;

static volatile uint8_t tx_bit_index;
static volatile uint8_t tx_current_byte;
static volatile uint8_t tx_out_enabled;

// AIR transmit ring (SPSC: producer = WS-client task via sampler_tx_ring_write,
// consumer = transmission_isr). Indices guarded by s_tx_lock; payload copied
// outside the lock. tx_consumed is the cumulative byte count the ISR has clocked
// out, reported back to the app as credit.
static portMUX_TYPE s_tx_lock = portMUX_INITIALIZER_UNLOCKED;
static uint8_t tx_ring[TX_RING_SIZE];
static volatile uint32_t tx_ring_head;
static volatile uint32_t tx_ring_tail;
static volatile uint32_t tx_ring_count;
static volatile uint32_t tx_consumed;
static volatile uint32_t tx_received; // diag: total bytes accepted into the ring
static volatile uint32_t tx_dropped;  // diag: bytes dropped because the ring was full
static uint8_t transmit_source;

static intr_handle_t sampling_timer_isr_handle;
static intr_handle_t transmission_timer_isr_handle;
static TaskHandle_t sampler_task_handle;
static TaskHandle_t transmission_monitor_task_handle;

static uint16_t sampler_pin;
static bool sampling_active;
static bool transmission_active;
static uint32_t sampling_tick_us;
static uint32_t transmit_tick_us;
static bool transmit_use_pwm;
static uint32_t transmit_pwm_freq_hz;
static uint8_t transmit_pwm_duty_percent;
static bool transmit_pwm_configured;
static bool transmit_pwm_enabled_state;
static ledc_mode_t transmit_ledc_speed_mode = LEDC_LOW_SPEED_MODE;
static ledc_timer_t transmit_ledc_timer = LEDC_TIMER_0;
static ledc_channel_t transmit_ledc_channel = LEDC_CHANNEL_0;

static void sampler_start_command(int pin);
static void sampler_stop_command(void);
static void transmit_start_command(int pin, bool pwm, int freq_hz, int duty_percent);
static void transmit_stop_command(void);
static void sampler_task(void *pv_parameters);
static void transmission_monitor_task(void *pv_parameters);
static void sampling_isr(void *arg);
static void transmission_isr(void *arg);
static bool sampler_start_impl(int pin, uint8_t tick_us, const char **err_msg);
static bool sampler_stop_impl(const char **err_msg);
static bool transmit_start_impl(int pin, bool pwm, int freq_hz, int duty_percent, uint8_t tick_us, uint8_t source, const char **err_msg);
static bool transmit_stop_impl(const char **err_msg);
static bool transmit_pwm_configure(gpio_num_t gpio, uint32_t freq_hz, uint8_t duty_percent, const char **err_msg);
static void IRAM_ATTR transmit_pwm_set_enabled_isr(bool enabled);
static void transmit_pwm_stop(void);
static void configure_timer(timer_group_t group, timer_idx_t timer, uint32_t interval_us, bool auto_reload);
static uint32_t normalize_tick_us(uint8_t requested_us);
static void reset_sampler_state(void);
static void reset_transmission_state(void);
static void reset_tx_ring(void);
static esp_err_t register_bitbang_isr(timer_idx_t timer, void (*isr)(void *), intr_handle_t *handle);

void sampler_module_init(void)
{
    sampling_timer_isr_handle = NULL;
    transmission_timer_isr_handle = NULL;
    sampler_task_handle = NULL;
    transmission_monitor_task_handle = NULL;
    sampling_active = false;
    transmission_active = false;
    sampler_pin = 0;
    sampling_tick_us = DEFAULT_TICK_US;
    transmit_tick_us = DEFAULT_TICK_US;
    transmit_use_pwm = true;
    transmit_pwm_freq_hz = TRANSMIT_PWM_DEFAULT_FREQ_HZ;
    transmit_pwm_duty_percent = TRANSMIT_PWM_DEFAULT_DUTY_PERCENT;
    transmit_pwm_configured = false;
    transmit_pwm_enabled_state = false;
    reset_sampler_state();
    reset_transmission_state();
}

void sampler_register_commands(void)
{
    bool ok = true;
    ok &= register_command(
        "sample start",
        (void *)sampler_start_command,
        (const cmd_arg_spec_t[]){
            {"pin", CMD_ARG_INT, true},
            {NULL, CMD_ARG_DONE, false},
        });
    ok &= register_command(
        "sample stop",
        (void *)sampler_stop_command,
        (const cmd_arg_spec_t[]){
            {NULL, CMD_ARG_DONE, false},
        });
    ok &= register_command(
        "transmit start",
        (void *)transmit_start_command,
        (const cmd_arg_spec_t[]){
            {"pin", CMD_ARG_INT, true},
            {"pwm", CMD_ARG_BOOL, false},
            {"freq", CMD_ARG_INT, false},
            {"duty", CMD_ARG_INT, false},
            {NULL, CMD_ARG_DONE, false},
        });
    ok &= register_command(
        "transmit stop",
        (void *)transmit_stop_command,
        (const cmd_arg_spec_t[]){
            {NULL, CMD_ARG_DONE, false},
        });
    if (!ok) {
        ESP_LOGE(TAG, "failed to register sampler commands");
    }
}

bool sampler_is_sampling(void)
{
    return sampling_active;
}

bool sampler_is_transmitting(void)
{
    return transmission_active;
}

void sampler_set_stream_source(uint8_t source)
{
    portENTER_CRITICAL(&s_sampler_lock);
    sampler_stream_source = source;
    portEXIT_CRITICAL(&s_sampler_lock);
}

void sampler_stop_all(void)
{
    sampler_stop_sampling();
    sampler_stop_transmission();
}

static void configure_timer(timer_group_t group, timer_idx_t timer, uint32_t interval_us, bool auto_reload)
{
    timer_config_t config = {
        .divider = 80,
        .counter_dir = TIMER_COUNT_UP,
        .counter_en = TIMER_PAUSE,
        .alarm_en = TIMER_ALARM_EN,
        .auto_reload = auto_reload,
    };

    timer_init(group, timer, &config);
    timer_set_counter_value(group, timer, 0);
    timer_set_alarm_value(group, timer, interval_us);
    timer_enable_intr(group, timer);
}

static uint32_t normalize_tick_us(uint8_t requested_us)
{
    if (requested_us == 0u) {
        return DEFAULT_TICK_US;
    }
    if (requested_us < MIN_TICK_US) {
        return MIN_TICK_US;
    }
    return requested_us;
}

static void reset_sampler_state(void)
{
    portENTER_CRITICAL(&s_sampler_lock);
    sampler_ring_head = 0;
    sampler_ring_tail = 0;
    sampler_ring_count = 0;
    sampler_overflow_active = 0;
    sampler_bit_index = 0;
    sampler_byte_index = 0;
    sampler_current_byte = 0;
    sampler_stream_source = EMW_COMMAND_SOURCE_UNKNOWN;
    memset((void *)sampler_ring, 0, sizeof(sampler_ring));
    memset((void *)sampler_overflow_lane, 0, sizeof(sampler_overflow_lane));
    portEXIT_CRITICAL(&s_sampler_lock);
}

static void reset_transmission_state(void)
{
    tx_bit_index = 0;
    tx_current_byte = 0;
    tx_out_enabled = 0;
}

static void reset_tx_ring(void)
{
    portENTER_CRITICAL(&s_tx_lock);
    tx_ring_head = 0;
    tx_ring_tail = 0;
    tx_ring_count = 0;
    tx_consumed = 0;
    tx_received = 0;
    tx_dropped = 0;
    portEXIT_CRITICAL(&s_tx_lock);
}

// Producer side of the AIR transmit ring, called from the WS-client task when a
// 0x04 tx-data frame arrives. Appends as much as fits; drops the rest (credit
// flow control is what keeps the app from ever overrunning the ring). Indices
// move under the spinlock; the byte copy runs outside it (only the producer
// writes the head region, only the ISR reads the tail region).
void sampler_tx_ring_write(const uint8_t *data, size_t len)
{
    if (!data || len == 0u || !transmission_active ||
        transmit_source != EMW_COMMAND_SOURCE_AIR) {
        return;
    }
    size_t written = 0;
    while (written < len) {
        portENTER_CRITICAL(&s_tx_lock);
        uint32_t head = tx_ring_head;
        uint32_t free = TX_RING_SIZE - tx_ring_count;
        portEXIT_CRITICAL(&s_tx_lock);
        if (free == 0u) {
            tx_dropped += (uint32_t)(len - written);
            break; // ring full: drop (should not happen with credit pacing)
        }
        uint32_t chunk = (uint32_t)(len - written);
        if (chunk > free) {
            chunk = free;
        }
        for (uint32_t k = 0; k < chunk; ++k) {
            tx_ring[(head + k) & TX_RING_MASK] = data[written + k];
        }
        portENTER_CRITICAL(&s_tx_lock);
        tx_ring_head = (tx_ring_head + chunk) & TX_RING_MASK;
        tx_ring_count += chunk;
        tx_received += chunk;
        portEXIT_CRITICAL(&s_tx_lock);
        written += chunk;
    }
}

static void sampler_start_command(int pin)
{
    const char *err = NULL;
    if (!sampler_start_impl(pin, DEFAULT_TICK_US, &err)) {
        ESP_LOGW(TAG, "sample start failed: %s", err ? err : "unknown");
        command_send_err(err ? err : "sample start failed");
        return;
    }
    // Route the capture stream back to whoever issued the command (the binary
    // opcode path does the same in handle_sample_opcode). Reply OK promptly so
    // the app's request FIFO doesn't stall on a command that otherwise never
    // answers — the stream then arrives on the separate stream lane.
    sampler_set_stream_source(command_get_active_source());
    command_send_ok(NULL, 0);
}

static void sampler_stop_command(void)
{
    const char *err = NULL;
    if (!sampler_stop_impl(&err)) {
        ESP_LOGW(TAG, "sample stop failed: %s", err ? err : "unknown");
        command_send_err(err ? err : "sample stop failed");
        return;
    }
    sampler_set_stream_source(EMW_COMMAND_SOURCE_UNKNOWN);
    command_send_ok(NULL, 0);
}

static void transmit_start_command(int pin, bool pwm, int freq_hz, int duty_percent)
{
    const char *err = NULL;
    uint8_t source = command_get_active_source();
    if (!transmit_start_impl(pin, pwm, freq_hz, duty_percent, DEFAULT_TICK_US, source, &err)) {
        ESP_LOGW(TAG, "transmit start failed: %s", err ? err : "unknown");
        command_send_err(err ? err : "transmit start failed");
        return;
    }
    if (source == EMW_COMMAND_SOURCE_AIR) {
        // Tell the app the ring (window) size so it can stream tx-data ahead by
        // up to this many bytes before waiting on credit. u32 LE (a u16 would
        // overflow at a 64 KiB ring).
        uint8_t ringsize[4] = {
            (uint8_t)(TX_RING_SIZE & 0xffu),
            (uint8_t)((TX_RING_SIZE >> 8) & 0xffu),
            (uint8_t)((TX_RING_SIZE >> 16) & 0xffu),
            (uint8_t)((TX_RING_SIZE >> 24) & 0xffu),
        };
        command_send_ok(ringsize, sizeof(ringsize));
    } else {
        command_send_ok(NULL, 0);
    }
}

static void transmit_stop_command(void)
{
    const char *err = NULL;
    if (!transmit_stop_impl(&err)) {
        ESP_LOGW(TAG, "transmit stop failed: %s", err ? err : "unknown");
        command_send_err(err ? err : "transmit stop failed");
        return;
    }
    command_send_ok(NULL, 0);
}

static void sampler_task(void *pv_parameters)
{
    (void)pv_parameters;

    for (;;) {
        uint32_t notification = 0;
        if (xTaskNotifyWait(0, ULONG_MAX, &notification, pdMS_TO_TICKS(1)) == pdTRUE && notification == 1u) {
            break;
        }

        if (sampling_active) {
            uint8_t stream_source = EMW_COMMAND_SOURCE_UNKNOWN;
            portENTER_CRITICAL(&s_sampler_lock);
            stream_source = sampler_stream_source;
            portEXIT_CRITICAL(&s_sampler_lock);

#if defined(CONFIG_EMWAVER_AIR_TRANSPORT) && CONFIG_EMWAVER_AIR_TRANSPORT
            if (stream_source == EMW_COMMAND_SOURCE_AIR) {
                // Coalesce every queued lane into one frame. At 100 kHz the ring
                // fills far faster than the 100 Hz task can ship 18-byte frames
                // one-per-wakeup, so we drain it all and send once.
                static uint8_t coalesced[SAMPLER_RING_LANES * EMW_USB_CMD_LANE_SIZE];
                size_t total = 0;
                for (;;) {
                    uint8_t idx = 0;
                    bool has = false;
                    portENTER_CRITICAL(&s_sampler_lock);
                    if (sampler_ring_count > 0u) {
                        idx = sampler_ring_tail;
                        has = true;
                    }
                    portEXIT_CRITICAL(&s_sampler_lock);
                    if (!has || total + EMW_USB_CMD_LANE_SIZE > sizeof(coalesced)) {
                        break;
                    }
                    memcpy(coalesced + total, (const void *)sampler_ring[idx], EMW_USB_CMD_LANE_SIZE);
                    total += EMW_USB_CMD_LANE_SIZE;
                    portENTER_CRITICAL(&s_sampler_lock);
                    sampler_ring_tail = (uint8_t)((sampler_ring_tail + 1u) & SAMPLER_RING_MASK);
                    sampler_ring_count--;
                    portEXIT_CRITICAL(&s_sampler_lock);
                }
                if (total > 0) {
                    (void)air_transport_send_stream(coalesced, total, true);
                }
            } else
#endif
            {
                // WIFI / USB: per-lane (legacy).
                uint8_t lane_index = 0;
                bool has_lane = false;
                portENTER_CRITICAL(&s_sampler_lock);
                if (sampler_ring_count > 0u) {
                    lane_index = sampler_ring_tail;
                    has_lane = true;
                }
                portEXIT_CRITICAL(&s_sampler_lock);
                if (has_lane) {
                    esp_err_t err;
                    if (stream_source == EMW_COMMAND_SOURCE_WIFI) {
                        err = wifi_transport_send_stream_lane((const uint8_t *)sampler_ring[lane_index], true);
                    } else {
                        err = usb_send_stream_lane((const uint8_t *)sampler_ring[lane_index], true);
                    }
                    if (err == ESP_OK) {
                        portENTER_CRITICAL(&s_sampler_lock);
                        if (sampler_ring_count > 0u) {
                            sampler_ring_tail = (uint8_t)((sampler_ring_tail + 1u) & SAMPLER_RING_MASK);
                            sampler_ring_count--;
                        }
                        portEXIT_CRITICAL(&s_sampler_lock);
                    }
                }
            }
        }

        usb_poll_tx();
    }

    sampler_task_handle = NULL;
    vTaskDelete(NULL);
}

// Emit a credit frame (cumulative bytes consumed) to the app over the relay.
// Compiled out on non-Air builds, where transmit_source can never be AIR.
static void tx_send_credit(uint32_t consumed, uint32_t ring_count)
{
#if defined(CONFIG_EMWAVER_AIR_TRANSPORT) && CONFIG_EMWAVER_AIR_TRANSPORT
    (void)air_transport_send_tx_credit(consumed, ring_count);
#else
    (void)consumed;
    (void)ring_count;
#endif
}

// AIR transmit monitor: start the bit-banger once the ring has initial runway,
// emit credits as it drains, and auto-stop when the stream ends (ring empty) or
// stalls. Mirrors the USB monitor below but watches the ring, not the USB buffer.
static void transmission_monitor_air(void)
{
    uint32_t fill_wait_ms = 0;
    uint32_t idle_ms = 0;
    uint32_t stall_ms = 0;
    uint32_t last_consumed = 0;
    uint32_t last_credit_consumed = 0;
    bool timer_started = false;

    while (transmission_active) {
        portENTER_CRITICAL(&s_tx_lock);
        uint32_t count = tx_ring_count;
        uint32_t consumed = tx_consumed;
        portEXIT_CRITICAL(&s_tx_lock);

        if (!timer_started) {
            // Let the ring accumulate runway before clocking out, so the first
            // bytes don't underrun (bounded by a timeout for short waveforms).
            if (count >= TRANSMISSION_START_FILL_BYTES || fill_wait_ms >= TRANSMISSION_TIMEOUT_MS) {
                timer_start(SAMPLER_TIMER_GROUP, TRANSMIT_TIMER);
                timer_started = true;
            } else {
                fill_wait_ms += MONITOR_CHECK_INTERVAL_MS;
                vTaskDelay(pdMS_TO_TICKS(MONITOR_CHECK_INTERVAL_MS));
                continue;
            }
        }

        if (count <= TX_CREDIT_LOW_WATER && consumed - last_credit_consumed >= TX_CREDIT_MIN_DELTA) {
            tx_send_credit(consumed, count);
            last_credit_consumed = consumed;
        }

        if (count == 0u) {
            idle_ms += MONITOR_CHECK_INTERVAL_MS;
            if (idle_ms >= TRANSMISSION_AIR_IDLE_EXIT_MS) {
                tx_send_credit(consumed, 0u); // final credit: app sees consumed == total, ring empty
                ESP_LOGI(TAG, "AIR transmission complete (consumed=%lu received=%lu dropped=%lu)",
                         (unsigned long)consumed, (unsigned long)tx_received, (unsigned long)tx_dropped);
                (void)transmit_stop_impl(NULL);
                break;
            }
        } else {
            idle_ms = 0;
        }

        if (consumed != last_consumed) {
            stall_ms = 0;
            last_consumed = consumed;
        } else if (count > 0u) {
            stall_ms += MONITOR_CHECK_INTERVAL_MS;
            if (stall_ms >= TRANSMISSION_TIMEOUT_MS) {
                ESP_LOGW(TAG, "AIR transmission stalled (%lu bytes queued)", (unsigned long)count);
                (void)transmit_stop_impl(NULL);
                break;
            }
        }

        vTaskDelay(pdMS_TO_TICKS(MONITOR_CHECK_INTERVAL_MS));
    }
}

static void transmission_monitor_task(void *pv_parameters)
{
    (void)pv_parameters;

    if (transmit_source == EMW_COMMAND_SOURCE_AIR) {
        transmission_monitor_air();
        transmission_monitor_task_handle = NULL;
        vTaskDelete(NULL);
        return;
    }

    uint16_t last_bytes_available = 0;
    uint32_t unchanged_time_ms = 0;
    uint32_t idle_zero_time_ms = 0;
    uint32_t fill_wait_time_ms = 0;
    bool timer_started = false;

    while (transmission_active) {
        uint16_t current_bytes_available = usb_get_rx_buffer_bytes_available();

        if (!timer_started) {
            if (current_bytes_available >= TRANSMISSION_START_FILL_BYTES ||
                fill_wait_time_ms >= TRANSMISSION_TIMEOUT_MS) {
                timer_start(SAMPLER_TIMER_GROUP, TRANSMIT_TIMER);
                timer_started = true;
                unchanged_time_ms = 0;
                idle_zero_time_ms = 0;
                last_bytes_available = current_bytes_available;
            } else {
                fill_wait_time_ms += MONITOR_CHECK_INTERVAL_MS;
            }
        } else {
            if (current_bytes_available == 0u) {
                idle_zero_time_ms += MONITOR_CHECK_INTERVAL_MS;
                if (idle_zero_time_ms >= TRANSMISSION_IDLE_EXIT_MS) {
                    ESP_LOGI(TAG, "Transmission complete (buffer drained)");
                    (void)transmit_stop_impl(NULL);
                    break;
                }
            } else {
                idle_zero_time_ms = 0;
            }

            if (current_bytes_available != last_bytes_available) {
                unchanged_time_ms = 0;
                last_bytes_available = current_bytes_available;
            } else {
                unchanged_time_ms += MONITOR_CHECK_INTERVAL_MS;
                if (unchanged_time_ms >= TRANSMISSION_TIMEOUT_MS) {
                    ESP_LOGI(TAG, "Transmission timeout");
                    (void)transmit_stop_impl(NULL);
                    break;
                }
            }
        }

        usb_poll_tx();
        vTaskDelay(pdMS_TO_TICKS(MONITOR_CHECK_INTERVAL_MS));
    }

    transmission_monitor_task_handle = NULL;
    vTaskDelete(NULL);
}

static void IRAM_ATTR sampling_isr(void *arg)
{
    (void)arg;
    timer_group_clr_intr_status_in_isr(SAMPLER_TIMER_GROUP, SAMPLER_TIMER);

    uint8_t level = (uint8_t)gpio_get_level((gpio_num_t)sampler_pin);
    if (level != 0u) {
        sampler_current_byte |= (uint8_t)(1u << sampler_bit_index);
    }

    sampler_bit_index++;
    if (sampler_bit_index < 8u) {
        timer_group_enable_alarm_in_isr(SAMPLER_TIMER_GROUP, SAMPLER_TIMER);
        return;
    }

    sampler_bit_index = 0;

    uint8_t *lane = sampler_overflow_active ? (uint8_t *)sampler_overflow_lane
                                            : (uint8_t *)sampler_ring[sampler_ring_head];
    lane[sampler_byte_index] = sampler_current_byte;
    sampler_current_byte = 0;
    sampler_byte_index++;
    if (sampler_byte_index < EMW_USB_CMD_LANE_SIZE) {
        timer_group_enable_alarm_in_isr(SAMPLER_TIMER_GROUP, SAMPLER_TIMER);
        return;
    }

    sampler_byte_index = 0;

    if (sampler_overflow_active) {
        if (sampler_ring_count < SAMPLER_RING_LANES) {
            sampler_overflow_active = 0;
        }
        timer_group_enable_alarm_in_isr(SAMPLER_TIMER_GROUP, SAMPLER_TIMER);
        return;
    }

    if (sampler_ring_count >= SAMPLER_RING_LANES) {
        sampler_overflow_active = 1;
        timer_group_enable_alarm_in_isr(SAMPLER_TIMER_GROUP, SAMPLER_TIMER);
        return;
    }

    sampler_ring_count = (uint8_t)(sampler_ring_count + 1u);
    sampler_ring_head = (uint8_t)((sampler_ring_head + 1u) & SAMPLER_RING_MASK);
    if (sampler_ring_count >= SAMPLER_RING_LANES) {
        sampler_overflow_active = 1;
    }

    timer_group_enable_alarm_in_isr(SAMPLER_TIMER_GROUP, SAMPLER_TIMER);
}

static void IRAM_ATTR transmission_isr(void *arg)
{
    (void)arg;
    timer_group_clr_intr_status_in_isr(SAMPLER_TIMER_GROUP, TRANSMIT_TIMER);

    // Pull the next byte from the active source at byte boundaries; mid-byte we
    // keep clocking out the byte already loaded in tx_current_byte.
    bool have_byte = false;
    if (transmit_source == EMW_COMMAND_SOURCE_AIR) {
        if (tx_bit_index != 0u) {
            have_byte = true;
        } else {
            portENTER_CRITICAL_ISR(&s_tx_lock);
            if (tx_ring_count > 0u) {
                tx_current_byte = tx_ring[tx_ring_tail];
                tx_ring_tail = (tx_ring_tail + 1u) & TX_RING_MASK;
                tx_ring_count--;
                tx_consumed++;
                have_byte = true;
            }
            portEXIT_CRITICAL_ISR(&s_tx_lock);
        }
    } else if (usb_get_rx_buffer_bytes_available() > 0u) {
        if (tx_bit_index == 0u) {
            have_byte = usb_read_rx_buffer((uint8_t *)&tx_current_byte, 1) == EMW_USB_RX_BUFFER_OK;
        } else {
            have_byte = true;
        }
    }

    if (have_byte) {
        bool bit = ((tx_current_byte >> tx_bit_index) & 1u) != 0u;
        if (transmit_use_pwm && transmit_pwm_configured) {
            transmit_pwm_set_enabled_isr(bit);
            if (!bit) {
                gpio_set_level((gpio_num_t)sampler_pin, 0);
            }
        } else {
            gpio_set_level((gpio_num_t)sampler_pin, bit ? 1 : 0);
        }

        tx_bit_index = (uint8_t)(tx_bit_index + 1u);
        if (tx_bit_index >= 8u) {
            tx_bit_index = 0u;
        }
    } else {
        if (transmit_use_pwm && transmit_pwm_configured) {
            transmit_pwm_set_enabled_isr(false);
        }
        gpio_set_level((gpio_num_t)sampler_pin, 0);
        tx_bit_index = 0u;
    }

    timer_group_enable_alarm_in_isr(SAMPLER_TIMER_GROUP, TRANSMIT_TIMER);
}

// Register a bit-bang timer ISR on BITBANG_ISR_CORE (APP_CPU) instead of the
// calling (WiFi) core, via esp_ipc_call_blocking. esp_intr_alloc binds the
// interrupt to whichever core runs it, so this keeps the 100 kHz ISR off the
// core that services WiFi/lwIP/WebSocket.
typedef struct {
    timer_idx_t timer;
    void (*isr)(void *);
    intr_handle_t *handle;
    esp_err_t err;
} bitbang_isr_reg_t;

static void register_bitbang_isr_ipc(void *arg)
{
    bitbang_isr_reg_t *c = (bitbang_isr_reg_t *)arg;
    c->err = timer_isr_register(SAMPLER_TIMER_GROUP, c->timer, c->isr, NULL,
                                ESP_INTR_FLAG_IRAM, c->handle);
}

static esp_err_t register_bitbang_isr(timer_idx_t timer, void (*isr)(void *), intr_handle_t *handle)
{
    bitbang_isr_reg_t ctx = { .timer = timer, .isr = isr, .handle = handle, .err = ESP_FAIL };
    esp_ipc_call_blocking(BITBANG_ISR_CORE, register_bitbang_isr_ipc, &ctx);
    return ctx.err;
}

static bool sampler_start_impl(int pin, uint8_t tick_us, const char **err_msg)
{
    if (err_msg) {
        *err_msg = NULL;
    }

    if (pin < 0) {
        if (err_msg) {
            *err_msg = "sample start: pin";
        }
        return false;
    }
    if (sampling_active) {
        if (err_msg) {
            *err_msg = "sample start: active";
        }
        return false;
    }

    gpio_config_t io_conf = {
        .pin_bit_mask = 1ULL << pin,
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_DISABLE,
        .pull_down_en = GPIO_PULLDOWN_DISABLE,
        .intr_type = GPIO_INTR_DISABLE,
    };
    gpio_config(&io_conf);

    sampler_pin = (uint16_t)pin;
    sampling_tick_us = normalize_tick_us(tick_us);
    reset_sampler_state();
    usb_set_buffer_type(EMW_BUFFER_DOUBLE);
    configure_timer(SAMPLER_TIMER_GROUP, SAMPLER_TIMER, sampling_tick_us, true);

    esp_err_t err = register_bitbang_isr(SAMPLER_TIMER, sampling_isr, &sampling_timer_isr_handle);
    if (err != ESP_OK) {
        if (err_msg) {
            *err_msg = "sample start: isr";
        }
        return false;
    }

    sampling_active = true;
    timer_start(SAMPLER_TIMER_GROUP, SAMPLER_TIMER);

    if (sampler_task_handle == NULL) {
        if (xTaskCreate(sampler_task, "sampler", 4096, NULL, 5, &sampler_task_handle) != pdPASS) {
            sampling_active = false;
            timer_pause(SAMPLER_TIMER_GROUP, SAMPLER_TIMER);
            timer_disable_intr(SAMPLER_TIMER_GROUP, SAMPLER_TIMER);
            esp_intr_free(sampling_timer_isr_handle);
            sampling_timer_isr_handle = NULL;
            usb_set_buffer_type(EMW_BUFFER_PACKET);
            if (err_msg) {
                *err_msg = "sample start: task";
            }
            return false;
        }
    }

    ESP_LOGI(TAG, "Sampling started on pin %d (tick=%luus)", pin, (unsigned long)sampling_tick_us);
    return true;
}

static bool sampler_stop_impl(const char **err_msg)
{
    if (err_msg) {
        *err_msg = NULL;
    }

    if (!sampling_active) {
        return true;
    }

    timer_pause(SAMPLER_TIMER_GROUP, SAMPLER_TIMER);
    timer_disable_intr(SAMPLER_TIMER_GROUP, SAMPLER_TIMER);
    if (sampling_timer_isr_handle) {
        esp_intr_free(sampling_timer_isr_handle);
        sampling_timer_isr_handle = NULL;
    }

    sampling_active = false;
    usb_set_buffer_type(EMW_BUFFER_PACKET);
    reset_sampler_state();

    if (sampler_task_handle) {
        xTaskNotify(sampler_task_handle, 1u, eSetValueWithOverwrite);
    }

    ESP_LOGI(TAG, "Sampling stopped");
    return true;
}

static bool transmit_start_impl(int pin, bool pwm, int freq_hz, int duty_percent, uint8_t tick_us, uint8_t source, const char **err_msg)
{
    if (err_msg) {
        *err_msg = NULL;
    }

    if (pin < 0) {
        if (err_msg) {
            *err_msg = "transmit start: pin";
        }
        return false;
    }
    if (transmission_active) {
        if (err_msg) {
            *err_msg = "transmit start: active";
        }
        return false;
    }

    uint32_t effective_freq_hz = (freq_hz > 0) ? (uint32_t)freq_hz : TRANSMIT_PWM_DEFAULT_FREQ_HZ;
    uint8_t effective_duty_percent = (duty_percent > 0) ? (uint8_t)duty_percent : TRANSMIT_PWM_DEFAULT_DUTY_PERCENT;

    if (effective_freq_hz < TRANSMIT_PWM_MIN_FREQ_HZ || effective_freq_hz > TRANSMIT_PWM_MAX_FREQ_HZ) {
        if (err_msg) {
            *err_msg = "transmit start: freq";
        }
        return false;
    }
    if (effective_duty_percent < 1u || effective_duty_percent > 100u) {
        if (err_msg) {
            *err_msg = "transmit start: duty";
        }
        return false;
    }

    gpio_config_t io_conf = {
        .pin_bit_mask = 1ULL << pin,
        .mode = GPIO_MODE_OUTPUT,
        .pull_up_en = GPIO_PULLUP_DISABLE,
        .pull_down_en = GPIO_PULLDOWN_ENABLE,
        .intr_type = GPIO_INTR_DISABLE,
    };
    gpio_config(&io_conf);

    sampler_pin = (uint16_t)pin;
    transmit_source = source;
    transmit_use_pwm = pwm;
    transmit_tick_us = normalize_tick_us(tick_us);
    transmit_pwm_freq_hz = effective_freq_hz;
    transmit_pwm_duty_percent = effective_duty_percent;
    reset_transmission_state();

    transmit_pwm_configured = false;
    if (transmit_use_pwm) {
        if (!transmit_pwm_configure((gpio_num_t)pin, transmit_pwm_freq_hz, transmit_pwm_duty_percent, err_msg)) {
            return false;
        }
    }

    if (source == EMW_COMMAND_SOURCE_AIR) {
        // Air feeds the bit-banger from our own ring (filled by 0x04 tx-data
        // frames); the legacy USB RX buffer is not involved.
        reset_tx_ring();
    } else {
        usb_init_rx_buffer();
        usb_set_buffer_type(EMW_BUFFER_CIRCULAR);
    }
    configure_timer(SAMPLER_TIMER_GROUP, TRANSMIT_TIMER, transmit_tick_us, true);

    esp_err_t err = register_bitbang_isr(TRANSMIT_TIMER, transmission_isr, &transmission_timer_isr_handle);
    if (err != ESP_OK) {
        usb_set_buffer_type(EMW_BUFFER_PACKET);
        if (transmit_pwm_configured) {
            transmit_pwm_stop();
        }
        if (err_msg) {
            *err_msg = "transmit start: isr";
        }
        return false;
    }

    transmission_active = true;
    if (transmission_monitor_task_handle == NULL) {
        if (xTaskCreate(transmission_monitor_task, "tx_monitor", 4096, NULL, 5,
                        &transmission_monitor_task_handle) != pdPASS) {
            transmission_active = false;
            timer_pause(SAMPLER_TIMER_GROUP, TRANSMIT_TIMER);
            timer_disable_intr(SAMPLER_TIMER_GROUP, TRANSMIT_TIMER);
            esp_intr_free(transmission_timer_isr_handle);
            transmission_timer_isr_handle = NULL;
            if (source != EMW_COMMAND_SOURCE_AIR) {
                usb_set_buffer_type(EMW_BUFFER_PACKET);
                usb_free_rx_buffer();
            }
            if (transmit_pwm_configured) {
                transmit_pwm_stop();
            }
            if (err_msg) {
                *err_msg = "transmit start: task";
            }
            return false;
        }
    }

    ESP_LOGI(TAG, "Transmission initialized on pin %d (pwm=%d freq=%lu duty=%u%% tick=%luus)",
             pin,
             transmit_use_pwm ? 1 : 0,
             (unsigned long)transmit_pwm_freq_hz,
             (unsigned int)transmit_pwm_duty_percent,
             (unsigned long)transmit_tick_us);
    return true;
}

static bool transmit_stop_impl(const char **err_msg)
{
    if (err_msg) {
        *err_msg = NULL;
    }

    if (!transmission_active) {
        return true;
    }

    timer_pause(SAMPLER_TIMER_GROUP, TRANSMIT_TIMER);
    timer_disable_intr(SAMPLER_TIMER_GROUP, TRANSMIT_TIMER);
    if (transmission_timer_isr_handle) {
        esp_intr_free(transmission_timer_isr_handle);
        transmission_timer_isr_handle = NULL;
    }

    transmission_active = false;
    if (transmit_pwm_configured) {
        transmit_pwm_stop();
    }
    gpio_set_level((gpio_num_t)sampler_pin, 0);
    if (transmit_source != EMW_COMMAND_SOURCE_AIR) {
        usb_set_buffer_type(EMW_BUFFER_PACKET);
        usb_flush_rx_buffer();
        usb_free_rx_buffer();
    }
    reset_transmission_state();

    ESP_LOGI(TAG, "Transmission stopped");
    return true;
}

bool sampler_start_sampling(int pin, uint8_t tick_us)
{
    return sampler_start_impl(pin, tick_us, NULL);
}

bool sampler_stop_sampling(void)
{
    return sampler_stop_impl(NULL);
}

bool sampler_start_transmission(int pin, uint8_t duty_percent, int freq_hz, uint8_t tick_us)
{
    // Legacy binary-opcode entry point: drives the bit-banger from the USB RX
    // buffer (source != AIR), unchanged.
    return transmit_start_impl(pin, true, freq_hz, duty_percent, tick_us, EMW_COMMAND_SOURCE_UNKNOWN, NULL);
}

bool sampler_stop_transmission(void)
{
    return transmit_stop_impl(NULL);
}

static bool transmit_pwm_configure(gpio_num_t gpio, uint32_t freq_hz, uint8_t duty_percent, const char **err_msg)
{
    if (err_msg) {
        *err_msg = NULL;
    }

    ledc_timer_config_t timer_conf = {
        .speed_mode = transmit_ledc_speed_mode,
        .timer_num = transmit_ledc_timer,
        .duty_resolution = LEDC_TIMER_10_BIT,
        .freq_hz = freq_hz,
        .clk_cfg = LEDC_AUTO_CLK,
    };
    esp_err_t err = ledc_timer_config(&timer_conf);
    if (err != ESP_OK) {
        if (err_msg) {
            *err_msg = "transmit pwm: timer";
        }
        return false;
    }

    uint32_t max_duty = (1u << LEDC_TIMER_10_BIT) - 1u;
    uint32_t duty = (max_duty * (uint32_t)duty_percent) / 100u;

    ledc_channel_config_t ch_conf = {
        .gpio_num = (int)gpio,
        .speed_mode = transmit_ledc_speed_mode,
        .channel = transmit_ledc_channel,
        .intr_type = LEDC_INTR_DISABLE,
        .timer_sel = transmit_ledc_timer,
        .duty = duty,
        .hpoint = 0,
    };
    err = ledc_channel_config(&ch_conf);
    if (err != ESP_OK) {
        if (err_msg) {
            *err_msg = "transmit pwm: channel";
        }
        return false;
    }

    ledc_ll_set_idle_level(LEDC_LL_GET_HW(), transmit_ledc_speed_mode, transmit_ledc_channel, 0);
    ledc_stop(transmit_ledc_speed_mode, transmit_ledc_channel, 0);
    transmit_pwm_enabled_state = false;
    transmit_pwm_configured = true;
    return true;
}

// Gate the 38 kHz carrier per bit. On the ESP32-S3 (low-speed mode only) every
// conf0/conf1 change — sig_out_en and duty_start — is staged in shadow registers
// and only reaches the output when conf0.low_speed_update latches it. The latch
// MUST come after the writes: latching first (as the old code did) applied the
// stale sig_out_en=0 and then wrote a 1 that never took effect, so the carrier
// never turned on. ledc_stop() in configure also clears duty_start, so enabling
// has to restore it. All LL calls are static-inline register writes, keeping
// this IRAM-safe for the bit-bang ISR.
static void IRAM_ATTR transmit_pwm_set_enabled_isr(bool enabled)
{
    if (!transmit_pwm_configured || enabled == transmit_pwm_enabled_state) {
        return;
    }

    ledc_dev_t *hw = LEDC_LL_GET_HW();
    ledc_ll_set_sig_out_en(hw, transmit_ledc_speed_mode, transmit_ledc_channel, enabled);
    if (enabled) {
        ledc_ll_set_duty_start(hw, transmit_ledc_speed_mode, transmit_ledc_channel, true);
    }
    ledc_ll_ls_channel_update(hw, transmit_ledc_speed_mode, transmit_ledc_channel);
    transmit_pwm_enabled_state = enabled;
    tx_out_enabled = enabled ? 1u : 0u;
}

static void transmit_pwm_stop(void)
{
    ledc_stop(transmit_ledc_speed_mode, transmit_ledc_channel, 0);
    // Release the GPIO that ledc_channel_config reserved. Without this the
    // reservation leaks, and the next transmit on this (or any reused) pin logs
    // "GPIO N is not usable, maybe conflict with others" and can't cleanly
    // re-attach the carrier.
    esp_gpio_revoke(1ULL << (uint64_t)sampler_pin);
    transmit_pwm_enabled_state = false;
    transmit_pwm_configured = false;
    tx_out_enabled = 0u;
}
