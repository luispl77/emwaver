# {name}

The EMWaver Lab: Luís Marnoto's bench for building firmware for microcontrollers and the web pages that
drive them. EMWaver is his IR + Sub-GHz device (an STM32F042 board, sold separately from this lab); the
lab is where boards and experiments get developed, never the product itself.

On the desk now (2026-10-13):
- A Black Pill **STM32F411CEU6** (25 MHz crystal, USB-C on PA11/PA12, LED on PC13, KEY on PA0), with an
  **RC522** RFID module that Luís wires: SDA/SS PA4, SCK PA5, MISO PA6, MOSI PA7, RST PA3, IRQ unconnected,
  3.3V to 3V3, GND to G.

The first experiment: firmware for that pair in fw/blackpill/ (USB CDC serial, the EMWaver frame from
/src/emwaver/stm/emwaver-firmware/Core/Inc/emw_proto.h, the 0x90 RFID opcodes, the shared RC522 driver
emw_mfrc522.c), then a page that scans a card, dumps a MIFARE Classic 1K sector by sector, writes a block
(confirming first for trailers and block 0) and saves dumps as JSON. Only on cards the people here own.

Keep this file true as the bench changes.
