/* USB device low-level glue: ST USB device library <-> HAL PCD (OTG_FS, Black Pill F411). */
#include "stm32f4xx.h"
#include "stm32f4xx_hal.h"
#include "usbd_core.h"
#include "usbd_cdc.h"

PCD_HandleTypeDef hpcd_USB_OTG_FS;

/* ---- HAL PCD MSP: clocks, pins, interrupt (registers, no HAL GPIO) ---- */
void HAL_PCD_MspInit(PCD_HandleTypeDef *hpcd)
{
  if (hpcd->Instance != USB_OTG_FS) return;
  RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN;
  (void)RCC->AHB1ENR;
  /* PA11 = DM, PA12 = DP : alternate function 10, very high speed, no pull */
  GPIOA->MODER   = (GPIOA->MODER & ~((3U << 22) | (3U << 24))) | (2U << 22) | (2U << 24);
  GPIOA->OSPEEDR |= (3U << 22) | (3U << 24);
  GPIOA->PUPDR   &= ~((3U << 22) | (3U << 24));
  GPIOA->OTYPER  &= ~((1U << 11) | (1U << 12));
  GPIOA->AFR[1]  = (GPIOA->AFR[1] & ~((0xFU << 12) | (0xFU << 16))) | (10U << 12) | (10U << 16);
  RCC->AHB2ENR |= RCC_AHB2ENR_OTGFSEN;
  (void)RCC->AHB2ENR;
  NVIC_SetPriority(OTG_FS_IRQn, 1);
  NVIC_EnableIRQ(OTG_FS_IRQn);
}

void HAL_PCD_MspDeInit(PCD_HandleTypeDef *hpcd)
{
  if (hpcd->Instance != USB_OTG_FS) return;
  RCC->AHB2ENR &= ~RCC_AHB2ENR_OTGFSEN;
  NVIC_DisableIRQ(OTG_FS_IRQn);
}

/* ---- PCD callbacks -> USB device library ---- */
void HAL_PCD_SetupStageCallback(PCD_HandleTypeDef *hpcd)
{ USBD_LL_SetupStage((USBD_HandleTypeDef *)hpcd->pData, (uint8_t *)hpcd->Setup); }

void HAL_PCD_DataOutStageCallback(PCD_HandleTypeDef *hpcd, uint8_t epnum)
{ USBD_LL_DataOutStage((USBD_HandleTypeDef *)hpcd->pData, epnum, hpcd->OUT_ep[epnum].xfer_buff); }

void HAL_PCD_DataInStageCallback(PCD_HandleTypeDef *hpcd, uint8_t epnum)
{ USBD_LL_DataInStage((USBD_HandleTypeDef *)hpcd->pData, epnum, hpcd->IN_ep[epnum].xfer_buff); }

void HAL_PCD_SOFCallback(PCD_HandleTypeDef *hpcd)
{ USBD_LL_SOF((USBD_HandleTypeDef *)hpcd->pData); }

void HAL_PCD_ResetCallback(PCD_HandleTypeDef *hpcd)
{
  USBD_LL_SetSpeed((USBD_HandleTypeDef *)hpcd->pData, USBD_SPEED_FULL);
  USBD_LL_Reset((USBD_HandleTypeDef *)hpcd->pData);
}

void HAL_PCD_SuspendCallback(PCD_HandleTypeDef *hpcd)
{ USBD_LL_Suspend((USBD_HandleTypeDef *)hpcd->pData); }

void HAL_PCD_ResumeCallback(PCD_HandleTypeDef *hpcd)
{ USBD_LL_Resume((USBD_HandleTypeDef *)hpcd->pData); }

void HAL_PCD_ISOOUTIncompleteCallback(PCD_HandleTypeDef *hpcd, uint8_t epnum)
{ USBD_LL_IsoOUTIncomplete((USBD_HandleTypeDef *)hpcd->pData, epnum); }

void HAL_PCD_ISOINIncompleteCallback(PCD_HandleTypeDef *hpcd, uint8_t epnum)
{ USBD_LL_IsoINIncomplete((USBD_HandleTypeDef *)hpcd->pData, epnum); }

void HAL_PCD_ConnectCallback(PCD_HandleTypeDef *hpcd)
{ USBD_LL_DevConnected((USBD_HandleTypeDef *)hpcd->pData); }

void HAL_PCD_DisconnectCallback(PCD_HandleTypeDef *hpcd)
{ USBD_LL_DevDisconnected((USBD_HandleTypeDef *)hpcd->pData); }

/* ---- USBD_LL_* ---- */
USBD_StatusTypeDef USBD_LL_Init(USBD_HandleTypeDef *pdev)
{
  hpcd_USB_OTG_FS.pData = pdev;
  pdev->pData = &hpcd_USB_OTG_FS;

  hpcd_USB_OTG_FS.Instance = USB_OTG_FS;
  hpcd_USB_OTG_FS.Init.dev_endpoints = 4;
  hpcd_USB_OTG_FS.Init.speed = PCD_SPEED_FULL;
  hpcd_USB_OTG_FS.Init.dma_enable = DISABLE;
  hpcd_USB_OTG_FS.Init.phy_itface = PCD_PHY_EMBEDDED;
  hpcd_USB_OTG_FS.Init.Sof_enable = DISABLE;
  hpcd_USB_OTG_FS.Init.low_power_enable = DISABLE;
  hpcd_USB_OTG_FS.Init.lpm_enable = DISABLE;
  hpcd_USB_OTG_FS.Init.vbus_sensing_enable = DISABLE; /* PA9 not used: always "VBUS present" */
  hpcd_USB_OTG_FS.Init.use_dedicated_ep1 = DISABLE;
  if (HAL_PCD_Init(&hpcd_USB_OTG_FS) != HAL_OK) return USBD_FAIL;

  /* 320 words of FIFO RAM: RX 128, EP0 TX 64, EP1 (CDC data) 96, EP2 (CDC notify) 32 */
  HAL_PCDEx_SetRxFiFo(&hpcd_USB_OTG_FS, 0x80);
  HAL_PCDEx_SetTxFiFo(&hpcd_USB_OTG_FS, 0, 0x40);
  HAL_PCDEx_SetTxFiFo(&hpcd_USB_OTG_FS, 1, 0x60);
  HAL_PCDEx_SetTxFiFo(&hpcd_USB_OTG_FS, 2, 0x20);
  return USBD_OK;
}

USBD_StatusTypeDef USBD_LL_DeInit(USBD_HandleTypeDef *pdev)
{ return HAL_PCD_DeInit((PCD_HandleTypeDef *)pdev->pData) == HAL_OK ? USBD_OK : USBD_FAIL; }

USBD_StatusTypeDef USBD_LL_Start(USBD_HandleTypeDef *pdev)
{ return HAL_PCD_Start((PCD_HandleTypeDef *)pdev->pData) == HAL_OK ? USBD_OK : USBD_FAIL; }

USBD_StatusTypeDef USBD_LL_Stop(USBD_HandleTypeDef *pdev)
{ return HAL_PCD_Stop((PCD_HandleTypeDef *)pdev->pData) == HAL_OK ? USBD_OK : USBD_FAIL; }

USBD_StatusTypeDef USBD_LL_OpenEP(USBD_HandleTypeDef *pdev, uint8_t ep_addr, uint8_t ep_type, uint16_t ep_mps)
{ return HAL_PCD_EP_Open((PCD_HandleTypeDef *)pdev->pData, ep_addr, ep_mps, ep_type) == HAL_OK ? USBD_OK : USBD_FAIL; }

USBD_StatusTypeDef USBD_LL_CloseEP(USBD_HandleTypeDef *pdev, uint8_t ep_addr)
{ return HAL_PCD_EP_Close((PCD_HandleTypeDef *)pdev->pData, ep_addr) == HAL_OK ? USBD_OK : USBD_FAIL; }

USBD_StatusTypeDef USBD_LL_FlushEP(USBD_HandleTypeDef *pdev, uint8_t ep_addr)
{ return HAL_PCD_EP_Flush((PCD_HandleTypeDef *)pdev->pData, ep_addr) == HAL_OK ? USBD_OK : USBD_FAIL; }

USBD_StatusTypeDef USBD_LL_StallEP(USBD_HandleTypeDef *pdev, uint8_t ep_addr)
{ return HAL_PCD_EP_SetStall((PCD_HandleTypeDef *)pdev->pData, ep_addr) == HAL_OK ? USBD_OK : USBD_FAIL; }

USBD_StatusTypeDef USBD_LL_ClearStallEP(USBD_HandleTypeDef *pdev, uint8_t ep_addr)
{ return HAL_PCD_EP_ClrStall((PCD_HandleTypeDef *)pdev->pData, ep_addr) == HAL_OK ? USBD_OK : USBD_FAIL; }

uint8_t USBD_LL_IsStallEP(USBD_HandleTypeDef *pdev, uint8_t ep_addr)
{
  PCD_HandleTypeDef *h = (PCD_HandleTypeDef *)pdev->pData;
  return (ep_addr & 0x80U) ? h->IN_ep[ep_addr & 0x7FU].is_stall : h->OUT_ep[ep_addr & 0x7FU].is_stall;
}

USBD_StatusTypeDef USBD_LL_SetUSBAddress(USBD_HandleTypeDef *pdev, uint8_t dev_addr)
{ return HAL_PCD_SetAddress((PCD_HandleTypeDef *)pdev->pData, dev_addr) == HAL_OK ? USBD_OK : USBD_FAIL; }

USBD_StatusTypeDef USBD_LL_Transmit(USBD_HandleTypeDef *pdev, uint8_t ep_addr, uint8_t *pbuf, uint32_t size)
{ return HAL_PCD_EP_Transmit((PCD_HandleTypeDef *)pdev->pData, ep_addr, pbuf, size) == HAL_OK ? USBD_OK : USBD_FAIL; }

USBD_StatusTypeDef USBD_LL_PrepareReceive(USBD_HandleTypeDef *pdev, uint8_t ep_addr, uint8_t *pbuf, uint32_t size)
{ return HAL_PCD_EP_Receive((PCD_HandleTypeDef *)pdev->pData, ep_addr, pbuf, size) == HAL_OK ? USBD_OK : USBD_FAIL; }

uint32_t USBD_LL_GetRxDataSize(USBD_HandleTypeDef *pdev, uint8_t ep_addr)
{ return HAL_PCD_EP_GetRxCount((PCD_HandleTypeDef *)pdev->pData, ep_addr); }

void *USBD_static_malloc(uint32_t size)
{
  static uint32_t mem[(sizeof(USBD_CDC_HandleTypeDef) / 4U) + 1U];
  (void)size;
  return mem;
}

void USBD_static_free(void *p) { (void)p; }

void USBD_LL_Delay(uint32_t Delay) { HAL_Delay(Delay); }
