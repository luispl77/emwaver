set(EMWAVER_ESP_SRCS
    "main.c"
    "libraries/init.c"
    "libraries/transport_session.c"
    "libraries/transport_debug.c"
    "libraries/wifi_transport.c"
    "libraries/ota_core.c"
    "libraries/ota_status.c"
    "libraries/ota_wifi.c"
    "libraries/command_registry.c"
    "libraries/spi.c"
    "libraries/sampler.c"
    "libraries/rfm69.c"
    "libraries/cc1101.c"
    "libraries/gpio_commands.c"
    "libraries/mfrc522.c")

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

# USB OTG (TinyUSB): only on targets with native USB hardware, and only when a
# native-USB transport is selected. UART transport skips TinyUSB entirely.
if(IDF_TARGET STREQUAL "esp32s2" OR IDF_TARGET STREQUAL "esp32s3")
    if(CONFIG_EMWAVER_UART_TRANSPORT)
        list(APPEND EMWAVER_ESP_SRCS "libraries/usb_stub.c")
    else()
        list(APPEND EMWAVER_ESP_SRCS "libraries/usb.c")
        list(APPEND EMWAVER_ESP_PRIV_REQUIRES usb tinyusb)
    endif()
else()
    list(APPEND EMWAVER_ESP_SRCS "libraries/usb_stub.c")
endif()

if(IDF_TARGET STREQUAL "esp32" OR IDF_TARGET STREQUAL "esp32s3")
    list(APPEND EMWAVER_ESP_REQUIRES bt)
endif()

# EMWaver Air outbound relay transport (opt-in; default build is unaffected)
if(CONFIG_EMWAVER_AIR_TRANSPORT)
    list(APPEND EMWAVER_ESP_SRCS "libraries/air_transport.c")
    list(APPEND EMWAVER_ESP_PRIV_REQUIRES esp_websocket_client)
endif()

# USB-CDC serial control transport (opt-in; WebSerial flashing/provisioning).
# Replaces USB-MIDI on the same USB port; only meaningful on native-USB targets.
if(CONFIG_EMWAVER_USB_CDC)
    list(APPEND EMWAVER_ESP_SRCS "libraries/cdc_transport.c")
    list(APPEND EMWAVER_ESP_PRIV_REQUIRES tinyusb)
endif()

# UART serial control transport (opt-in; CH340K bridge on UART0). Shares the
# console UART; no TinyUSB dependency.
if(CONFIG_EMWAVER_UART_TRANSPORT)
    list(APPEND EMWAVER_ESP_SRCS "libraries/uart_transport.c")
    list(APPEND EMWAVER_ESP_PRIV_REQUIRES driver)
endif()

# BLE (NimBLE): available on ESP32 and ESP32-S3 when enabled in sdkconfig
if((IDF_TARGET STREQUAL "esp32" OR IDF_TARGET STREQUAL "esp32s3") AND CONFIG_BT_NIMBLE_ENABLED)
    list(APPEND EMWAVER_ESP_SRCS
        "libraries/ble_server.c"
        "libraries/ota_ble.c"
        "libraries/ota_ble_gatt.c")
else()
    list(APPEND EMWAVER_ESP_SRCS "libraries/ble_server_stub.c")
endif()

idf_component_register(SRCS ${EMWAVER_ESP_SRCS}
                    PRIV_REQUIRES ${EMWAVER_ESP_PRIV_REQUIRES}
                    INCLUDE_DIRS "." "libraries"
                    REQUIRES ${EMWAVER_ESP_REQUIRES})
