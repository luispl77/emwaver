#!/bin/sh
# Fetches the ST sources this firmware builds against into vendor/, pinned to tags, pruned to what the Makefile uses.
# vendor/ is never committed or saved into a template: run this once after copying the app, then `make`.
set -eu
cd "$(dirname "$0")"
rm -rf vendor && mkdir vendor && cd vendor
get() { # repo tag dir [sparse paths...]
  repo=$1 tag=$2 dir=$3; shift 3
  git -c advice.detachedHead=false clone -q --depth 1 --branch "$tag" --filter=blob:none --sparse "https://github.com/STMicroelectronics/$repo" "$dir"
  git -C "$dir" sparse-checkout set --no-cone "$@" /LICENSE.md
  rm -rf "$dir/.git"
}
get cmsis_device_f4 v2.6.9 cmsis_device_f4 /Include/stm32f4xx.h /Include/stm32f411xe.h /Include/system_stm32f4xx.h
get cmsis_core v5.9.0_20250520 cmsis_core '/Include/*.h'
get stm32f4xx_hal_driver v1.8.5 stm32f4xx_hal_driver /Inc/ /Src/stm32f4xx_hal_pcd.c /Src/stm32f4xx_hal_pcd_ex.c /Src/stm32f4xx_ll_usb.c
get STM32CubeF4 v1.28.3 STM32CubeF4 /Middlewares/ST/STM32_USB_Device_Library/Core/ /Middlewares/ST/STM32_USB_Device_Library/Class/CDC/
echo "vendor/ ready: $(find . -type f | wc -l) files"
