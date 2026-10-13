/* Fault handlers: blink the LED fast so a crash is visible. */
#include "stm32f4xx.h"
static void crash(void)
{
  RCC->AHB1ENR |= RCC_AHB1ENR_GPIOCEN;
  GPIOC->MODER = (GPIOC->MODER & ~(3U << 26)) | (1U << 26);
  for (;;) { GPIOC->ODR ^= (1U << 13); for (volatile uint32_t i = 0; i < 300000U; i++) { } }
}
void NMI_Handler(void) { crash(); }
void HardFault_Handler(void) { crash(); }
void MemManage_Handler(void) { crash(); }
void BusFault_Handler(void) { crash(); }
void UsageFault_Handler(void) { crash(); }
