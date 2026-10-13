/*
 * Compatibility shim: lets the shared EMWaver RC522 driver (emw_mfrc522.c, copied verbatim from the
 * F042 product firmware) build on the Black Pill F411. The driver was written against ST HAL SPI/GPIO
 * calls; here they are tiny register-level versions (hal_compat.c). Only what the driver uses.
 */
#ifndef COMPAT_MAIN_H
#define COMPAT_MAIN_H
#include <stdint.h>
#include <stdbool.h>
#include "stm32f4xx.h"
#include "stm32f4xx_hal.h"

#define GPIO_PIN_0  ((uint16_t)0x0001)
#define GPIO_PIN_1  ((uint16_t)0x0002)
#define GPIO_PIN_2  ((uint16_t)0x0004)
#define GPIO_PIN_3  ((uint16_t)0x0008)
#define GPIO_PIN_4  ((uint16_t)0x0010)
#define GPIO_PIN_5  ((uint16_t)0x0020)
#define GPIO_PIN_6  ((uint16_t)0x0040)
#define GPIO_PIN_7  ((uint16_t)0x0080)

typedef enum { GPIO_PIN_RESET = 0, GPIO_PIN_SET = 1 } GPIO_PinState;

#define GPIO_MODE_INPUT      0U
#define GPIO_MODE_OUTPUT_PP  1U
#define GPIO_NOPULL          0U
#define GPIO_SPEED_FREQ_HIGH 2U

typedef struct { uint32_t Pin, Mode, Pull, Speed, Alternate; } GPIO_InitTypeDef;

typedef struct { SPI_TypeDef *Instance; } SPI_HandleTypeDef;

#define __HAL_RCC_GPIOA_CLK_ENABLE() do { RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN; (void)RCC->AHB1ENR; } while (0)

void HAL_GPIO_Init(GPIO_TypeDef *port, GPIO_InitTypeDef *init);
void HAL_GPIO_WritePin(GPIO_TypeDef *port, uint16_t pin, GPIO_PinState state);
HAL_StatusTypeDef HAL_SPI_Transmit(SPI_HandleTypeDef *h, uint8_t *tx, uint16_t n, uint32_t timeout);
HAL_StatusTypeDef HAL_SPI_TransmitReceive(SPI_HandleTypeDef *h, uint8_t *tx, uint8_t *rx, uint16_t n, uint32_t timeout);

/* not part of HAL: bring up SPI1 on PA5/PA6/PA7 (call before mfrc522_init) */
void rc522_spi_init(void);
#endif
