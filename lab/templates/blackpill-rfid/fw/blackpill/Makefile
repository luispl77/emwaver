# EMWaver Lab - Black Pill F411 firmware. `make` -> build/blackpill.bin
TARGET  = blackpill
BUILD   = build
V       = vendor
CMSIS_DEV = $(V)/cmsis_device_f4
HAL     = $(V)/stm32f4xx_hal_driver
USB     = $(V)/STM32CubeF4/Middlewares/ST/STM32_USB_Device_Library
CC      = arm-none-eabi-gcc
OBJCOPY = arm-none-eabi-objcopy
SIZE    = arm-none-eabi-size

CPU = -mcpu=cortex-m4 -mthumb -mfpu=fpv4-sp-d16 -mfloat-abi=hard
DEFS = -DSTM32F411xE -DUSE_HAL_DRIVER
INC = -Isrc/compat -Isrc -I$(CMSIS_DEV)/Include -I$(V)/cmsis_core/Include \
      -I$(HAL)/Inc -I$(USB)/Core/Inc -I$(USB)/Class/CDC/Inc
CFLAGS = $(CPU) $(DEFS) $(INC) -Os -g -Wall -ffunction-sections -fdata-sections -std=gnu11
ASFLAGS = $(CPU) -x assembler-with-cpp
LDFLAGS = $(CPU) -specs=nano.specs -specs=nosys.specs -TSTM32F411CEUx_FLASH.ld -Wl,--gc-sections -Wl,-Map=$(BUILD)/$(TARGET).map

SRC = src/main.c src/stm32f4xx_it.c src/system_stm32f4xx.c src/usbd_conf.c src/usbd_desc.c src/usbd_cdc_if.c src/hal_compat.c src/emw_link.c src/emw_mfrc522.c \
      $(HAL)/Src/stm32f4xx_hal_pcd.c $(HAL)/Src/stm32f4xx_hal_pcd_ex.c $(HAL)/Src/stm32f4xx_ll_usb.c \
      $(USB)/Core/Src/usbd_core.c $(USB)/Core/Src/usbd_ctlreq.c $(USB)/Core/Src/usbd_ioreq.c \
      $(USB)/Class/CDC/Src/usbd_cdc.c
ASM = src/startup_stm32f411xe.s
OBJ = $(addprefix $(BUILD)/,$(notdir $(SRC:.c=.o))) $(addprefix $(BUILD)/,$(notdir $(ASM:.s=.o)))
VPATH = $(sort $(dir $(SRC) $(ASM)))

all: $(BUILD)/$(TARGET).bin
$(V)/.ready:
	./vendor.sh && touch $@
$(OBJ): | $(V)/.ready
$(BUILD)/%.o: %.c | $(BUILD)
	@echo CC $<; $(CC) -c $(CFLAGS) -MMD -MP $< -o $@
$(BUILD)/%.o: %.s | $(BUILD)
	@echo CC $<; $(CC) -c $(ASFLAGS) $< -o $@
$(BUILD)/$(TARGET).elf: $(OBJ)
	$(CC) $(OBJ) $(LDFLAGS) -o $@
	$(SIZE) $@
$(BUILD)/$(TARGET).bin: $(BUILD)/$(TARGET).elf
	$(OBJCOPY) -O binary $< $@
	mkdir -p ../../web/fw && cp $@ ../../web/fw/$(TARGET).bin
$(BUILD):
	mkdir -p $@
clean:
	rm -rf $(BUILD)
-include $(wildcard $(BUILD)/*.d)
.PHONY: all clean
