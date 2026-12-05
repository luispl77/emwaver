/* USER CODE BEGIN Header */
/**
  ******************************************************************************
  * @file           : main.c
  * @brief          : Main program body
  ******************************************************************************
  * @attention
  *
  * Copyright (c) 2024 STMicroelectronics.
  * All rights reserved.
  *
  * This software is licensed under terms that can be found in the LICENSE file
  * in the root directory of this software component.
  * If no LICENSE file comes with this software, it is provided AS-IS.
  *
  ******************************************************************************
  *
  * EMWaver modifications
  * Copyright (c) 2026 Luís Marnoto
  * SPDX-License-Identifier: Apache-2.0
*/
/* USER CODE END Header */
/* Includes ------------------------------------------------------------------*/
#include "main.h"
#include "usb_device.h"

/* Private includes ----------------------------------------------------------*/
/* USER CODE BEGIN Includes */
#include <stdlib.h>
#include <string.h>
#include <stdbool.h>
#include <stdint.h>
#include "emwaver_usb_io.h"
#include "emw_proto.h"
#include "emw_cc1101.h"
#include "emw_mfrc522.h"
#include "emw_nrf24.h"
/* USER CODE END Includes */

/* Private typedef -----------------------------------------------------------*/
/* USER CODE BEGIN PTD */

/* USER CODE END PTD */

/* Private define ------------------------------------------------------------*/
/* USER CODE BEGIN PD */
#define USB_TIMEOUT 100
#define EMWAVER_FIRMWARE_VERSION_MAJOR 1u
#define EMWAVER_FIRMWARE_VERSION_MINOR 0u
#define EMWAVER_FIRMWARE_VERSION_PATCH 5u

// Internal dev toggle: force ROM DFU on boot by erasing the initial flash pages.
// Keep disabled in normal firmware builds.
#define EMW_FORCE_DFU_ON_BOOT 0u
/* USER CODE END PD */

/* Private macro -------------------------------------------------------------*/
/* USER CODE BEGIN PM */

/* USER CODE END PM */

/* Private variables ---------------------------------------------------------*/
SPI_HandleTypeDef hspi1;

TIM_HandleTypeDef htim1;
TIM_HandleTypeDef htim2;
TIM_HandleTypeDef htim3;

/* USER CODE BEGIN PV */
static GPIO_TypeDef *samplerPort = GPIOA;
static uint16_t samplerPin = GPIO_PIN_0;
volatile uint32_t selectedChannel = TIM_CHANNEL_3; // Default to channel 3 for backward compatibility
volatile uint16_t selectedChannelMask = TIM_CCER_CC3E;
static volatile uint8_t emw_tick_us = 5u;

uint8_t midi_packet[18];
volatile uint8_t midi_packet_ready = 0;

// Sampler capture ring (18-byte lanes). Ping-pong isn't robust at 5us: any brief USB stall
// causes overwrite. Keep it bounded but allow a small backlog.
#define SAMPLER_RING_LANES 16u
#define SAMPLER_RING_MASK (SAMPLER_RING_LANES - 1u)
static uint8_t sampler_ring[SAMPLER_RING_LANES][18];
static uint8_t sampler_overflow_lane[18];
static volatile uint8_t sampler_ring_head = 0; // lane currently being filled
static volatile uint8_t sampler_ring_tail = 0; // next lane to transmit
static volatile uint8_t sampler_ring_count = 0;
static volatile uint8_t sampler_overflow_active = 0;
static volatile uint32_t sampler_dropped_lanes = 0;

// State for 1-bit sampler packing (TIM3 ISR).
static volatile uint8_t sampler_bit_index = 0;
static volatile uint8_t sampler_byte_index = 0;
static volatile uint8_t sampler_current_byte = 0;

// State for retransmit playback (TIM3 ISR).
static volatile uint8_t tx_bit_index = 0;
static volatile uint8_t tx_current_byte = 0;
static volatile uint8_t tx_out_enabled = 0;
// What the replay ISR gates: TIM2->CCER for PA0-PA3 (as always), another timer's CCER for a carrier on a header
// pin, or the pin's ODR for flat replay. selectedChannelMask is the bit in it.
static __IO uint32_t *tx_gate_reg = &TIM2->CCER;

volatile EMW_Buffer_Type emw_buf_type = EMW_BUFFER_PACKET;
/* USER CODE END PV */

/* Private function prototypes -----------------------------------------------*/
void SystemClock_Config(void);
static void MX_GPIO_Init(void);
static void MX_TIM2_Init(void);
static void MX_TIM1_Init(void);
static void MX_TIM3_Init(void);
static void MX_SPI1_Init(void);
/* USER CODE BEGIN PFP */
/* USER CODE END PFP */

/* Private user code ---------------------------------------------------------*/
/* USER CODE BEGIN 0 */

typedef void (*emw_pfn_void)(void);

__attribute__((noreturn, noinline, section(".RamFunc"))) static void emw_enter_rom_dfu_by_erasing_flash(void)
{
    __disable_irq();

    // Stop SysTick (startup/HAL may have configured it).
    SysTick->CTRL = 0u;
    SysTick->LOAD = 0u;
    SysTick->VAL = 0u;

    // Disable and clear pending IRQs.
    NVIC->ICER[0] = 0xFFFFFFFFu;
    NVIC->ICPR[0] = 0xFFFFFFFFu;

    // --- Erase initial flash pages so the ROM empty-check passes (AN2606, STM32F04xxx) ---
    // WARNING: this destroys the running application (including the vector table).
    // This routine runs entirely from SRAM.
    const uint32_t page0_addr = 0x08000000u;
    const uint32_t page_size = 0x400u; // 1 KB on STM32F042
    const uint32_t pages_to_erase = 4u;

    // Unlock flash if needed.
    if ((FLASH->CR & FLASH_CR_LOCK) != 0u) {
        FLASH->KEYR = 0x45670123u;
        FLASH->KEYR = 0xCDEF89ABu;
    }

    // Clear error flags and EOP (write 1 to clear).
    FLASH->SR |= (FLASH_SR_EOP | FLASH_SR_WRPERR | FLASH_SR_PGERR);

    // Wait for idle.
    while ((FLASH->SR & FLASH_SR_BSY) != 0u) {
    }

    for (uint32_t i = 0; i < pages_to_erase; i++) {
        const uint32_t addr = page0_addr + (i * page_size);

        // Wait for idle.
        while ((FLASH->SR & FLASH_SR_BSY) != 0u) {
        }

        // Page erase at addr.
        FLASH->CR |= FLASH_CR_PER;
        FLASH->AR = addr;
        FLASH->CR |= FLASH_CR_STRT;
        while ((FLASH->SR & FLASH_SR_BSY) != 0u) {
        }
        FLASH->SR |= FLASH_SR_EOP;
        FLASH->CR &= ~FLASH_CR_PER;
    }

    // Lock flash again.
    FLASH->CR |= FLASH_CR_LOCK;

    // --- Reset ---
    // With the initial flash erased, the ROM bootloader's empty-check will fall
    // through to system memory bootloader (DFU) on the next reset.
    NVIC_SystemReset();
    while (1) { }
}

#define USER_DATA_FLASH_ADDR 0x08007C00
#define DEVICE_NAME_MAX_LEN 32

void get_device_name(char* buf, size_t max_len) {
    uint8_t* flash_ptr = (uint8_t*)USER_DATA_FLASH_ADDR;
    if (flash_ptr[0] == 0xFF) {
        buf[0] = '\0';
        return;
    }
    size_t i;
    for (i = 0; i < max_len - 1; i++) {
        if (flash_ptr[i] == 0xFF || flash_ptr[i] == '\0') break;
        buf[i] = (char)flash_ptr[i];
    }
    buf[i] = '\0';
}

#define ISM_BURST_MAX 64u
// Mini-frame lanes (cmd + stream) decoded from a single USB MIDI OUT callback.
#define EMW_LANE_SIZE 18u
#define EMW_SUPERFRAME_SIZE 36u

typedef enum {
    ISM_MODE_IDLE = 0,
    ISM_MODE_RAW_SAMPLING = 1,
} ism_mode_t;

static volatile ism_mode_t ism_mode = ISM_MODE_IDLE;
volatile uint8_t pending_cmd_lane[EMW_LANE_SIZE];
volatile uint8_t pending_cmd_ready = 0;
#define HL_RING_BYTES 512u  // usbd_midi_if.c HL_RX_BUFFER_SIZE


static void midi_packet_consume(void)
{
    midi_packet_ready = 0;
    for (uint32_t i = 0; i < EMW_LANE_SIZE; i++) {
        midi_packet[i] = 0;
    }
}

static void command_send_status(uint8_t status, const uint8_t *payload, size_t payload_len)
{
    // Binary response format:
    //   lane0[0] = status
    //   lane0[1..] = payload
    if (payload_len > EMW_RESP_MAX_PAYLOAD) {
        payload_len = EMW_RESP_MAX_PAYLOAD;
    }

    // Sampling / retransmit mode: only one response lane can be piggybacked.
    // During sampling/retransmit, a command response is piggybacked onto the next outgoing frame.
    if (ism_mode == ISM_MODE_RAW_SAMPLING || EMW_USB_GetBufferType_FS() == EMW_BUFFER_CIRCULAR) {
        uint8_t lane[EMW_LANE_SIZE] = {0};
        lane[0] = status;
        if (payload && payload_len > 0) {
            memcpy(&lane[1], payload, payload_len);
        }
        memcpy((void *)pending_cmd_lane, lane, EMW_LANE_SIZE);
        pending_cmd_ready = 1;
        return;
    }

    uint8_t frame[EMW_SUPERFRAME_SIZE] = {0};
    uint8_t *cmd_lane = &frame[0];
    cmd_lane[0] = status;
    if (payload && payload_len > 0) {
        memcpy(&cmd_lane[1], payload, payload_len);
    }
    (void)EMW_USB_SendResponsePkt_FS(frame, (uint16_t)sizeof(frame), USB_TIMEOUT);
}

static void command_send_ok(const uint8_t *data, size_t len)
{
    command_send_status(EMW_RESP_STATUS_OK, data, len);
}

static void command_send_err(const char *msg)
{
    (void)msg;
    command_send_status(EMW_RESP_STATUS_ERR, NULL, 0);
}

// A CC1101 register snapshot is 69 bytes — far past the 17-byte command
// response payload — so it goes out over the stream lane, the same path the
// sampler uses. The command lane answers first with {total, chunkCount}, then
// the chunks follow, each tagged and indexed:
//   stream[0] = EMW_STREAM_TAG_CC1101_SNAPSHOT
//   stream[1] = chunk index
//   stream[2..17] = up to 16 payload bytes
// The nRF24 SCAN (126 counts, fw 1.0.5) goes out the same way under its own tag.
#define STREAM_CHUNK 16u

static void send_stream_chunks(uint8_t tag, const uint8_t *data, uint8_t total)
{
    const uint8_t chunks = (uint8_t)((total + STREAM_CHUNK - 1u) / STREAM_CHUNK);

    uint8_t header[2] = {total, chunks};
    command_send_ok(header, sizeof(header));

    for (uint8_t i = 0; i < chunks; i++) {
        uint8_t offset = (uint8_t)(i * STREAM_CHUNK);
        uint8_t remaining = (uint8_t)(total - offset);
        uint8_t len = (remaining < STREAM_CHUNK) ? remaining : (uint8_t)STREAM_CHUNK;

        uint8_t frame[EMW_SUPERFRAME_SIZE] = {0};
        uint8_t *stream = &frame[EMW_LANE_SIZE];
        stream[0] = tag;
        stream[1] = i;
        memcpy(&stream[2], &data[offset], len);
        (void)EMW_USB_SendResponsePkt_FS(frame, (uint16_t)sizeof(frame), USB_TIMEOUT);
    }
}

static void cc1101_send_snapshot(void)
{
    uint8_t snapshot[CC1101_SNAPSHOT_SIZE];
    cc1101_read_all(snapshot);
    send_stream_chunks(EMW_STREAM_TAG_CC1101_SNAPSHOT, snapshot, (uint8_t)CC1101_SNAPSHOT_SIZE);
}

static void ISR_Sampler_raw(void)
{
    // Fast path: direct GPIO read + bounded ring buffering.
    uint8_t pin_state = ((samplerPort->IDR & samplerPin) != 0u) ? 1u : 0u;

    if (pin_state) {
        sampler_current_byte |= (uint8_t)(1u << sampler_bit_index);
    }

    sampler_bit_index++;
    if (sampler_bit_index < 8u) {
        return;
    }

    // Completed one byte.
    sampler_bit_index = 0;

    uint8_t *lane = sampler_overflow_active ? sampler_overflow_lane : sampler_ring[sampler_ring_head];
    lane[sampler_byte_index] = sampler_current_byte;
    sampler_current_byte = 0;
    sampler_byte_index++;
    if (sampler_byte_index < EMW_LANE_SIZE) {
        return;
    }

    // Completed one lane (18 bytes).
    sampler_byte_index = 0;

    if (sampler_overflow_active) {
        // We were discarding due to a full ring. If space exists now, resume into the ring.
        if (sampler_ring_count < SAMPLER_RING_LANES) {
            sampler_overflow_active = 0;
        }
        return;
    }

    uint8_t cnt = sampler_ring_count;
    if (cnt >= SAMPLER_RING_LANES) {
        sampler_dropped_lanes++;
        sampler_overflow_active = 1;
        return;
    }

    // Commit filled lane and advance head.
    sampler_ring_count = (uint8_t)(cnt + 1u);
    sampler_ring_head = (uint8_t)((uint8_t)(sampler_ring_head + 1u) & (uint8_t)SAMPLER_RING_MASK);
    if (sampler_ring_count >= SAMPLER_RING_LANES) {
        // Ring is now full; avoid overwriting unsent lanes.
        sampler_overflow_active = 1;
    }
}

static void startPWM_TIM2(uint32_t channel)
{
    TIM2->CR1 |= TIM_CR1_CEN;
    switch (channel) {
        case TIM_CHANNEL_1:
            TIM2->CCER |= TIM_CCER_CC1E;
            break;
        case TIM_CHANNEL_2:
            TIM2->CCER |= TIM_CCER_CC2E;
            break;
        case TIM_CHANNEL_3:
            TIM2->CCER |= TIM_CCER_CC3E;
            break;
        case TIM_CHANNEL_4:
            TIM2->CCER |= TIM_CCER_CC4E;
            break;
        default:
            break;
    }
}

static void stopPWM_TIM2(uint32_t channel)
{
    switch (channel) {
        case TIM_CHANNEL_1:
            TIM2->CCER &= (uint16_t)~TIM_CCER_CC1E;
            break;
        case TIM_CHANNEL_2:
            TIM2->CCER &= (uint16_t)~TIM_CCER_CC2E;
            break;
        case TIM_CHANNEL_3:
            TIM2->CCER &= (uint16_t)~TIM_CCER_CC3E;
            break;
        case TIM_CHANNEL_4:
            TIM2->CCER &= (uint16_t)~TIM_CCER_CC4E;
            break;
        default:
            break;
    }
}

static void ISR_Sampler_writing(void)
{
    // Fast playback: cache 1 byte and toggle only on state changes.
    if (EMW_USB_GetRxBufferBytesAvailable_FS() > 0u) {
        if (tx_bit_index == 0u) {
            (void)EMW_USB_ReadRxBuffer_FS((uint8_t *)&tx_current_byte, 1);
        }

        uint8_t bit = (uint8_t)((tx_current_byte >> tx_bit_index) & 1u);
        if (bit != 0u) {
            if (!tx_out_enabled) {
                *tx_gate_reg |= selectedChannelMask;
                tx_out_enabled = 1u;
            }
        } else {
            if (tx_out_enabled) {
                *tx_gate_reg &= (uint16_t)~selectedChannelMask;
                tx_out_enabled = 0u;
            }
        }

        tx_bit_index = (uint8_t)(tx_bit_index + 1u);
        if (tx_bit_index >= 8u) {
            tx_bit_index = 0u;
        }
    } else {
        if (tx_out_enabled) {
            *tx_gate_reg &= (uint16_t)~selectedChannelMask;
            tx_out_enabled = 0u;
        }
        tx_bit_index = 0u;
    }
}

// TIM3 hot path (called directly from the TIM3 IRQ handler).
void EMW_TIM3_Tick_ISR(void)
{
    // Keep this extremely small: 5us tick at 48MHz => ~240 cycles budget.
    EMW_Buffer_Type t = emw_buf_type;
    if (t == EMW_BUFFER_CIRCULAR) {
        ISR_Sampler_writing();
        return;
    }
    if (t == EMW_BUFFER_DOUBLE && ism_mode == ISM_MODE_RAW_SAMPLING) {
        ISR_Sampler_raw();
        return;
    }
}

static void enable_gpio_clock(GPIO_TypeDef *port)
{
    if (port == GPIOA) {
        __HAL_RCC_GPIOA_CLK_ENABLE();
    } else if (port == GPIOB) {
        __HAL_RCC_GPIOB_CLK_ENABLE();
    }
}

static void configurePin(GPIO_TypeDef *port, uint16_t pin, uint32_t mode, uint32_t pull, uint8_t alternate)
{
    GPIO_InitTypeDef GPIO_InitStruct = {0};

    enable_gpio_clock(port);
    GPIO_InitStruct.Pin = pin;
    GPIO_InitStruct.Mode = mode;
    GPIO_InitStruct.Pull = pull;
    GPIO_InitStruct.Speed = GPIO_SPEED_FREQ_HIGH;
    if (mode == GPIO_MODE_AF_PP) {
        GPIO_InitStruct.Alternate = alternate;
    }
    HAL_GPIO_Init(port, &GPIO_InitStruct);
}

// Take a pin back from a timer's alternate function and drive it as a plain
// output. Used when PWM stops or is pinned to a 0%/100% duty cycle.
static void gpio_force_push_pull_output(GPIO_TypeDef *port, uint16_t pin_mask)
{
    if (!port) {
        return;
    }
    enable_gpio_clock(port);
    HAL_GPIO_DeInit(port, pin_mask);
    configurePin(port, pin_mask, GPIO_MODE_OUTPUT_PP, GPIO_NOPULL, 0);
}

// GDO0 is PA2, and it is a two-driver net: the CC1101 drives it in async RX
// (serial data out), the MCU drives it in async TX (serial data in, carrier
// gated by the level). Whichever end is not driving has to be off the net, so
// the direction is switched here with the mode that decides it rather than left
// to whatever the pin happened to be last. The `.emw` reference script did the
// same thing from the host side; on this board it belongs on the device.
#define GDO0_PORT GPIOA
#define GDO0_PIN  GPIO_PIN_2

// The merged board moves IR_TX to PA0, where the MOSFET gate's 5.1k pull-down
// sits; on the ISM Waver PA0 is unconnected. Against the ~40k internal pull-up
// the strap reads low, which is how a radio board is told apart from it.
static bool ir_tx_on_pa0;

static bool pa0_pulled_low(void)
{
    GPIO_InitTypeDef gpio = {0};
    gpio.Pin = GPIO_PIN_0;
    gpio.Mode = GPIO_MODE_INPUT;
    gpio.Pull = GPIO_PULLUP;
    HAL_GPIO_Init(GPIOA, &gpio);
    HAL_Delay(1);
    bool low = HAL_GPIO_ReadPin(GPIOA, GPIO_PIN_0) == GPIO_PIN_RESET;
    gpio.Pull = GPIO_NOPULL;
    HAL_GPIO_Init(GPIOA, &gpio);
    return low;
}

static void gdo0_mcu_drives(bool drive)
{
    if (drive) {
        gpio_force_push_pull_output(GDO0_PORT, GDO0_PIN);
        HAL_GPIO_WritePin(GDO0_PORT, GDO0_PIN, GPIO_PIN_RESET); // carrier off
    } else {
        configurePin(GDO0_PORT, GDO0_PIN, GPIO_MODE_INPUT, GPIO_NOPULL, 0);
    }
}

// True when PA2 is currently a general-purpose output (MODER bits == 0b01).
static bool gdo0_is_mcu_output(void)
{
    return ((GDO0_PORT->MODER >> (2u * 2u)) & 0x3u) == 0x1u;
}

static void setDutyCycle_TIM2(uint32_t channel, uint8_t percentage)
{
    if (percentage < 1) percentage = 1;
    if (percentage > 100) percentage = 100;

    uint32_t period = TIM2->ARR;
    uint32_t new_ccr = (period * (uint32_t)percentage) / 100u;

    switch (channel) {
        case TIM_CHANNEL_1:
            TIM2->CCR1 = new_ccr;
            break;
        case TIM_CHANNEL_2:
            TIM2->CCR2 = new_ccr;
            break;
        case TIM_CHANNEL_3:
            TIM2->CCR3 = new_ccr;
            break;
        case TIM_CHANNEL_4:
            TIM2->CCR4 = new_ccr;
            break;
        default:
            break;
    }
}

// -----------------------------------------------------------------------------
// PWM (analogWrite) support
// -----------------------------------------------------------------------------

typedef enum {
    PWM_TIMER_NONE = 0,
    PWM_TIMER_TIM2 = 2,
    PWM_TIMER_TIM14 = 14,
    PWM_TIMER_TIM16 = 16,
    PWM_TIMER_TIM17 = 17,
} pwm_timer_id_t;

typedef struct {
    pwm_timer_id_t timer_id;
    uint32_t channel;      // TIM_CHANNEL_x (TIM2 only uses 1..4; others use CH1)
    uint8_t is_complement; // 1 => CH1N
    uint8_t af;            // GPIO_AFx_* value
} pwm_route_t;

static bool pwm_route_from_pin(GPIO_TypeDef *port, uint8_t pin_index, pwm_route_t *out)
{
    if (!out) {
        return false;
    }

    // NOTE: We intentionally exclude TIM3-based PWM routes to avoid conflicts
    // with the sampler/retransmit tick ISR.

    // Defaults.
    out->timer_id = PWM_TIMER_NONE;
    out->channel = 0;
    out->is_complement = 0;
    out->af = 0;

    if (port == GPIOA) {
        switch (pin_index) {
            case 0: out->timer_id = PWM_TIMER_TIM2; out->channel = TIM_CHANNEL_1; out->af = GPIO_AF2_TIM2; return true; // A0
            case 1: out->timer_id = PWM_TIMER_TIM2; out->channel = TIM_CHANNEL_2; out->af = GPIO_AF2_TIM2; return true; // A1
            case 2: out->timer_id = PWM_TIMER_TIM2; out->channel = TIM_CHANNEL_3; out->af = GPIO_AF2_TIM2; return true; // A2
            // A3 is TIM3_CH4 (excluded)
            case 4: out->timer_id = PWM_TIMER_TIM14; out->channel = TIM_CHANNEL_1; out->af = GPIO_AF4_TIM14; return true; // A4
            case 5: out->timer_id = PWM_TIMER_TIM2; out->channel = TIM_CHANNEL_1; out->af = GPIO_AF2_TIM2; return true; // A5 (shares with A0)
            case 6: out->timer_id = PWM_TIMER_TIM16; out->channel = TIM_CHANNEL_1; out->af = GPIO_AF5_TIM16; return true; // A6
            case 7: out->timer_id = PWM_TIMER_TIM17; out->channel = TIM_CHANNEL_1; out->af = GPIO_AF5_TIM17; return true; // A7
            default: break;
        }
    } else if (port == GPIOB) {
        switch (pin_index) {
            case 6: out->timer_id = PWM_TIMER_TIM16; out->channel = TIM_CHANNEL_1; out->is_complement = 1; out->af = GPIO_AF2_TIM16; return true; // B6 CH1N
            case 7: out->timer_id = PWM_TIMER_TIM17; out->channel = TIM_CHANNEL_1; out->is_complement = 1; out->af = GPIO_AF2_TIM17; return true; // B7 CH1N
            case 8: out->timer_id = PWM_TIMER_TIM16; out->channel = TIM_CHANNEL_1; out->af = GPIO_AF2_TIM16; return true; // B8
            default: break;
        }
    }

    return false;
}

static uint16_t tim2_ccer_mask_from_channel(uint32_t channel)
{
    switch (channel) {
        case TIM_CHANNEL_1: return TIM_CCER_CC1E;
        case TIM_CHANNEL_2: return TIM_CCER_CC2E;
        case TIM_CHANNEL_3: return TIM_CCER_CC3E;
        case TIM_CHANNEL_4: return TIM_CCER_CC4E;
        default: return 0;
    }
}

static void tim2_stop_pwm_channel(uint32_t channel)
{
    uint16_t mask = tim2_ccer_mask_from_channel(channel);
    if (mask) {
        TIM2->CCER &= (uint16_t)~mask;
    }
    stopPWM_TIM2(channel);
    (void)HAL_TIM_PWM_Stop(&htim2, channel);
}

static void tim2_set_ccr_from_u12(uint32_t channel, uint16_t value_u12)
{
    uint32_t arr = TIM2->ARR;
    uint32_t period = arr + 1u;

    uint32_t ccr = (period * (uint32_t)value_u12 + 2047u) / 4095u;
    if (ccr > arr) {
        ccr = arr;
    }

    switch (channel) {
        case TIM_CHANNEL_1: TIM2->CCR1 = ccr; break;
        case TIM_CHANNEL_2: TIM2->CCR2 = ccr; break;
        case TIM_CHANNEL_3: TIM2->CCR3 = ccr; break;
        case TIM_CHANNEL_4: TIM2->CCR4 = ccr; break;
        default: break;
    }
}

static bool tim2_set_pwm_hz(uint32_t hz)
{
    if (hz < 1u) {
        return false;
    }

    // TIM2 is on APB1. With the current clocking, APB1 == HCLK.
    uint32_t timclk = HAL_RCC_GetHCLKFreq();
    if (timclk == 0u) {
        timclk = 48000000u;
    }

    // Keep it simple: prescaler=0, adjust ARR (TIM2 is 32-bit on STM32F0).
    uint32_t ticks = timclk / hz;
    if (ticks < 2u) {
        ticks = 2u;
    }
    TIM2->PSC = 0u;
    TIM2->ARR = ticks - 1u;
    TIM2->EGR = TIM_EGR_UG;
    return true;
}

static bool tim16_17_set_pwm_hz(TIM_TypeDef *tim, uint32_t hz)
{
    if (!tim || hz < 1u) {
        return false;
    }

    uint32_t timclk = HAL_RCC_GetHCLKFreq();
    if (timclk == 0u) {
        timclk = 48000000u;
    }

    uint32_t ticks = timclk / hz;
    if (ticks < 2u) {
        ticks = 2u;
    }

    // 16-bit timer: choose PSC so ARR fits.
    uint32_t psc = 0u;
    if (ticks > 0x10000u) {
        psc = (ticks + 0xFFFFu) / 0x10000u;
        if (psc > 0u) {
            psc -= 1u;
        }
        if (psc > 0xFFFFu) {
            psc = 0xFFFFu;
        }
    }

    uint32_t div = psc + 1u;
    uint32_t arr = (ticks / div);
    if (arr < 2u) {
        arr = 2u;
    }
    if (arr > 0x10000u) {
        arr = 0x10000u;
    }

    tim->PSC = (uint16_t)psc;
    tim->ARR = (uint16_t)(arr - 1u);
    tim->EGR = TIM_EGR_UG;
    return true;
}

static bool tim14_set_pwm_hz(uint32_t hz)
{
    return tim16_17_set_pwm_hz(TIM14, hz);
}

static void tim14_16_17_set_ccr_from_u12(TIM_TypeDef *tim, uint16_t value_u12)
{
    if (!tim) {
        return;
    }

    uint32_t arr = (uint32_t)tim->ARR;
    uint32_t period = arr + 1u;

    uint32_t ccr = (period * (uint32_t)value_u12 + 2047u) / 4095u;
    if (ccr > arr) {
        ccr = arr;
    }

    tim->CCR1 = (uint16_t)ccr;
}

static void pwm_timer_enable_once(pwm_timer_id_t id)
{
    if (id == PWM_TIMER_TIM14) {
        __HAL_RCC_TIM14_CLK_ENABLE();
        // PWM mode 1 on CH1.
        TIM14->CR1 |= TIM_CR1_ARPE;
        TIM14->CCMR1 = (TIM14->CCMR1 & (uint16_t)~TIM_CCMR1_OC1M) | (uint16_t)(6u << TIM_CCMR1_OC1M_Pos) | TIM_CCMR1_OC1PE;
        return;
    }
    if (id == PWM_TIMER_TIM16) {
        __HAL_RCC_TIM16_CLK_ENABLE();
        TIM16->CR1 |= TIM_CR1_ARPE;
        TIM16->CCMR1 = (TIM16->CCMR1 & (uint16_t)~TIM_CCMR1_OC1M) | (uint16_t)(6u << TIM_CCMR1_OC1M_Pos) | TIM_CCMR1_OC1PE;
        TIM16->BDTR |= TIM_BDTR_MOE;
        return;
    }
    if (id == PWM_TIMER_TIM17) {
        __HAL_RCC_TIM17_CLK_ENABLE();
        TIM17->CR1 |= TIM_CR1_ARPE;
        TIM17->CCMR1 = (TIM17->CCMR1 & (uint16_t)~TIM_CCMR1_OC1M) | (uint16_t)(6u << TIM_CCMR1_OC1M_Pos) | TIM_CCMR1_OC1PE;
        TIM17->BDTR |= TIM_BDTR_MOE;
        return;
    }
}

static void pwm_start_route(const pwm_route_t *r)
{
    if (!r) {
        return;
    }

    if (r->timer_id == PWM_TIMER_TIM2) {
        startPWM_TIM2(r->channel);
        (void)HAL_TIM_PWM_Start(&htim2, r->channel);
        return;
    }

    pwm_timer_enable_once(r->timer_id);

    TIM_TypeDef *tim = NULL;
    if (r->timer_id == PWM_TIMER_TIM14) tim = TIM14;
    if (r->timer_id == PWM_TIMER_TIM16) tim = TIM16;
    if (r->timer_id == PWM_TIMER_TIM17) tim = TIM17;
    if (!tim) return;

    tim->CR1 |= TIM_CR1_CEN;
    if (r->is_complement) {
        tim->CCER |= TIM_CCER_CC1NE;
    } else {
        tim->CCER |= TIM_CCER_CC1E;
    }
}

static void pwm_stop_route(const pwm_route_t *r)
{
    if (!r) {
        return;
    }

    if (r->timer_id == PWM_TIMER_TIM2) {
        tim2_stop_pwm_channel(r->channel);
        return;
    }

    TIM_TypeDef *tim = NULL;
    if (r->timer_id == PWM_TIMER_TIM14) tim = TIM14;
    if (r->timer_id == PWM_TIMER_TIM16) tim = TIM16;
    if (r->timer_id == PWM_TIMER_TIM17) tim = TIM17;
    if (!tim) return;

    if (r->is_complement) {
        tim->CCER &= (uint16_t)~TIM_CCER_CC1NE;
    } else {
        tim->CCER &= (uint16_t)~TIM_CCER_CC1E;
    }
}

static void stop_sampling(void)
{
    HAL_TIM_Base_Stop_IT(&htim3);
    EMW_USB_SetBufferType_FS(EMW_BUFFER_PACKET);

    sampler_ring_head = 0;
    sampler_ring_tail = 0;
    sampler_ring_count = 0;
    sampler_overflow_active = 0;
    sampler_bit_index = 0;
    sampler_byte_index = 0;
    sampler_current_byte = 0;
    ism_mode = ISM_MODE_IDLE;
}

static void tim3_set_tick_us(uint8_t requested_us)
{
    // TIM3 clock is 48 MHz => 48 ticks per microsecond.
    // Keep sampler/retransmit resolution bounded: min 5us.
    uint8_t us = requested_us;
    if (us < 5u) {
        us = 5u;
    }

    uint32_t ticks = (uint32_t)us * 48u;
    if (ticks < 2u) {
        ticks = 2u;
    }
    if (ticks > 0x10000u) {
        ticks = 0x10000u;
    }

    uint16_t arr = (uint16_t)(ticks - 1u);

    __disable_irq();
    uint16_t cr1 = TIM3->CR1;
    TIM3->CR1 = (uint16_t)(cr1 & (uint16_t)~TIM_CR1_CEN);
    TIM3->ARR = arr;
    TIM3->EGR = TIM_EGR_UG;
    TIM3->SR &= (uint16_t)~TIM_SR_UIF;
    TIM3->CR1 = cr1;
    emw_tick_us = us;
    __enable_irq();
}

static uint8_t try_send_sampling_superframe(const uint8_t *stream_lane)
{
    uint8_t frame[EMW_SUPERFRAME_SIZE] = {0};
    if (pending_cmd_ready) {
        memcpy(&frame[0], (const void *)pending_cmd_lane, EMW_LANE_SIZE);
    }

    if (stream_lane != NULL) {
        memcpy(&frame[EMW_LANE_SIZE], stream_lane, EMW_LANE_SIZE);
    }

    uint8_t res = EMW_USB_TrySendResponsePkt_FS(frame, (uint16_t)sizeof(frame));
    if (res == 0u) {
        pending_cmd_ready = 0;
        return 1u;
    }
    return 0u;
}

static bool decode_encoded_pin(int encoded, GPIO_TypeDef **out_port, uint16_t *out_pin)
{
    if (!out_port || !out_pin) {
        return false;
    }
    if (encoded >= 0 && encoded <= 15) {
        *out_port = GPIOA;
        *out_pin = (uint16_t)(1u << encoded);
        return true;
    }
    if (encoded >= 16 && encoded <= 31) {
        *out_port = GPIOB;
        *out_pin = (uint16_t)(1u << (encoded - 16));
        return true;
    }
    return false;
}

static bool pin_mask_to_index(uint16_t pin_mask, uint8_t *out_index)
{
    if (!out_index) {
        return false;
    }
    if (pin_mask == 0) {
        return false;
    }
    for (uint8_t i = 0; i < 16; i++) {
        if (pin_mask == (uint16_t)(1u << i)) {
            *out_index = i;
            return true;
        }
    }
    return false;
}

static void gpio_write_latch(GPIO_TypeDef *port, uint16_t pin_mask, bool value)
{
    if (!port) {
        return;
    }
    if (value) {
        port->BSRR = pin_mask;
    } else {
        port->BSRR = (uint32_t)pin_mask << 16;
    }
}

static uint16_t emw_u16_le(const uint8_t *p)
{
    return (uint16_t)p[0] | (uint16_t)((uint16_t)p[1] << 8);
}

static uint32_t emw_u32_le(const uint8_t *p)
{
    return (uint32_t)p[0]
        | ((uint32_t)p[1] << 8)
        | ((uint32_t)p[2] << 16)
        | ((uint32_t)p[3] << 24);
}

/* USER CODE END 0 */

/**
  * @brief  The application entry point.
  * @retval int
  */
int main(void)
{
  /* USER CODE BEGIN 1 */

  /* USER CODE END 1 */

  /* MCU Configuration--------------------------------------------------------*/

  /* USER CODE BEGIN Init */
#if EMW_FORCE_DFU_ON_BOOT
  emw_enter_rom_dfu_by_erasing_flash();
#endif
  /* USER CODE END Init */

  /* Reset of all peripherals, Initializes the Flash interface and the Systick. */
  HAL_Init();

  /* Configure the system clock */
  SystemClock_Config();

  /* USER CODE BEGIN SysInit */

  /* USER CODE END SysInit */

  /* Initialize all configured peripherals */
  MX_GPIO_Init();
  MX_TIM2_Init();
  MX_TIM1_Init();
  MX_USB_DEVICE_Init();
  MX_TIM3_Init();
  MX_SPI1_Init();
  /* USER CODE BEGIN 2 */
  // Probe for a CC1101. Both boards run this same firmware; whether a radio
  // answers is what BOARD_GET reports and what gates the 0x50 opcode group.
  (void)cc1101_init(NULL, NULL);
  ir_tx_on_pa0 = cc1101_present() && pa0_pulled_low();
  // No radio: an RFID Waver answers on the same SPI bus.
  if (!cc1101_present()) {
      (void)mfrc522_init(NULL);
  }
  /* USER CODE END 2 */

  /* Infinite loop */
  /* USER CODE BEGIN WHILE */
  while (1)
  {
    /* USER CODE END WHILE */

    /* USER CODE BEGIN 3 */
      if (ism_mode == ISM_MODE_RAW_SAMPLING) {
          if (sampler_ring_count > 0u) {
              uint8_t lane_index = sampler_ring_tail;
              const uint8_t *lane = (const uint8_t *)sampler_ring[lane_index];
              // Non-blocking: if USB is busy we'll retry next loop.
              if (try_send_sampling_superframe(lane)) {
                  __disable_irq();
                  sampler_ring_tail = (uint8_t)((uint8_t)(sampler_ring_tail + 1u) & (uint8_t)SAMPLER_RING_MASK);
                  if (sampler_ring_count > 0u) {
                      sampler_ring_count--;
                  }
                  __enable_irq();
              }
          }
      }

      if (!midi_packet_ready) {
          continue;
      }

      size_t midi_packet_len = EMW_LANE_SIZE;
      if (midi_packet_len < 1) {
          command_send_err(NULL);
          midi_packet_consume();
          continue;
      }

      const uint8_t opcode = midi_packet[0];
      switch (opcode) {
          case 0x00u: {
              command_send_ok(NULL, 0);
              break;
          }

          case EMW_OP_VERSION: {
              uint8_t out[3] = {
                  (uint8_t)EMWAVER_FIRMWARE_VERSION_MAJOR,
                  (uint8_t)EMWAVER_FIRMWARE_VERSION_MINOR,
                  (uint8_t)EMWAVER_FIRMWARE_VERSION_PATCH,
              };
              command_send_ok(out, sizeof(out));
              break;
          }

          case EMW_OP_RESET: {
              command_send_ok(NULL, 0);
              midi_packet_consume();
              HAL_Delay(10);
              NVIC_SystemReset();
              while (1) {}
          }

          case EMW_OP_ENTER_DFU: {
              // Enter ROM DFU bootloader (STM32F042: erase initial pages, then reset).
              // This is destructive by design: the device will be in DFU until re-flashed.
              command_send_ok(NULL, 0);
              midi_packet_consume();
              HAL_Delay(5);
              emw_enter_rom_dfu_by_erasing_flash();
              while (1) {}
          }

          case EMW_OP_HARDWARE_UID_GET: {
              uint32_t uid0 = HAL_GetUIDw0();
              uint32_t uid1 = HAL_GetUIDw1();
              uint32_t uid2 = HAL_GetUIDw2();
              uint8_t out[12] = {
                  (uint8_t)(uid0 & 0xFFu),
                  (uint8_t)((uid0 >> 8) & 0xFFu),
                  (uint8_t)((uid0 >> 16) & 0xFFu),
                  (uint8_t)((uid0 >> 24) & 0xFFu),
                  (uint8_t)(uid1 & 0xFFu),
                  (uint8_t)((uid1 >> 8) & 0xFFu),
                  (uint8_t)((uid1 >> 16) & 0xFFu),
                  (uint8_t)((uid1 >> 24) & 0xFFu),
                  (uint8_t)(uid2 & 0xFFu),
                  (uint8_t)((uid2 >> 8) & 0xFFu),
                  (uint8_t)((uid2 >> 16) & 0xFFu),
                  (uint8_t)((uid2 >> 24) & 0xFFu),
              };
              command_send_ok(out, sizeof(out));
              break;
          }

          case EMW_OP_BOARD_GET: {
              // Same MCU and firmware on every board; boot-time probes tell
              // them apart (CC1101 answers, then PA0 strap).
              if (ir_tx_on_pa0) {
                  static const uint8_t out[] = "emwaver";
                  command_send_ok(out, sizeof(out) - 1u);
              } else if (cc1101_present()) {
                  static const uint8_t out[] = "ism-waver";
                  command_send_ok(out, sizeof(out) - 1u);
              } else if (mfrc522_present()) {
                  static const uint8_t out[] = "rfid-waver";
                  command_send_ok(out, sizeof(out) - 1u);
              } else {
                  static const uint8_t out[] = "infrared-waver";
                  command_send_ok(out, sizeof(out) - 1u);
              }
              break;
          }

          case EMW_OP_NAME_GET: {
              char name[DEVICE_NAME_MAX_LEN + 1];
              get_device_name(name, sizeof(name));
              size_t len = strlen(name);
              command_send_ok((const uint8_t *)name, len);
              break;
          }

          case EMW_OP_NAME_SET: {
              uint8_t len = midi_packet[1];
              // Requests are limited to the cmd lane size. Host must not send oversized requests.
              uint8_t max_len = (uint8_t)(EMW_LANE_SIZE - 2u);
              if (len > max_len) {
                  len = max_len;
              }
              if (len > DEVICE_NAME_MAX_LEN) {
                  len = DEVICE_NAME_MAX_LEN;
              }

              HAL_FLASH_Unlock();
              FLASH_EraseInitTypeDef EraseInitStruct;
              EraseInitStruct.TypeErase = FLASH_TYPEERASE_PAGES;
              EraseInitStruct.PageAddress = USER_DATA_FLASH_ADDR;
              EraseInitStruct.NbPages = 1;
              uint32_t PageError = 0;

              if (HAL_FLASHEx_Erase(&EraseInitStruct, &PageError) != HAL_OK) {
                  command_send_err(NULL);
              } else {
                  for (size_t i = 0; i < len; i += 2) {
                      uint16_t data = (uint16_t)midi_packet[2 + i];
                      if (i + 1 < len) {
                          data |= (uint16_t)((uint16_t)midi_packet[2 + i + 1] << 8);
                      }
                      if (HAL_FLASH_Program(FLASH_TYPEPROGRAM_HALFWORD, USER_DATA_FLASH_ADDR + i, data) != HAL_OK) {
                          command_send_err(NULL);
                          break;
                      }
                  }
                  if ((len % 2u) == 0u) {
                      (void)HAL_FLASH_Program(FLASH_TYPEPROGRAM_HALFWORD, USER_DATA_FLASH_ADDR + len, 0);
                  }
                  command_send_ok(NULL, 0);
              }
              HAL_FLASH_Lock();
              break;
          }

          case EMW_OP_CC1101: {
              if (!cc1101_present()) {
                  // Infrared Waver: no radio fitted.
                  command_send_err(NULL);
                  break;
              }

              uint8_t sub = midi_packet[1];
              switch (sub) {
                  case EMW_CC1101_INIT: {
                      uint8_t partnum = 0, version = 0;
                      bool ok = cc1101_init(&partnum, &version);
                      uint8_t out[2] = {partnum, version};
                      if (ok) {
                          command_send_ok(out, sizeof(out));
                      } else {
                          command_send_err(NULL);
                      }
                      break;
                  }

                  case EMW_CC1101_READ: {
                      uint8_t value = cc1101_read_reg(midi_packet[2]);
                      command_send_ok(&value, 1u);
                      break;
                  }

                  case EMW_CC1101_WRITE: {
                      cc1101_write_reg(midi_packet[2], midi_packet[3]);
                      command_send_ok(NULL, 0);
                      break;
                  }

                  case EMW_CC1101_STROBE: {
                      uint8_t status = cc1101_strobe(midi_packet[2]);
                      command_send_ok(&status, 1u);
                      break;
                  }

                  case EMW_CC1101_READ_ALL: {
                      cc1101_send_snapshot();
                      break;
                  }

                  case EMW_CC1101_GET_RF: {
                      cc1101_rf_t rf = {0};
                      cc1101_get_rf(&rf);
                      uint8_t out[15] = {
                          (uint8_t)(rf.freq_hz & 0xFFu),
                          (uint8_t)((rf.freq_hz >> 8) & 0xFFu),
                          (uint8_t)((rf.freq_hz >> 16) & 0xFFu),
                          (uint8_t)((rf.freq_hz >> 24) & 0xFFu),
                          (uint8_t)(rf.datarate_bps & 0xFFu),
                          (uint8_t)((rf.datarate_bps >> 8) & 0xFFu),
                          (uint8_t)((rf.datarate_bps >> 16) & 0xFFu),
                          (uint8_t)((rf.datarate_bps >> 24) & 0xFFu),
                          (uint8_t)(rf.bandwidth_khz & 0xFFu),
                          (uint8_t)((rf.bandwidth_khz >> 8) & 0xFFu),
                          (uint8_t)(rf.deviation_hz_x100 & 0xFFu),
                          (uint8_t)((rf.deviation_hz_x100 >> 8) & 0xFFu),
                          rf.modulation,
                          (uint8_t)rf.power_dbm,
                          rf.marcstate,
                      };
                      command_send_ok(out, sizeof(out));
                      break;
                  }

                  case EMW_CC1101_SET_FREQ: {
                      cc1101_set_freq_hz(emw_u32_le(&midi_packet[2]));
                      command_send_ok(NULL, 0);
                      break;
                  }

                  case EMW_CC1101_SET_MOD: {
                      cc1101_set_modulation(midi_packet[2]);
                      command_send_ok(NULL, 0);
                      break;
                  }

                  case EMW_CC1101_SET_DRATE: {
                      cc1101_set_datarate(emw_u32_le(&midi_packet[2]));
                      command_send_ok(NULL, 0);
                      break;
                  }

                  case EMW_CC1101_SET_BW: {
                      cc1101_set_bandwidth(emw_u32_le(&midi_packet[2]));
                      command_send_ok(NULL, 0);
                      break;
                  }

                  case EMW_CC1101_SET_DEV: {
                      cc1101_set_deviation(emw_u32_le(&midi_packet[2]));
                      command_send_ok(NULL, 0);
                      break;
                  }

                  case EMW_CC1101_SET_POWER: {
                      if (cc1101_set_power_index(midi_packet[2])) {
                          command_send_ok(NULL, 0);
                      } else {
                          command_send_err(NULL);
                      }
                      break;
                  }

                  case EMW_CC1101_PRESET: {
                      uint8_t preset_id = midi_packet[2];
                      if (!cc1101_preset(preset_id)) {
                          command_send_err(NULL);
                          break;
                      }
                      // Hand PA2 to whichever end of the GDO0 net now owns it.
                      if (preset_id == CC1101_PRESET_OOK_RX) {
                          gdo0_mcu_drives(false);
                      } else if (preset_id == CC1101_PRESET_OOK_TX) {
                          gdo0_mcu_drives(true);
                      }
                      command_send_ok(NULL, 0);
                      break;
                  }

                  case EMW_CC1101_PKT_SEND: {
                      uint8_t len = midi_packet[2];
                      if (len > CC1101_PKT_MAX) {
                          command_send_err(NULL);
                          break;
                      }
                      if (cc1101_pkt_send(&midi_packet[3], len)) {
                          command_send_ok(NULL, 0);
                      } else {
                          command_send_err(NULL);
                      }
                      break;
                  }

                  case EMW_CC1101_PKT_RECV: {
                      uint8_t payload[CC1101_PKT_MAX] = {0};
                      uint8_t rssi = 0, lqi = 0;
                      uint8_t len = cc1101_pkt_recv(payload, (uint8_t)CC1101_PKT_MAX, &rssi, &lqi);
                      uint8_t out[3u + CC1101_PKT_MAX] = {0};
                      out[0] = len;
                      out[1] = rssi;
                      out[2] = lqi;
                      if (len > 0u) {
                          memcpy(&out[3], payload, len);
                      }
                      command_send_ok(out, (size_t)(3u + len));
                      break;
                  }

                  case EMW_CC1101_GDO_ASYNC: {
                      bool on = midi_packet[2] != 0u;
                      cc1101_gdo_async(on);
                      // Routing the demodulator onto GDO0 makes the CC1101 the
                      // driver, so the MCU has to let go of PA2 first.
                      if (on) {
                          gdo0_mcu_drives(false);
                      }
                      command_send_ok(NULL, 0);
                      break;
                  }

                  case EMW_CC1101_GDO0_DRIVE: {
                      // Refusing is deliberate: forcing PA2 to an output here
                      // would put two push-pull drivers on the net whenever the
                      // modem is in async RX. Init TX is what grants the pin.
                      if (!gdo0_is_mcu_output()) {
                          command_send_err(NULL);
                          break;
                      }
                      HAL_GPIO_WritePin(GDO0_PORT, GDO0_PIN,
                                        midi_packet[2] != 0u ? GPIO_PIN_SET : GPIO_PIN_RESET);
                      command_send_ok(NULL, 0);
                      break;
                  }

                  default:
                      command_send_err(NULL);
                      break;
              }
              break;
          }

          case EMW_OP_RFID: {
              static uint8_t staged[16];
              uint8_t sub = midi_packet[1];
              uint8_t st = MFRC522_OK;
              mfrc522_card_t card;
              // INIT (cs, rst): an RC522 on other pins (the EMWaver's header) — probe it on any board. Never on
              // the radio's PA2-PA7 when a CC1101 is fitted. Without pins (both 0) INIT keeps the current pins
              // and, like every other RFID op, needs a reader that already answered (boot probe or INIT).
              uint8_t cs = midi_packet[2], rst = midi_packet[3];
              bool pick = (sub == EMW_RFID_INIT) && (cs | rst) != 0u;
              GPIO_TypeDef *cs_port, *rst_port;
              uint16_t cs_mask, rst_mask;
              if (pick) {
                  bool radio = cc1101_present() && ((cs >= 2u && cs <= 7u) || (rst >= 2u && rst <= 7u));
                  if (cs == rst || radio || !decode_encoded_pin(cs, &cs_port, &cs_mask)
                      || !decode_encoded_pin(rst, &rst_port, &rst_mask)) {
                      command_send_err(NULL);
                      break;
                  }
                  mfrc522_set_pins(cs_port, cs_mask, rst_port, rst_mask);
              } else if (!mfrc522_present()) {
                  command_send_err(NULL);
                  break;
              }

              switch (sub) {
                  case EMW_RFID_INIT: {
                      uint8_t version = 0;
                      if (mfrc522_init(&version)) {
                          command_send_ok(&version, 1u);
                      } else {
                          command_send_err(NULL);
                      }
                      break;
                  }

                  case EMW_RFID_FIELD: {
                      mfrc522_field(midi_packet[2] != 0u);
                      command_send_ok(NULL, 0);
                      break;
                  }

                  case EMW_RFID_SELECT: {
                      st = (uint8_t)mfrc522_select(&card);
                      if (st == MFRC522_OK) {
                          uint8_t out[7] = {card.atqa[0], card.atqa[1],
                                            card.uid[0], card.uid[1], card.uid[2], card.uid[3],
                                            card.sak};
                          command_send_ok(out, sizeof(out));
                      } else {
                          command_send_status(EMW_RESP_STATUS_ERR, &st, 1u);
                      }
                      break;
                  }

                  case EMW_RFID_READ: {
                      uint8_t block[16];
                      st = (uint8_t)mfrc522_read_block(midi_packet[2], midi_packet[3],
                                                       &midi_packet[4], &card, block);
                      if (st == MFRC522_OK) {
                          command_send_ok(block, sizeof(block));
                      } else {
                          command_send_status(EMW_RESP_STATUS_ERR, &st, 1u);
                      }
                      break;
                  }

                  case EMW_RFID_STAGE: {
                      memcpy(staged, &midi_packet[2], sizeof(staged));
                      command_send_ok(NULL, 0);
                      break;
                  }

                  case EMW_RFID_WRITE: {
                      st = (uint8_t)mfrc522_write_block(midi_packet[2], midi_packet[3],
                                                        &midi_packet[4], &card, staged);
                      if (st == MFRC522_OK) {
                          command_send_ok(NULL, 0);
                      } else {
                          command_send_status(EMW_RESP_STATUS_ERR, &st, 1u);
                      }
                      break;
                  }

                  default:
                      command_send_err(NULL);
                      break;
              }
              break;
          }

          case EMW_OP_NRF24: {
              // nRF24L01+ on CN1 (fw 1.0.5): see emw_proto.h for the byte formats, emw_nrf24.c for the timing.
              uint8_t sub = midi_packet[1];
              if (sub == EMW_NRF24_INIT) {
                  uint8_t csn = midi_packet[2], ce = midi_packet[3], status = 0;
                  if ((csn | ce) == 0u) {
                      csn = 14u;   // PA14 = CN1-4
                      ce = 22u;    // PB6  = CN1-3
                  }
                  GPIO_TypeDef *csn_port, *ce_port;
                  uint16_t csn_mask, ce_mask;
                  bool radio = cc1101_present() && ((csn >= 2u && csn <= 7u) || (ce >= 2u && ce <= 7u));
                  if (csn == ce || radio || !decode_encoded_pin(csn, &csn_port, &csn_mask)
                      || !decode_encoded_pin(ce, &ce_port, &ce_mask)
                      || !nrf24_init(csn_port, csn_mask, ce_port, ce_mask, &status)) {
                      command_send_err(NULL);
                  } else {
                      command_send_ok(&status, 1u);
                  }
                  break;
              }
              if (!nrf24_present()) {
                  command_send_err(NULL);
                  break;
              }
              if (sub == EMW_NRF24_XFER) {
                  uint8_t n = midi_packet[2], rx[NRF24_XFER_MAX];
                  if (n == 0u || n > NRF24_XFER_MAX) {
                      command_send_err(NULL);
                      break;
                  }
                  nrf24_xfer(&midi_packet[3], rx, n);
                  command_send_ok(rx, n);
              } else if (sub == EMW_NRF24_CE && midi_packet[2] <= 2u) {
                  nrf24_ce(midi_packet[2]);
                  command_send_ok(NULL, 0);
              } else if (sub == EMW_NRF24_SCAN && midi_packet[2] <= NRF24_SCAN_MAX_PASSES) {
                  uint8_t counts[NRF24_CHANNELS];
                  nrf24_scan(midi_packet[2] ? midi_packet[2] : 1u, counts);
                  send_stream_chunks(EMW_STREAM_TAG_NRF24_SCAN, counts, (uint8_t)NRF24_CHANNELS);
              } else {
                  command_send_err(NULL);
              }
              break;
          }

          case EMW_OP_SAMPLE: {
              uint8_t sub = midi_packet[1];
              if (sub == EMW_SAMPLE_START) {
                  uint8_t pin_enc = midi_packet[2];
                  uint8_t tick_us = midi_packet[3];
                  if (pin_enc > 31u) {
                      command_send_err(NULL);
                      break;
                  }
                  GPIO_TypeDef *port = NULL;
                  uint16_t pin_mask = 0;
                  if (!decode_encoded_pin((int)pin_enc, &port, &pin_mask)) {
                      command_send_err(NULL);
                      break;
                  }
                  uint32_t pull = (port == GPIOA && pin_mask == GPIO_PIN_1) ? GPIO_NOPULL : GPIO_PULLDOWN;
                  configurePin(port, pin_mask, GPIO_MODE_INPUT, pull, 0);
                  samplerPort = port;
                  samplerPin = pin_mask;

                  if (tick_us != 0u) {
                      tim3_set_tick_us(tick_us);
                  }

                  __disable_irq();
                  sampler_ring_head = 0;
                  sampler_ring_tail = 0;
                  sampler_ring_count = 0;
                  sampler_overflow_active = 0;
                  sampler_dropped_lanes = 0;
                  sampler_bit_index = 0;
                  sampler_byte_index = 0;
                  sampler_current_byte = 0;
                  __enable_irq();

                  EMW_USB_SetBufferType_FS(EMW_BUFFER_DOUBLE);
                  ism_mode = ISM_MODE_RAW_SAMPLING;
                  HAL_TIM_Base_Start_IT(&htim3);
                  command_send_ok(NULL, 0);
                  break;
              }
              if (sub == EMW_SAMPLE_STOP) {
                  stop_sampling();
                  command_send_ok(NULL, 0);
                  break;
              }
              command_send_err(NULL);
              break;
          }

          case EMW_OP_PWM: {
              uint8_t sub = midi_packet[1];
              if (sub == EMW_PWM_FREQ) {
                  uint32_t hz = emw_u32_le(&midi_packet[2]);
                  if (hz == 0u || !tim2_set_pwm_hz(hz)) {
                      command_send_err(NULL);
                      break;
                  }
                  command_send_ok(NULL, 0);
                  break;
              }

              if (sub == EMW_PWM_STOP) {
                  uint8_t pin_enc = midi_packet[2];
                  GPIO_TypeDef *port = NULL;
                  uint16_t pin_mask = 0;
                  if (!decode_encoded_pin((int)pin_enc, &port, &pin_mask)) {
                      command_send_err(NULL);
                      break;
                  }
                  uint8_t pin_index = 0;
                  if (!pin_mask_to_index(pin_mask, &pin_index)) {
                      command_send_err(NULL);
                      break;
                  }
                  pwm_route_t r = {0};
                  if (!pwm_route_from_pin(port, pin_index, &r)) {
                      command_send_err(NULL);
                      break;
                  }
                  // TIM3 routes are intentionally excluded (see pwm_route_from_pin).
                  pwm_stop_route(&r);
                  gpio_write_latch(port, pin_mask, false);
                  gpio_force_push_pull_output(port, pin_mask);
                  HAL_GPIO_WritePin(port, pin_mask, GPIO_PIN_RESET);
                  command_send_ok(NULL, 0);
                  break;
              }

              if (sub == EMW_PWM_WRITE) {
                  uint8_t pin_enc = midi_packet[2];
                  uint16_t value = emw_u16_le(&midi_packet[3]);
                  uint32_t hz = emw_u32_le(&midi_packet[5]);
                  if (value > 4095u) value = 4095u;

                  GPIO_TypeDef *port = NULL;
                  uint16_t pin_mask = 0;
                  if (!decode_encoded_pin((int)pin_enc, &port, &pin_mask)) {
                      command_send_err(NULL);
                      break;
                  }
                  uint8_t pin_index = 0;
                  if (!pin_mask_to_index(pin_mask, &pin_index)) {
                      command_send_err(NULL);
                      break;
                  }
                  pwm_route_t r = {0};
                  if (!pwm_route_from_pin(port, pin_index, &r)) {
                      command_send_err(NULL);
                      break;
                  }

                  if (hz != 0u) {
                      bool ok = false;
                      if (r.timer_id == PWM_TIMER_TIM2) ok = tim2_set_pwm_hz(hz);
                      else if (r.timer_id == PWM_TIMER_TIM14) ok = tim14_set_pwm_hz(hz);
                      else if (r.timer_id == PWM_TIMER_TIM16) ok = tim16_17_set_pwm_hz(TIM16, hz);
                      else if (r.timer_id == PWM_TIMER_TIM17) ok = tim16_17_set_pwm_hz(TIM17, hz);
                      if (!ok) {
                          command_send_err(NULL);
                          break;
                      }
                  }

                  if (value == 0u) {
                      pwm_stop_route(&r);
                      gpio_write_latch(port, pin_mask, false);
                      gpio_force_push_pull_output(port, pin_mask);
                      HAL_GPIO_WritePin(port, pin_mask, GPIO_PIN_RESET);
                  } else if (value >= 4095u) {
                      pwm_stop_route(&r);
                      gpio_write_latch(port, pin_mask, true);
                      gpio_force_push_pull_output(port, pin_mask);
                      HAL_GPIO_WritePin(port, pin_mask, GPIO_PIN_SET);
                  } else {
                      configurePin(port, pin_mask, GPIO_MODE_AF_PP, GPIO_NOPULL, r.af);
                      if (r.timer_id == PWM_TIMER_TIM2) {
                          tim2_set_ccr_from_u12(r.channel, value);
                      } else {
                          TIM_TypeDef *tim = (r.timer_id == PWM_TIMER_TIM14) ? TIM14 : (r.timer_id == PWM_TIMER_TIM16) ? TIM16 : TIM17;
                          tim14_16_17_set_ccr_from_u12(tim, value);
                      }
                      pwm_start_route(&r);
                  }
                  command_send_ok(NULL, 0);
                  break;
              }

              command_send_err(NULL);
              break;
          }

          case EMW_OP_TRANSMIT: {
              uint8_t sub = midi_packet[1];
              uint8_t pin = midi_packet[2];
              if (sub == EMW_TRANSMIT_STOP) {
                  command_send_ok(NULL, 0);
                  break;
              }
              if (sub != EMW_TRANSMIT_START) {
                  command_send_err(NULL);
                  break;
              }

              // Optional configuration (mini-frame):
              //   [3] duty_percent (1..100, 0 => default)
              //   [4..7] pwm_hz (u32 LE, 0 => keep current/default)
              //   [8] tick_us (>=5, 0 => keep current)
              uint8_t duty_percent = midi_packet[3];
              if (duty_percent == 0u) {
                  duty_percent = 50u;
              }
              if (duty_percent > 100u) {
                  duty_percent = 100u;
              }
              uint32_t pwm_hz = emw_u32_le(&midi_packet[4]);
              uint8_t tick_us = midi_packet[8];

              uint32_t tim_channel = 0;
              uint16_t gpio_pin = 0;
              if (pin > 3u) {
                  // Any other pin but the SPI bus (PA4-PA7): flat at 100% duty (the pin follows the bits), a
                  // carrier only where the pin has a TIM16/TIM17 route (PB6, PB7, PB8). Pacing as below, unchanged.
                  GPIO_TypeDef *port;
                  uint8_t idx;
                  pwm_route_t r = {0};
                  if ((pin >= 4u && pin <= 7u) || !decode_encoded_pin(pin, &port, &gpio_pin)
                      || !pin_mask_to_index(gpio_pin, &idx)
                      || (duty_percent < 100u && !pwm_route_from_pin(port, idx, &r))) {
                      command_send_err(NULL);
                      break;
                  }
                  tx_bit_index = 0u;
                  tx_current_byte = 0u;
                  tx_out_enabled = 0u;
                  if (r.timer_id == PWM_TIMER_NONE) {
                      gpio_force_push_pull_output(port, gpio_pin);
                      port->BRR = gpio_pin;
                      tx_gate_reg = &port->ODR;
                      selectedChannelMask = gpio_pin;
                  } else {
                      TIM_TypeDef *tim = (r.timer_id == PWM_TIMER_TIM16) ? TIM16 : TIM17;
                      configurePin(port, gpio_pin, GPIO_MODE_AF_PP, GPIO_PULLDOWN, r.af);
                      pwm_timer_enable_once(r.timer_id);
                      if (pwm_hz != 0u) {
                          (void)tim16_17_set_pwm_hz(tim, pwm_hz);
                      }
                      tim14_16_17_set_ccr_from_u12(tim, (uint16_t)((uint32_t)duty_percent * 4095u / 100u));
                      tim->CR1 |= TIM_CR1_CEN;
                      tx_gate_reg = &tim->CCER;
                      selectedChannelMask = r.is_complement ? TIM_CCER_CC1NE : TIM_CCER_CC1E;
                      tim->CCER &= (uint16_t)~selectedChannelMask; // gated off until the first 1 bit
                  }
              } else {
                  switch (pin) {
                      case 0: tim_channel = TIM_CHANNEL_1; gpio_pin = GPIO_PIN_0; break;
                      case 1: tim_channel = TIM_CHANNEL_2; gpio_pin = GPIO_PIN_1; break;
                      case 2: tim_channel = TIM_CHANNEL_3; gpio_pin = GPIO_PIN_2; break;
                      case 3: tim_channel = TIM_CHANNEL_4; gpio_pin = GPIO_PIN_3; break;
                  }

                  configurePin(GPIOA, gpio_pin, GPIO_MODE_AF_PP, GPIO_PULLDOWN, GPIO_AF2_TIM2);

                  if (pwm_hz != 0u) {
                      (void)tim2_set_pwm_hz(pwm_hz);
                  }
                  setDutyCycle_TIM2(tim_channel, duty_percent);
                  selectedChannel = tim_channel;
                  selectedChannelMask = tim2_ccer_mask_from_channel(tim_channel);
                  tx_gate_reg = &TIM2->CCER;
                  tx_bit_index = 0u;
                  tx_current_byte = 0u;
                  tx_out_enabled = 0u;
                  (void)HAL_TIM_PWM_Start(&htim2, tim_channel);
              }

              if (tick_us != 0u) {
                  tim3_set_tick_us(tick_us);
              }

              EMW_USB_InitRxBuffer_FS();
              EMW_USB_SetBufferType_FS(EMW_BUFFER_CIRCULAR);
              {
                  // Answer now, with the ring size, so the host starts streaming (it waits for this OK);
                  // sent directly: in circular mode command_send_ok would wait for a "BS" frame that never comes.
                  // The plain OK after the replay (below) says it ended.
                  uint8_t frame[EMW_SUPERFRAME_SIZE] = {0};
                  frame[0] = EMW_RESP_STATUS_OK;
                  frame[1] = (uint8_t)(HL_RING_BYTES & 0xFFu);
                  frame[2] = (uint8_t)(HL_RING_BYTES >> 8);
                  (void)EMW_USB_SendResponsePkt_FS(frame, (uint16_t)sizeof(frame), USB_TIMEOUT);
              }

               uint32_t start = HAL_GetTick();
               while (EMW_USB_GetRxBufferBytesAvailable_FS() < 250) {
                   MIDI_PollTx_FS();
                   if ((HAL_GetTick() - start) > 2000) {
                       break;
                   }
               }

               HAL_TIM_Base_Start_IT(&htim3);
               while (EMW_USB_GetRxBufferBytesAvailable_FS() != 0) {
                   MIDI_PollTx_FS();
               }

              HAL_TIM_Base_Stop_IT(&htim3);
              EMW_USB_SetBufferType_FS(EMW_BUFFER_PACKET);
              if (pin > 3u) {
                  *tx_gate_reg &= (uint16_t)~selectedChannelMask; // flat: low; carrier: output off (pull-down)
              } else {
                  stopPWM_TIM2(tim_channel);
              }
              EMW_USB_FlushRxBuffer_FS();
              EMW_USB_FreeRxBuffer_FS();
              command_send_ok(NULL, 0);
              break;
          }

          default: {
              command_send_err(NULL);
              break;
          }
      }

      midi_packet_consume();
  }
  /* USER CODE END 3 */
}

/**
  * @brief System Clock Configuration
  * @retval None
  */
void SystemClock_Config(void)
{
  RCC_OscInitTypeDef RCC_OscInitStruct = {0};
  RCC_ClkInitTypeDef RCC_ClkInitStruct = {0};
  RCC_PeriphCLKInitTypeDef PeriphClkInit = {0};

  /** Initializes the RCC Oscillators according to the specified parameters
  * in the RCC_OscInitTypeDef structure.
  */
  RCC_OscInitStruct.OscillatorType = RCC_OSCILLATORTYPE_HSI48;
  RCC_OscInitStruct.HSI48State = RCC_HSI48_ON;
  RCC_OscInitStruct.PLL.PLLState = RCC_PLL_NONE;
  if (HAL_RCC_OscConfig(&RCC_OscInitStruct) != HAL_OK)
  {
    Error_Handler();
  }

  /** Initializes the CPU, AHB and APB buses clocks
  */
  RCC_ClkInitStruct.ClockType = RCC_CLOCKTYPE_HCLK|RCC_CLOCKTYPE_SYSCLK
                              |RCC_CLOCKTYPE_PCLK1;
  RCC_ClkInitStruct.SYSCLKSource = RCC_SYSCLKSOURCE_HSI48;
  RCC_ClkInitStruct.AHBCLKDivider = RCC_SYSCLK_DIV1;
  RCC_ClkInitStruct.APB1CLKDivider = RCC_HCLK_DIV1;

  if (HAL_RCC_ClockConfig(&RCC_ClkInitStruct, FLASH_LATENCY_1) != HAL_OK)
  {
    Error_Handler();
  }
  PeriphClkInit.PeriphClockSelection = RCC_PERIPHCLK_USB;
  PeriphClkInit.UsbClockSelection = RCC_USBCLKSOURCE_HSI48;

  if (HAL_RCCEx_PeriphCLKConfig(&PeriphClkInit) != HAL_OK)
  {
    Error_Handler();
  }
}

/**
  * @brief SPI1 Initialization Function
  * @param None
  * @retval None
  */
static void MX_SPI1_Init(void)
{

  /* USER CODE BEGIN SPI1_Init 0 */

  /* USER CODE END SPI1_Init 0 */

  /* USER CODE BEGIN SPI1_Init 1 */

  /* USER CODE END SPI1_Init 1 */
  /* SPI1 parameter configuration*/
  hspi1.Instance = SPI1;
  hspi1.Init.Mode = SPI_MODE_MASTER;
  hspi1.Init.Direction = SPI_DIRECTION_2LINES;
  hspi1.Init.DataSize = SPI_DATASIZE_8BIT;
  hspi1.Init.CLKPolarity = SPI_POLARITY_LOW;
  hspi1.Init.CLKPhase = SPI_PHASE_1EDGE;
  hspi1.Init.NSS = SPI_NSS_SOFT;
  hspi1.Init.BaudRatePrescaler = SPI_BAUDRATEPRESCALER_64;
  hspi1.Init.FirstBit = SPI_FIRSTBIT_MSB;
  hspi1.Init.TIMode = SPI_TIMODE_DISABLE;
  hspi1.Init.CRCCalculation = SPI_CRCCALCULATION_DISABLE;
  hspi1.Init.CRCPolynomial = 7;
  hspi1.Init.CRCLength = SPI_CRC_LENGTH_DATASIZE;
  hspi1.Init.NSSPMode = SPI_NSS_PULSE_DISABLE;
  if (HAL_SPI_Init(&hspi1) != HAL_OK)
  {
    Error_Handler();
  }
  /* USER CODE BEGIN SPI1_Init 2 */

  /* USER CODE END SPI1_Init 2 */

}

/**
  * @brief TIM1 Initialization Function
  * @param None
  * @retval None
  */
static void MX_TIM1_Init(void)
{

  /* USER CODE BEGIN TIM1_Init 0 */

  /* USER CODE END TIM1_Init 0 */

  TIM_ClockConfigTypeDef sClockSourceConfig = {0};
  TIM_MasterConfigTypeDef sMasterConfig = {0};

  /* USER CODE BEGIN TIM1_Init 1 */

  /* USER CODE END TIM1_Init 1 */
  htim1.Instance = TIM1;
  htim1.Init.Prescaler = 48-1;
  htim1.Init.CounterMode = TIM_COUNTERMODE_UP;
  htim1.Init.Period = 0xFFFF - 1;
  htim1.Init.ClockDivision = TIM_CLOCKDIVISION_DIV1;
  htim1.Init.RepetitionCounter = 0;
  htim1.Init.AutoReloadPreload = TIM_AUTORELOAD_PRELOAD_DISABLE;
  if (HAL_TIM_Base_Init(&htim1) != HAL_OK)
  {
    Error_Handler();
  }
  sClockSourceConfig.ClockSource = TIM_CLOCKSOURCE_INTERNAL;
  if (HAL_TIM_ConfigClockSource(&htim1, &sClockSourceConfig) != HAL_OK)
  {
    Error_Handler();
  }
  sMasterConfig.MasterOutputTrigger = TIM_TRGO_RESET;
  sMasterConfig.MasterSlaveMode = TIM_MASTERSLAVEMODE_DISABLE;
  if (HAL_TIMEx_MasterConfigSynchronization(&htim1, &sMasterConfig) != HAL_OK)
  {
    Error_Handler();
  }
  /* USER CODE BEGIN TIM1_Init 2 */

  /* USER CODE END TIM1_Init 2 */

}

/**
  * @brief TIM2 Initialization Function
  * @param None
  * @retval None
  */
static void MX_TIM2_Init(void)
{

  /* USER CODE BEGIN TIM2_Init 0 */

  /* USER CODE END TIM2_Init 0 */

  TIM_ClockConfigTypeDef sClockSourceConfig = {0};
  TIM_MasterConfigTypeDef sMasterConfig = {0};
  TIM_OC_InitTypeDef sConfigOC = {0};

  /* USER CODE BEGIN TIM2_Init 1 */

  /* USER CODE END TIM2_Init 1 */
  htim2.Instance = TIM2;
  htim2.Init.Prescaler = 0;
  htim2.Init.CounterMode = TIM_COUNTERMODE_UP;
  htim2.Init.Period = 1263-1;
  htim2.Init.ClockDivision = TIM_CLOCKDIVISION_DIV1;
  htim2.Init.AutoReloadPreload = TIM_AUTORELOAD_PRELOAD_DISABLE;
  if (HAL_TIM_Base_Init(&htim2) != HAL_OK)
  {
    Error_Handler();
  }
  sClockSourceConfig.ClockSource = TIM_CLOCKSOURCE_INTERNAL;
  if (HAL_TIM_ConfigClockSource(&htim2, &sClockSourceConfig) != HAL_OK)
  {
    Error_Handler();
  }
  if (HAL_TIM_PWM_Init(&htim2) != HAL_OK)
  {
    Error_Handler();
  }
  sMasterConfig.MasterOutputTrigger = TIM_TRGO_RESET;
  sMasterConfig.MasterSlaveMode = TIM_MASTERSLAVEMODE_DISABLE;
  if (HAL_TIMEx_MasterConfigSynchronization(&htim2, &sMasterConfig) != HAL_OK)
  {
    Error_Handler();
  }
  sConfigOC.OCMode = TIM_OCMODE_PWM1;
  sConfigOC.Pulse = (1263-1)/2;
  sConfigOC.OCPolarity = TIM_OCPOLARITY_HIGH;
  sConfigOC.OCFastMode = TIM_OCFAST_DISABLE;
  if (HAL_TIM_PWM_ConfigChannel(&htim2, &sConfigOC, TIM_CHANNEL_3) != HAL_OK)
  {
    Error_Handler();
  }
  /* USER CODE BEGIN TIM2_Init 2 */
  // Configure Channel 1 (PA0)
  if (HAL_TIM_PWM_ConfigChannel(&htim2, &sConfigOC, TIM_CHANNEL_1) != HAL_OK)
  {
    Error_Handler();
  }

  // Configure Channel 2 (PA1)
  if (HAL_TIM_PWM_ConfigChannel(&htim2, &sConfigOC, TIM_CHANNEL_2) != HAL_OK)
  {
    Error_Handler();
  }

  // Configure Channel 3 (PA2)
  if (HAL_TIM_PWM_ConfigChannel(&htim2, &sConfigOC, TIM_CHANNEL_3) != HAL_OK)
  {
    Error_Handler();
  }

  // Configure Channel 4 (PA3)
  if (HAL_TIM_PWM_ConfigChannel(&htim2, &sConfigOC, TIM_CHANNEL_4) != HAL_OK)
  {
    Error_Handler();
  }
  /* USER CODE END TIM2_Init 2 */
  HAL_TIM_MspPostInit(&htim2);

}

/**
  * @brief TIM3 Initialization Function
  * @param None
  * @retval None
  */
static void MX_TIM3_Init(void)
{

  /* USER CODE BEGIN TIM3_Init 0 */

  /* USER CODE END TIM3_Init 0 */

  TIM_ClockConfigTypeDef sClockSourceConfig = {0};
  TIM_MasterConfigTypeDef sMasterConfig = {0};

  /* USER CODE BEGIN TIM3_Init 1 */

  /* USER CODE END TIM3_Init 1 */
  htim3.Instance = TIM3;
  htim3.Init.Prescaler = 0;
  htim3.Init.CounterMode = TIM_COUNTERMODE_UP;
  htim3.Init.Period = 240-1;
  htim3.Init.ClockDivision = TIM_CLOCKDIVISION_DIV1;
  htim3.Init.AutoReloadPreload = TIM_AUTORELOAD_PRELOAD_DISABLE;
  if (HAL_TIM_Base_Init(&htim3) != HAL_OK)
  {
    Error_Handler();
  }
  sClockSourceConfig.ClockSource = TIM_CLOCKSOURCE_INTERNAL;
  if (HAL_TIM_ConfigClockSource(&htim3, &sClockSourceConfig) != HAL_OK)
  {
    Error_Handler();
  }
  sMasterConfig.MasterOutputTrigger = TIM_TRGO_RESET;
  sMasterConfig.MasterSlaveMode = TIM_MASTERSLAVEMODE_DISABLE;
  if (HAL_TIMEx_MasterConfigSynchronization(&htim3, &sMasterConfig) != HAL_OK)
  {
    Error_Handler();
  }
  /* USER CODE BEGIN TIM3_Init 2 */

  /* USER CODE END TIM3_Init 2 */

}

/**
  * @brief GPIO Initialization Function
  * @param None
  * @retval None
  */
static void MX_GPIO_Init(void)
{
  GPIO_InitTypeDef GPIO_InitStruct = {0};
/* USER CODE BEGIN MX_GPIO_Init_1 */
  // VCTL (antenna switch): PB0 low selects the 433 MHz antenna path.
/* USER CODE END MX_GPIO_Init_1 */

  /* GPIO Ports Clock Enable */
  __HAL_RCC_GPIOA_CLK_ENABLE();
  __HAL_RCC_GPIOB_CLK_ENABLE();

  /* USER CODE BEGIN MX_GPIO_Init_1b */
  // Drive VCTL low as early as possible (before configuring the pin) to avoid glitches.
  HAL_GPIO_WritePin(GPIOB, GPIO_PIN_0, GPIO_PIN_RESET);
  /* USER CODE END MX_GPIO_Init_1b */

  /*Configure GPIO pin Output Level */
  HAL_GPIO_WritePin(NSS_RFID_GPIO_Port, NSS_RFID_Pin, GPIO_PIN_SET);

  /*Configure GPIO pin : IR_RX_Pin */
  GPIO_InitStruct.Pin = IR_RX_Pin;
  GPIO_InitStruct.Mode = GPIO_MODE_INPUT;
  GPIO_InitStruct.Pull = GPIO_NOPULL;
  HAL_GPIO_Init(IR_RX_GPIO_Port, &GPIO_InitStruct);

  /*Configure GPIO pin : NSS_RFID_Pin */
  GPIO_InitStruct.Pin = NSS_RFID_Pin;
  GPIO_InitStruct.Mode = GPIO_MODE_OUTPUT_PP;
  GPIO_InitStruct.Pull = GPIO_NOPULL;
  GPIO_InitStruct.Speed = GPIO_SPEED_FREQ_HIGH;
  HAL_GPIO_Init(NSS_RFID_GPIO_Port, &GPIO_InitStruct);

/* USER CODE BEGIN MX_GPIO_Init_2 */
  /*Configure GPIO pin : PB0 (VCTL) */
  GPIO_InitStruct.Pin = GPIO_PIN_0;
  GPIO_InitStruct.Mode = GPIO_MODE_OUTPUT_PP;
  GPIO_InitStruct.Pull = GPIO_NOPULL;
  GPIO_InitStruct.Speed = GPIO_SPEED_FREQ_LOW;
  HAL_GPIO_Init(GPIOB, &GPIO_InitStruct);

  // PA14 is SWCLK after reset, with a pull-down: that would select a CN1 header module (an nRF24's CSN or an RC522's
  // NSS on CN1-4) and let it drive MISO under the CC1101. A pull-up instead keeps it deselected; SWD still works.
  GPIOA->PUPDR = (GPIOA->PUPDR & ~GPIO_PUPDR_PUPDR14) | GPIO_PUPDR_PUPDR14_0;
/* USER CODE END MX_GPIO_Init_2 */
}

/* USER CODE BEGIN 4 */

/* USER CODE END 4 */

/**
  * @brief  This function is executed in case of error occurrence.
  * @retval None
  */
void Error_Handler(void)
{
  /* USER CODE BEGIN Error_Handler_Debug */
  /* User can add his own implementation to report the HAL error return state */
  __disable_irq();
  while (1)
  {
  }
  /* USER CODE END Error_Handler_Debug */
}

#ifdef  USE_FULL_ASSERT
/**
  * @brief  Reports the name of the source file and the source line number
  *         where the assert_param error has occurred.
  * @param  file: pointer to the source file name
  * @param  line: assert_param error line source number
  * @retval None
  */
void assert_failed(uint8_t *file, uint32_t line)
{
  /* USER CODE BEGIN 6 */
  /* User can add his own implementation to report the file name and line number,
     ex: printf("Wrong parameters value: file %s on line %d\r\n", file, line) */
  /* USER CODE END 6 */
}
#endif /* USE_FULL_ASSERT */
