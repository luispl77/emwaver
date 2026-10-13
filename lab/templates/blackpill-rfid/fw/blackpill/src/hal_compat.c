/* Register-level stand-ins for the HAL calls emw_mfrc522.c makes. See compat/main.h. */
#include "main.h"

SPI_HandleTypeDef hspi1 = { SPI1 };

void HAL_GPIO_WritePin(GPIO_TypeDef *port, uint16_t pin, GPIO_PinState state)
{
  port->BSRR = state == GPIO_PIN_SET ? (uint32_t)pin : ((uint32_t)pin << 16);
}

void HAL_GPIO_Init(GPIO_TypeDef *port, GPIO_InitTypeDef *init)
{
  for (uint32_t i = 0; i < 16; i++) {
    if (!(init->Pin & (1U << i))) continue;
    uint32_t mode = init->Mode == GPIO_MODE_OUTPUT_PP ? 1U : 0U;
    port->MODER   = (port->MODER   & ~(3U << (2 * i))) | (mode << (2 * i));
    port->OTYPER &= ~(1U << i);
    port->OSPEEDR = (port->OSPEEDR & ~(3U << (2 * i))) | (init->Speed << (2 * i));
    port->PUPDR  &= ~(3U << (2 * i));
  }
}

void rc522_spi_init(void)
{
  RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN;
  RCC->APB2ENR |= RCC_APB2ENR_SPI1EN;
  (void)RCC->APB2ENR;
  /* PA5 SCK, PA6 MISO, PA7 MOSI -> AF5, very high speed */
  GPIOA->MODER   = (GPIOA->MODER & ~((3U << 10) | (3U << 12) | (3U << 14))) | (2U << 10) | (2U << 12) | (2U << 14);
  GPIOA->OSPEEDR |= (3U << 10) | (3U << 12) | (3U << 14);
  GPIOA->PUPDR   &= ~((3U << 10) | (3U << 12) | (3U << 14));
  GPIOA->AFR[0]   = (GPIOA->AFR[0] & ~((0xFU << 20) | (0xFU << 24) | (0xFU << 28))) | (5U << 20) | (5U << 24) | (5U << 28);
  SPI1->CR1 = 0;
  /* master, software NSS (PA4 is a GPIO driven by the driver), mode 0, MSB first, 8 bit, fPCLK2/32 = 3 MHz */
  SPI1->CR1 = SPI_CR1_MSTR | SPI_CR1_SSM | SPI_CR1_SSI | (4U << SPI_CR1_BR_Pos);
  SPI1->CR1 |= SPI_CR1_SPE;
}

static HAL_StatusTypeDef xfer(SPI_HandleTypeDef *h, const uint8_t *tx, uint8_t *rx, uint16_t n, uint32_t timeout)
{
  SPI_TypeDef *s = h->Instance;
  uint32_t t0 = HAL_GetTick();
  for (uint16_t i = 0; i < n; i++) {
    while (!(s->SR & SPI_SR_TXE)) if (HAL_GetTick() - t0 > timeout) return HAL_TIMEOUT;
    *(volatile uint8_t *)&s->DR = tx[i];
    while (!(s->SR & SPI_SR_RXNE)) if (HAL_GetTick() - t0 > timeout) return HAL_TIMEOUT;
    uint8_t b = *(volatile uint8_t *)&s->DR;
    if (rx) rx[i] = b;
  }
  while (s->SR & SPI_SR_BSY) if (HAL_GetTick() - t0 > timeout) return HAL_TIMEOUT;
  return HAL_OK;
}

HAL_StatusTypeDef HAL_SPI_Transmit(SPI_HandleTypeDef *h, uint8_t *tx, uint16_t n, uint32_t timeout)
{ return xfer(h, tx, NULL, n, timeout); }

HAL_StatusTypeDef HAL_SPI_TransmitReceive(SPI_HandleTypeDef *h, uint8_t *tx, uint8_t *rx, uint16_t n, uint32_t timeout)
{ return xfer(h, tx, rx, n, timeout); }
