# {name}

The EMWaver Lab: Luís Marnoto's bench for building firmware for microcontrollers and the web pages that
drive them. EMWaver is his IR + Sub-GHz device (an STM32F042 board, sold separately from this lab); the
lab is where boards and experiments get developed, never the product itself.

On the desk now (2026-10-13):
- A Black Pill **STM32F411CEU6** (25 MHz crystal, USB-C on PA11/PA12, LED on PC13, KEY on PA0), with an
  **RC522** RFID module that Luís wires: SDA/SS PA4, SCK PA5, MISO PA6, MOSI PA7, RST PA3, IRQ unconnected,
  3.3V to 3V3, GND to G.

The first experiment, done 2026-10-13, is the blackpill-rfid template (/src/emwaver/lab/templates/blackpill-rfid):
F411 firmware with USB CDC, the EMWaver frame and the 0x90 RFID opcodes on the shared RC522 driver, and a page
that flashes it over DfuSe, opens a serial console, dumps and writes MIFARE Classic 1K cards and sets the UID of
Gen2 magic cards. Only on cards the people here own.

Keep this file true as the bench changes.
