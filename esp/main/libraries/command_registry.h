/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

#ifndef COMMAND_REGISTRY_H
#define COMMAND_REGISTRY_H

#include <stddef.h>
#include <stdbool.h>
#include <stdint.h>

#define CLI_VERB_MAX 16
#define CLI_KEY_MAX 16
// 128 fits a full relay URI (wss://<app>.azurecontainerapps.io is ~70 chars); the
// old 64 truncated it mid-host, so the device dialed an unresolvable name. The
// parsed cli_command_t lives on the 8 KiB command_task stack, which has room.
#define CLI_VALUE_MAX 128
#define CLI_MAX_ARGS 10
#define CLI_MAX_POSITIONAL 16
#define CLI_COMMAND_BUFFER 256
#define CLI_RESPONSE_MAX 512

typedef struct {
    uint8_t data[256];
    uint16_t length;
    uint8_t source;
    // True when the transport knows this is a UTF-8 CLI command (text control
    // frame / UART line) and it must NOT be tried as a binary opcode packet.
    // Binary opcodes overlap printable ASCII (0x20 ADC, 0x30 UART, 0x50 SPI...)
    // so the payload can't be content-sniffed; the transport sets this flag.
    bool is_text;
} command_t;

#define EMW_COMMAND_SOURCE_UNKNOWN 0u
#define EMW_COMMAND_SOURCE_USB 1u
#define EMW_COMMAND_SOURCE_BLE 2u
#define EMW_COMMAND_SOURCE_WIFI 3u
#define EMW_COMMAND_SOURCE_AIR 4u // EMWaver Air outbound-wss relay transport
#define EMW_COMMAND_SOURCE_USB_CDC 5u // USB-CDC serial control transport (WebSerial)
#define EMW_COMMAND_SOURCE_UART 6u // UART0 serial control transport (CH340K bridge)

typedef struct {
    const uint8_t *data;
    size_t length;
} command_hex_arg_t;

typedef enum {
    CMD_ARG_DONE = 0,
    CMD_ARG_INT,
    CMD_ARG_STRING,
    CMD_ARG_HEX,
    CMD_ARG_BOOL,
} cmd_arg_type_t;

typedef struct {
    const char *name;      // flag name, NULL terminates list
    cmd_arg_type_t type;
    bool required;
} cmd_arg_spec_t;

void command_registry_init(void);
void command_set_active_source(uint8_t source);
// Source of the command currently being dispatched (AIR/UART/...). Handlers that
// start an out-of-band data stream (sampler) use this to route the stream back
// to the same transport, mirroring how the binary opcode path reads it.
uint8_t command_get_active_source(void);
bool register_command(const char *verb,
                      void *handler,
                      const cmd_arg_spec_t *args);

bool command_registry_is_ascii(const command_t *cmd);
void command_registry_handle(const command_t *cmd);

// Text-protocol responses. Over a text transport (UART / Air relay) these emit
// "OK ..."/"ERR ..." lines; over a legacy binary transport (BLE/USB) they fall
// back to raw notify bytes.
//   command_send_ok      — byte-valued payload, rendered as space-separated hex
//                          ("OK 01", "OK e7 0f"); the app decodes hex to bytes.
//   command_send_ok_str  — human-readable string payload ("OK 1.0.2").
//   command_send_err     — "ERR <msg>".
void command_send_ok(const uint8_t *data, size_t len);
void command_send_ok_str(const char *str);
void command_send_err(const char *msg);

#endif /* COMMAND_REGISTRY_H */
