# EMWaver Lab - EMWaver STM32F042G6 firmware (every EMWaver board runs this one image).
# Based on stm/emwaver-firmware/Makefile; ST's HAL/CMSIS come from Drivers/ when it is there (the product repo),
# else from vendor/, which vendor.sh fetches pinned the first time `make` runs.
#
#   make        -> build/emwaver.bin, copied with a fresh manifest.json to ../../web/fw/emwaver/, then the budget
#   make size   -> flash/RAM against the part (32 KB flash, last 1 KB = device name page; 6 KB RAM)
#   make test   -> host-run checks of the CC1101 RF encoders
#   make clean

TARGET  := emwaver
BUILD   := build
WEBFW   := ../../web/fw/emwaver

PREFIX  := arm-none-eabi-
CC      := $(PREFIX)gcc
OBJCOPY := $(PREFIX)objcopy
SIZE    := $(PREFIX)size

LDSCRIPT := STM32F042G6UX_FLASH.ld

ifneq ($(wildcard Drivers/STM32F0xx_HAL_Driver/Src/stm32f0xx_hal.c),)
HAL       := Drivers/STM32F0xx_HAL_Driver
CMSIS_DEV := Drivers/CMSIS/Device/ST/STM32F0xx/Include
CMSIS_INC := Drivers/CMSIS/Include
VREADY    :=
else
HAL       := vendor/stm32f0xx_hal_driver
CMSIS_DEV := vendor/cmsis_device_f0/Include
CMSIS_INC := vendor/cmsis_core/Core/Include
VREADY    := vendor/.ready
endif

C_SOURCES := \
  Core/Src/main.c \
  Core/Src/emw_cc1101.c \
  Core/Src/emw_cc1101_math.c \
  Core/Src/emw_mfrc522.c \
  Core/Src/emw_nrf24.c \
  Core/Src/stm32f0xx_hal_msp.c \
  Core/Src/stm32f0xx_it.c \
  Core/Src/syscalls.c \
  Core/Src/sysmem.c \
  Core/Src/system_stm32f0xx.c \
  $(HAL)/Src/stm32f0xx_hal.c \
  $(HAL)/Src/stm32f0xx_hal_cortex.c \
  $(HAL)/Src/stm32f0xx_hal_dma.c \
  $(HAL)/Src/stm32f0xx_hal_exti.c \
  $(HAL)/Src/stm32f0xx_hal_flash.c \
  $(HAL)/Src/stm32f0xx_hal_flash_ex.c \
  $(HAL)/Src/stm32f0xx_hal_gpio.c \
  $(HAL)/Src/stm32f0xx_hal_pcd.c \
  $(HAL)/Src/stm32f0xx_hal_pcd_ex.c \
  $(HAL)/Src/stm32f0xx_hal_pwr.c \
  $(HAL)/Src/stm32f0xx_hal_pwr_ex.c \
  $(HAL)/Src/stm32f0xx_hal_rcc.c \
  $(HAL)/Src/stm32f0xx_hal_rcc_ex.c \
  $(HAL)/Src/stm32f0xx_hal_spi.c \
  $(HAL)/Src/stm32f0xx_hal_spi_ex.c \
  $(HAL)/Src/stm32f0xx_hal_tim.c \
  $(HAL)/Src/stm32f0xx_hal_tim_ex.c \
  $(HAL)/Src/stm32f0xx_ll_usb.c \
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
  -I$(HAL)/Inc \
  -I$(HAL)/Inc/Legacy \
  -IMiddlewares/ST/STM32_USB_Device_Library/Core/Inc \
  -I$(CMSIS_DEV) \
  -I$(CMSIS_INC)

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

.PHONY: all size web test clean

all: $(BUILD)/$(TARGET).bin size web

vendor/.ready:
	./vendor.sh && touch $@

$(OBJECTS): | $(VREADY)

$(BUILD)/%.o: %.c
	@mkdir -p $(dir $@)
	@echo CC $<; $(CC) -c $(CFLAGS) $< -o $@

$(BUILD)/%.o: %.s
	@mkdir -p $(dir $@)
	$(CC) -c $(MCU) -x assembler-with-cpp $< -o $@

$(BUILD)/$(TARGET).elf: $(OBJECTS) $(LDSCRIPT)
	$(CC) $(OBJECTS) $(LDFLAGS) -o $@

$(BUILD)/$(TARGET).bin: $(BUILD)/$(TARGET).elf
	$(OBJCOPY) -O binary $< $@

# The page fetches fw/emwaver/manifest.json, then the image, and refuses it unless size and SHA-256 match; it offers
# the update when the running firmware's VERSION differs from "version". So bump EMWAVER_FIRMWARE_VERSION_* in
# Core/Src/main.c with every build that changes behaviour.
VERSION = $(shell sed -n 's/^\#define EMWAVER_FIRMWARE_VERSION_\(MAJOR\|MINOR\|PATCH\) *\([0-9]*\)u.*/\2/p' Core/Src/main.c | paste -sd. -)
SHA256  = $(shell (sha256sum $(BUILD)/$(TARGET).bin 2>/dev/null || shasum -a 256 $(BUILD)/$(TARGET).bin) | cut -d' ' -f1)
web: $(BUILD)/$(TARGET).bin
	mkdir -p $(WEBFW)
	cp $< $(WEBFW)/$(TARGET).bin
	@printf '{\n  "file": "%s",\n  "address": "0x08000000",\n  "size": %s,\n  "sha256": "%s",\n  "version": "%s",\n  "versionFrom": "Core/Src/main.c EMWAVER_FIRMWARE_VERSION_*",\n  "built": "%s"\n}\n' \
	  "$(TARGET).bin" "$$(wc -c < $<)" "$(SHA256)" "$(VERSION)" "$$(date -u +%Y-%m-%dT%H:%M:%SZ)" > $(WEBFW)/manifest.json
	@echo "-> $(WEBFW)/$(TARGET).bin + manifest.json (version $(VERSION))"

# STM32F042G6U6: 32 KB flash, 6 KB RAM. The last flash page (0x08007C00, 1 KB) holds the device name (NAME_SET
# erases it), so the image must end below it: 31744 bytes. Flash = text + data (.data is stored in flash and copied
# to RAM at startup). RAM = data + bss + the reserved heap/stack region.
size: $(BUILD)/$(TARGET).elf
	@$(SIZE) $<
	@$(SIZE) -A $< | awk '\
	  /^\.isr_vector/      {t+=$$2} \
	  /^\.text/            {t+=$$2} \
	  /^\.rodata/          {t+=$$2} \
	  /^\.preinit_array/   {t+=$$2} \
	  /^\.init_array/      {t+=$$2} \
	  /^\.fini_array/      {t+=$$2} \
	  /^\.data/            {d=$$2} \
	  /^\.bss/             {b=$$2} \
	  /^\._user_heap_stack/{h=$$2} \
	  END { \
	    flash=t+d; ram=d+b+h; \
	    printf "\n  flash %6d / 32768 bytes  (%4.1f%%)  %5d free before the name page at 0x08007C00\n", flash, flash*100/32768, 31744-flash; \
	    printf "  ram   %6d /  6144 bytes  (%4.1f%%)  %5d free\n\n", ram, ram*100/6144, 6144-ram; \
	    if (flash > 31744) { print "  ERROR: the image runs into the device name page (0x08007C00): remove a feature."; exit 1 } \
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
