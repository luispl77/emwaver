# EMWaver Air firmware component (ESP32-S3 only).
#
# The Air ships a single target/transport set: ESP32-S3 with the outbound relay
# (Air) transport and the UART0 (CH340K) text console. Native USB (TinyUSB) and
# BLE are not used on the Air, so their interfaces are satisfied by link stubs
# (usb_stub.c / ble_server_stub.c). ota_core.c is the generic esp_ota write
# engine, kept for the relay-OTA path.
set(EMWAVER_ESP_SRCS
    "main.c"
    "libraries/init.c"
    "libraries/transport_session.c"
    "libraries/transport_debug.c"
    "libraries/wifi_transport.c"
    "libraries/ota_core.c"
    "libraries/command_registry.c"
    "libraries/spi.c"
    "libraries/sampler.c"
    "libraries/cc1101.c"
    "libraries/gpio_commands.c"
    "libraries/usb_stub.c"
    "libraries/ble_server_stub.c")

set(EMWAVER_ESP_PRIV_REQUIRES
    spi_flash
    driver
    app_update
    mbedtls
    esp_wifi
    esp_netif
    esp_event
    esp_http_server
    esp_adc
    mdns)

set(EMWAVER_ESP_REQUIRES
    esp_timer
    nvs_flash)

# EMWaver Air outbound relay transport (the Air's runtime control path).
if(CONFIG_EMWAVER_AIR_TRANSPORT)
    list(APPEND EMWAVER_ESP_SRCS "libraries/air_transport.c")
    list(APPEND EMWAVER_ESP_PRIV_REQUIRES esp_websocket_client)
endif()

# UART serial control transport (CH340K bridge on UART0): flashing, logs, and
# provisioning over one USB cable. Shares the console UART; no TinyUSB.
if(CONFIG_EMWAVER_UART_TRANSPORT)
    list(APPEND EMWAVER_ESP_SRCS "libraries/uart_transport.c")
    list(APPEND EMWAVER_ESP_PRIV_REQUIRES driver)
endif()

idf_component_register(SRCS ${EMWAVER_ESP_SRCS}
                    PRIV_REQUIRES ${EMWAVER_ESP_PRIV_REQUIRES}
                    INCLUDE_DIRS "." "libraries"
                    REQUIRES ${EMWAVER_ESP_REQUIRES})
