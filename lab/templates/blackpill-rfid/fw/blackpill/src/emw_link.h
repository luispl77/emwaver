#ifndef EMW_LINK_H
#define EMW_LINK_H
#include <stdint.h>
/*
 * EMWaver frame over the CDC byte stream.
 *   packet = 0xA5 0x5A + 36-byte frame            (38 bytes, both directions)
 *   frame  = cmd lane [18] + stream lane [18]      (emw_proto.h)
 * Request cmd lane = [opcode, args...]; response cmd lane = [status 0x80|0x81, payload...].
 * 0xA5 is not ASCII, so text console lines and binary packets share the port without ambiguity.
 */
#define EMW_SYNC0 0xA5u
#define EMW_SYNC1 0x5Au
#define EMW_FRAME_SIZE 36u

void emw_link_init(void);                 /* probe the RC522 */
int  emw_link_byte(uint8_t c, uint32_t now_ms);  /* 1 = byte belonged to a packet, 0 = plain text */
void emw_link_tick(uint32_t now_ms);      /* drops a stalled half packet */
int  emw_link_active(void);               /* a binary packet has been seen since boot */
int  emw_link_rfid_present(void);
void emw_link_text_rfid(void);            /* "rfid" console command */
void emw_link_text_scan(void);            /* "scan" console command */

void app_reboot_to_dfu(void);             /* main.c */
#endif
