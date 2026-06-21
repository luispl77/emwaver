#ifndef UART_TRANSPORT_H
#define UART_TRANSPORT_H

#include <stddef.h>
#include <stdint.h>

#include "esp_err.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"

#ifdef __cplusplus
extern "C" {
#endif

/** Install the UART0 RX line reader (shares the console UART) and start
 *  enqueuing received text lines as commands. */
void uart_transport_init(QueueHandle_t cmd_queue);

/** Write a text line (response/log) to UART0 TX. Appends a newline. */
esp_err_t uart_transport_send_text(const char *line);

#ifdef __cplusplus
}
#endif

#endif // UART_TRANSPORT_H
