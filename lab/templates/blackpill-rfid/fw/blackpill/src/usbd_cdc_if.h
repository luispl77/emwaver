#ifndef USBD_CDC_IF_H
#define USBD_CDC_IF_H
#include <stdint.h>
#include "usbd_cdc.h"
extern USBD_CDC_ItfTypeDef USBD_Interface_fops_FS;
extern USBD_HandleTypeDef hUsbDevice;

void cdc_write(const char *s, uint32_t n);   /* queue bytes for the host (drops if the ring is full) */
void cdc_puts(const char *s);
void cdc_pump(void);                          /* call from the main loop: moves queued bytes to USB */
int  cdc_read(void);                          /* next received byte or -1 */
int  cdc_connected(void);                     /* USB configured */
int  cdc_dtr(void);                           /* host has the port open (DTR set) */
#endif
