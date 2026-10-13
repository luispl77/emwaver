/*
 * EMWaver Lab - Black Pill F411 bring-up firmware.
 *  - 96 MHz from the 25 MHz crystal, USB 48 MHz
 *  - PC13 LED blinks (active low)
 *  - USB CDC serial: prints a tick line every second, answers a few commands
 *  - "dfu" command reboots into the ROM DFU bootloader (no BOOT0 needed)
 */
#include <stdio.h>
#include <string.h>
#include "stm32f4xx.h"
#include "stm32f4xx_hal.h"
#include "usbd_core.h"
#include "usbd_cdc.h"
#include "usbd_desc.h"
#include "usbd_cdc_if.h"
#include "emw_link.h"

#define FW_VERSION "bp411-0.2"
#define DFU_MAGIC  0xDF11B007U

/* survives a software reset: the linker script keeps .noinit out of .bss */
static volatile uint32_t dfu_magic __attribute__((section(".noinit")));

USBD_HandleTypeDef hUsbDevice;

static volatile uint32_t ms_ticks;
uint32_t HAL_GetTick(void) { return ms_ticks; }
void HAL_Delay(uint32_t d) { uint32_t t = ms_ticks; while ((ms_ticks - t) < d) { } }
uint32_t HAL_RCC_GetHCLKFreq(void) { return SystemCoreClock; }
void SysTick_Handler(void) { ms_ticks++; }
extern PCD_HandleTypeDef hpcd_USB_OTG_FS;
void OTG_FS_IRQHandler(void) { HAL_PCD_IRQHandler(&hpcd_USB_OTG_FS); }

#define LED_ON()   (GPIOC->BSRR = (1U << (13 + 16)))   /* active low */
#define LED_OFF()  (GPIOC->BSRR = (1U << 13))
#define LED_TOGGLE() (GPIOC->ODR ^= (1U << 13))

/* Called first thing after reset: if the app asked for the bootloader, go there. */
static void jump_to_dfu_if_requested(void)
{
  if (dfu_magic != DFU_MAGIC) return;
  dfu_magic = 0;
  RCC->APB2ENR |= RCC_APB2ENR_SYSCFGEN;
  (void)RCC->APB2ENR;
  SYSCFG->MEMRMP = 1U;                      /* system flash at 0x00000000 */
  SCB->VTOR = 0x1FFF0000U;
  uint32_t sp = *(volatile uint32_t *)0x1FFF0000U;
  uint32_t pc = *(volatile uint32_t *)0x1FFF0004U;
  __set_MSP(sp);
  ((void (*)(void))pc)();
  for (;;) { }
}

void app_reboot_to_dfu(void)
{
  dfu_magic = DFU_MAGIC;
  USBD_Stop(&hUsbDevice);                   /* drop the D+ pull-up so the host sees a clean disconnect */
  HAL_Delay(50);
  __disable_irq();
  NVIC_SystemReset();
}

/* returns 1 when HSE + PLL are up (96 MHz), 0 if the crystal never started */
static int clock_init(void)
{
  RCC->CR |= RCC_CR_HSEON;
  uint32_t n = 0;
  while (!(RCC->CR & RCC_CR_HSERDY)) { if (++n > 2000000U) return 0; }

  RCC->APB1ENR |= RCC_APB1ENR_PWREN;
  (void)RCC->APB1ENR;
  PWR->CR |= PWR_CR_VOS;                    /* scale 1 */
  FLASH->ACR = FLASH_ACR_LATENCY_3WS | FLASH_ACR_PRFTEN | FLASH_ACR_ICEN | FLASH_ACR_DCEN;

  /* VCO in 25/25 = 1 MHz, VCO 192 MHz, SYSCLK = /2 = 96 MHz, USB = /4 = 48 MHz */
  RCC->PLLCFGR = (25U << RCC_PLLCFGR_PLLM_Pos) | (192U << RCC_PLLCFGR_PLLN_Pos) |
                 (0U << RCC_PLLCFGR_PLLP_Pos) | RCC_PLLCFGR_PLLSRC_HSE | (4U << RCC_PLLCFGR_PLLQ_Pos);
  RCC->CFGR = (RCC->CFGR & ~(RCC_CFGR_HPRE | RCC_CFGR_PPRE1 | RCC_CFGR_PPRE2)) | RCC_CFGR_PPRE1_DIV2;
  RCC->CR |= RCC_CR_PLLON;
  n = 0;
  while (!(RCC->CR & RCC_CR_PLLRDY)) { if (++n > 2000000U) return 0; }
  RCC->CFGR = (RCC->CFGR & ~RCC_CFGR_SW) | RCC_CFGR_SW_PLL;
  n = 0;
  while ((RCC->CFGR & RCC_CFGR_SWS) != RCC_CFGR_SWS_PLL) { if (++n > 2000000U) return 0; }
  SystemCoreClockUpdate();
  return 1;
}

static void led_init(void)
{
  RCC->AHB1ENR |= RCC_AHB1ENR_GPIOCEN;
  (void)RCC->AHB1ENR;
  GPIOC->MODER = (GPIOC->MODER & ~(3U << 26)) | (1U << 26);
  LED_OFF();
}

static char line[64];
static uint32_t linelen;
static uint32_t tick_count;

static void say(const char *fmt, uint32_t a, uint32_t b)
{
  char buf[96];
  int n = snprintf(buf, sizeof buf, fmt, (unsigned long)a, (unsigned long)b);
  if (n > 0) cdc_write(buf, (uint32_t)(n < (int)sizeof buf ? n : (int)sizeof buf - 1));
}

static void run_command(const char *c)
{
  if (!strcmp(c, "ping")) cdc_puts("pong\r\n");
  else if (!strcmp(c, "info"))
    say("fw " FW_VERSION " sysclk=%lu Hz uptime=%lu ms\r\n", SystemCoreClock, HAL_GetTick());
  else if (!strcmp(c, "dfu")) { cdc_puts("rebooting to DFU\r\n"); cdc_pump(); HAL_Delay(100); app_reboot_to_dfu(); }
  else if (!strcmp(c, "rfid")) emw_link_text_rfid();
  else if (!strcmp(c, "scan")) emw_link_text_scan();
  else if (!strcmp(c, "help")) cdc_puts("commands: ping info rfid scan dfu help (binary EMWaver frames: 0xA5 0x5A + 36 bytes)\r\n");
  else if (c[0]) cdc_puts("unknown command (try help)\r\n");
}

static void poll_rx(void)
{
  int c;
  while ((c = cdc_read()) >= 0) {
    if (emw_link_byte((uint8_t)c, HAL_GetTick())) continue;     /* part of a binary packet */
    if (c == '\r' || c == '\n') { line[linelen] = 0; run_command(line); linelen = 0; }
    else if (linelen < sizeof line - 1) line[linelen++] = (char)c;
  }
}

int main(void)
{
  jump_to_dfu_if_requested();               /* before touching clocks or peripherals */

  led_init();
  if (!clock_init()) {                      /* no crystal: fast blink forever, USB cannot work */
    for (;;) { LED_TOGGLE(); for (volatile uint32_t i = 0; i < 400000U; i++) { } }
  }
  SysTick_Config(SystemCoreClock / 1000U);
  NVIC_SetPriority(SysTick_IRQn, 0);

  USBD_Init(&hUsbDevice, &FS_Desc, DEVICE_FS);
  USBD_RegisterClass(&hUsbDevice, &USBD_CDC);
  USBD_CDC_RegisterInterface(&hUsbDevice, &USBD_Interface_fops_FS);
  USBD_Start(&hUsbDevice);

  emw_link_init();                          /* SPI1 + RC522 probe (PA3 RST, PA4 SS, PA5-7 SPI) */
  uint32_t t_led = 0, t_msg = 0;
  int was_dtr = 0;
  for (;;) {
    uint32_t now = HAL_GetTick();
    if (now - t_led >= 250U) { t_led = now; LED_TOGGLE(); }       /* 2 Hz blink */
    int d = cdc_dtr();
    if (d && !was_dtr) say("EMWaver Lab Black Pill " FW_VERSION " ready, sysclk=%lu Hz\r\n", SystemCoreClock, 0);
    was_dtr = d;
    emw_link_tick(now);
    if (now - t_msg >= 1000U && !emw_link_active()) {   /* tick lines stop once a host speaks frames */
      t_msg = now;
      say("tick %lu uptime=%lu ms\r\n", ++tick_count, now);
    }
    poll_rx();
    cdc_pump();
  }
}
