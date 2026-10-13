# This app

One app in EMWaver Lab, Luís Marnoto's bench: you describe the electronics, plug in a board, and the app's agent
writes the firmware and the page that drives it. Write here what this app is for, the board it runs on and how
it is wired, as people tell you; keep it true as the app changes.

Hardware Luís has on the desk (2026-10-13): a Black Pill STM32F411CEU6 (25 MHz crystal, USB-C, LED PC13, KEY PA0)
with an RC522 wired SDA PA4, SCK PA5, MISO PA6, MOSI PA7, RST PA3, 3V3, GND. The blackpill-rfid template
(/src/emwaver/lab/templates/blackpill-rfid) is a working base for it. Never assume a board is wired the same:
ask.
