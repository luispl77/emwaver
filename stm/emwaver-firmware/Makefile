# Portable build for the EMWaver STM32F042G6U6 firmware.
#
# The STM32CubeIDE-generated Debug/ and Release/ makefiles hardcode absolute
# macOS paths and are incomplete in git (no USB_DEVICE/Target subdir.mk), so
# this is the build the repo and CI actually use.
#
#   make            -> build/emwaver-firmware.elf + .bin + .hex, then print size
#   make size       -> flash/RAM budget against the 32 KB / 6 KB part
#   make clean

TARGET  := emwaver-firmware
BUILD   := build

PREFIX  := arm-none-eabi-
CC      := $(PREFIX)gcc
OBJCOPY := $(PREFIX)objcopy
SIZE    := $(PREFIX)size

LDSCRIPT := STM32F042G6UX_FLASH.ld

C_SOURCES := \
  Core/Src/main.c \
  Core/Src/emw_cc1101.c \
  Core/Src/emw_cc1101_math.c \
  Core/Src/emw_mfrc522.c \
  Core/Src/stm32f0xx_hal_msp.c \
  Core/Src/stm32f0xx_it.c \
  Core/Src/syscalls.c \
  Core/Src/sysmem.c \
  Core/Src/system_stm32f0xx.c \
  Drivers/STM32F0xx_HAL_Driver/Src/stm32f0xx_hal.c \
  Drivers/STM32F0xx_HAL_Driver/Src/stm32f0xx_hal_cortex.c \
  Drivers/STM32F0xx_HAL_Driver/Src/stm32f0xx_hal_dma.c \
  Drivers/STM32F0xx_HAL_Driver/Src/stm32f0xx_hal_exti.c \
  Drivers/STM32F0xx_HAL_Driver/Src/stm32f0xx_hal_flash.c \
  Drivers/STM32F0xx_HAL_Driver/Src/stm32f0xx_hal_flash_ex.c \
  Drivers/STM32F0xx_HAL_Driver/Src/stm32f0xx_hal_gpio.c \
  Drivers/STM32F0xx_HAL_Driver/Src/stm32f0xx_hal_pcd.c \
  Drivers/STM32F0xx_HAL_Driver/Src/stm32f0xx_hal_pcd_ex.c \
  Drivers/STM32F0xx_HAL_Driver/Src/stm32f0xx_hal_pwr.c \
  Drivers/STM32F0xx_HAL_Driver/Src/stm32f0xx_hal_pwr_ex.c \
  Drivers/STM32F0xx_HAL_Driver/Src/stm32f0xx_hal_rcc.c \
  Drivers/STM32F0xx_HAL_Driver/Src/stm32f0xx_hal_rcc_ex.c \
  Drivers/STM32F0xx_HAL_Driver/Src/stm32f0xx_hal_spi.c \
  Drivers/STM32F0xx_HAL_Driver/Src/stm32f0xx_hal_spi_ex.c \
  Drivers/STM32F0xx_HAL_Driver/Src/stm32f0xx_hal_tim.c \
  Drivers/STM32F0xx_HAL_Driver/Src/stm32f0xx_hal_tim_ex.c \
  Drivers/STM32F0xx_HAL_Driver/Src/stm32f0xx_ll_usb.c \
  Middlewares/ST/STM32_USB_Device_Library/Core/Src/usbd_core.c \
  Middlewares/ST/STM32_USB_Device_Library/Core/Src/usbd_ctlreq.c \
  Middlewares/ST/STM32_USB_Device_Library/Core/Src/usbd_ioreq.c \
  USB_DEVICE/App/usb_device.c \
  USB_DEVICE/App/usbd_desc.c \
  USB_DEVICE/App/usbd_midi.c \
  USB_DEVICE/App/usbd_midi_if.c \
  USB_DEVICE/Target/usbd_conf.c

ASM_SOURCES := Core/Startup/startup_stm32f042g6ux.s

INCLUDES := \
  -IUSB_DEVICE/App \
  -IUSB_DEVICE/Target \
  -ICore/Inc \
  -IDrivers/STM32F0xx_HAL_Driver/Inc \
  -IDrivers/STM32F0xx_HAL_Driver/Inc/Legacy \
  -IMiddlewares/ST/STM32_USB_Device_Library/Core/Inc \
  -IDrivers/CMSIS/Device/ST/STM32F0xx/Include \
  -IDrivers/CMSIS/Include

DEFS := -DUSE_HAL_DRIVER -DSTM32F042x6

MCU := -mcpu=cortex-m0 -mthumb -mfloat-abi=soft

CFLAGS := $(MCU) $(DEFS) $(INCLUDES) -std=gnu11 -Os \
  -ffunction-sections -fdata-sections -Wall \
  --specs=nano.specs -MMD -MP

LDFLAGS := $(MCU) -T$(LDSCRIPT) --specs=nosys.specs --specs=nano.specs \
  -Wl,-Map=$(BUILD)/$(TARGET).map -Wl,--gc-sections -static \
  -Wl,--start-group -lc -lm -Wl,--end-group

OBJECTS := $(addprefix $(BUILD)/,$(C_SOURCES:.c=.o)) \
           $(addprefix $(BUILD)/,$(ASM_SOURCES:.s=.o))

.PHONY: all size test clean

all: $(BUILD)/$(TARGET).bin $(BUILD)/$(TARGET).hex size

$(BUILD)/%.o: %.c
	@mkdir -p $(dir $@)
	$(CC) -c $(CFLAGS) $< -o $@

$(BUILD)/%.o: %.s
	@mkdir -p $(dir $@)
	$(CC) -c $(MCU) -x assembler-with-cpp $< -o $@

$(BUILD)/$(TARGET).elf: $(OBJECTS) $(LDSCRIPT)
	$(CC) $(OBJECTS) $(LDFLAGS) -o $@

$(BUILD)/$(TARGET).bin: $(BUILD)/$(TARGET).elf
	$(OBJCOPY) -O binary $< $@

$(BUILD)/$(TARGET).hex: $(BUILD)/$(TARGET).elf
	$(OBJCOPY) -O ihex $< $@

# STM32F042G6U6: 32 KB flash, 6 KB RAM.
#
# Flash = everything with initialised contents (text + data; .data is stored in
# flash and copied to RAM at startup). RAM = data + bss + the reserved
# heap/stack region.
size: $(BUILD)/$(TARGET).elf
	@$(SIZE) $<
	@$(SIZE) -A $< | awk '\
	  /^\.isr_vector/      {t+=$$2} \
	  /^\.text/            {t+=$$2} \
	  /^\.rodata/          {t+=$$2} \
	  /^\.init_array/      {t+=$$2} \
	  /^\.fini_array/      {t+=$$2} \
	  /^\.data/            {d=$$2} \
	  /^\.bss/             {b=$$2} \
	  /^\._user_heap_stack/{h=$$2} \
	  END { \
	    flash=t+d; ram=d+b+h; \
	    printf "\n  flash %6d / 32768 bytes  (%4.1f%%)  %5d free\n", flash, flash*100/32768, 32768-flash; \
	    printf "  ram   %6d /  6144 bytes  (%4.1f%%)  %5d free\n\n", ram, ram*100/6144, 6144-ram; \
	  }'

# The RF encoders are HAL-free, so they build and run natively.
test: $(BUILD)/test_cc1101_math
	@./$<

$(BUILD)/test_cc1101_math: test/test_cc1101_math.c Core/Src/emw_cc1101_math.c
	@mkdir -p $(BUILD)
	cc -std=gnu11 -Wall -Wextra -O1 -ICore/Inc $^ -o $@

clean:
	rm -rf $(BUILD)

-include $(OBJECTS:.o=.d)
