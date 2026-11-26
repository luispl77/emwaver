#!/bin/sh
# Fetches the ST sources this firmware builds against into vendor/, pinned to the versions the product firmware
# (stm/emwaver-firmware/Drivers) carries, pruned to what the Makefile uses:
#   cmsis_device_f0       v2.3.7   (__STM32F0_DEVICE_VERSION 2.3.7)
#   stm32f0xx_hal_driver  v1.7.7   (__STM32F0xx_HAL_VERSION 1.7.7)
#   cmsis_core            v5.4.0_cm0 (core_cm0.h V5.0.5, cmsis_version.h 5.1)
# The USB device library is not fetched: Middlewares/ in this folder is ST's, as CubeMX generated it for this board.
# vendor/ is never committed or saved into a template: `make` runs this when vendor/ is missing.
set -eu
cd "$(dirname "$0")"
rm -rf vendor && mkdir vendor && cd vendor
get() { # repo tag dir [sparse paths...]
  repo=$1 tag=$2 dir=$3; shift 3
  git -c advice.detachedHead=false clone -q --depth 1 --branch "$tag" --filter=blob:none --sparse "https://github.com/STMicroelectronics/$repo" "$dir"
  git -C "$dir" sparse-checkout set --no-cone "$@" '/LICENSE*'
  rm -rf "$dir/.git"
}
get cmsis_device_f0 v2.3.7 cmsis_device_f0 /Include/stm32f0xx.h /Include/stm32f042x6.h /Include/system_stm32f0xx.h
get cmsis_core v5.4.0_cm0 cmsis_core '/Core/Include/*.h'
get stm32f0xx_hal_driver v1.7.7 stm32f0xx_hal_driver /Inc/ \
  /Src/stm32f0xx_hal.c /Src/stm32f0xx_hal_cortex.c /Src/stm32f0xx_hal_dma.c /Src/stm32f0xx_hal_exti.c \
  /Src/stm32f0xx_hal_flash.c /Src/stm32f0xx_hal_flash_ex.c /Src/stm32f0xx_hal_gpio.c /Src/stm32f0xx_hal_pcd.c \
  /Src/stm32f0xx_hal_pcd_ex.c /Src/stm32f0xx_hal_pwr.c /Src/stm32f0xx_hal_pwr_ex.c /Src/stm32f0xx_hal_rcc.c \
  /Src/stm32f0xx_hal_rcc_ex.c /Src/stm32f0xx_hal_spi.c /Src/stm32f0xx_hal_spi_ex.c /Src/stm32f0xx_hal_tim.c \
  /Src/stm32f0xx_hal_tim_ex.c /Src/stm32f0xx_ll_usb.c
echo "vendor/ ready: $(find . -type f | wc -l) files"
