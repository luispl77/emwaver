// EMWaver Lab starter: Wi-Fi scanner on an ESP8266 NodeMCU v2/v3 or Wemos D1 mini (ESP-12E/F, 4 MB),
// FQBN esp8266:esp8266:nodemcuv2. Lists the 2.4 GHz Wi-Fi networks around the board. PASSIVE: station mode, never
// connected, and the scan only listens for the beacons access points broadcast (no probe requests), so the board
// transmits nothing on Wi-Fi. The core's WiFi.scanNetworks() has no passive option, so this calls the SDK's
// wifi_station_scan() with scan_type PASSIVE itself and copies the results in its callback.
// (On reset the ESP8266 ROM first prints a few lines at 74880 baud: at 115200 they show as garbage. Harmless.)
//
// Serial protocol, 115200 baud, one command per line ("\n", "\r" ignored), one reply per line:
//   at boot     -> hello wifi-scanner <version> esp8266
//   scan        -> scan start
//                  net <rssi> <channel> <enc> <bssid> <ssid…>     one per network, ssid last (may hold spaces;
//                                                                  empty for a hidden network, then no space after bssid)
//                  scan done <count>
//               or scan busy                   (a scan is already running: its lines are still coming)
//               or scan failed                 (the radio refused or timed out; state is idle again)
//   ?           -> state idle | state scanning
//   other       -> err unknown <command>
// <enc>: open wep wpa wpa2 wpa-wpa2 unknown — the ESP8266 SDK knows no more than these (no WPA3, no Enterprise);
//        the strings are the same as the ESP32 build's.
// LED_BUILTIN (GPIO 2, the module's blue LED, active low) blinks while a scan runs and is off otherwise.

#include <ESP8266WiFi.h>
extern "C" {
#include "user_interface.h"
}

const char *VERSION = "1.0";
const uint32_t MS_PER_CHANNEL = 200;      // passive dwell per channel: beacons come every ~102 ms, so >= 2 per channel
const uint32_t SCAN_TIMEOUT_MS = 15000;   // 13 channels x 200 ms ~ 2.6 s; anything past 15 s is a stuck scan
const int MAX_NETS = 64;

struct Net { int8_t rssi; uint8_t channel; uint8_t auth; uint8_t bssid[6]; char ssid[33]; };
Net nets[MAX_NETS];
volatile int netCount = 0;
volatile bool resultReady = false, resultOk = false;

bool scanning = false;
unsigned long scanStarted = 0, lastBlink = 0;
bool ledOn = false;
String line;

const char *encName(uint8_t m) {
  switch (m) {
    case AUTH_OPEN: return "open";
    case AUTH_WEP: return "wep";
    case AUTH_WPA_PSK: return "wpa";
    case AUTH_WPA2_PSK: return "wpa2";
    case AUTH_WPA_WPA2_PSK: return "wpa-wpa2";
    default: return "unknown";
  }
}

void led(bool on) { ledOn = on; digitalWrite(LED_BUILTIN, on ? LOW : HIGH); }   // active low

// Called by the SDK when the scan ends: copy what we need, print later from loop().
void onScanDone(void *arg, STATUS status) {
  int n = 0;
  if (status == OK) {
    for (bss_info *it = (bss_info *)arg; it && n < MAX_NETS; it = STAILQ_NEXT(it, next)) {
      Net &d = nets[n++];
      d.rssi = it->rssi;
      d.channel = it->channel;
      d.auth = (uint8_t)it->authmode;
      memcpy(d.bssid, it->bssid, 6);
      int len = it->ssid_len > 32 ? 32 : it->ssid_len, k = 0;
      for (; k < len && it->ssid[k]; k++) d.ssid[k] = (char)it->ssid[k];   // a hidden one may be all zero bytes
      d.ssid[k] = 0;
    }
  }
  netCount = n;
  resultOk = status == OK;
  resultReady = true;
}

void startScan() {
  if (scanning) { Serial.println("scan busy"); return; }
  struct scan_config cfg;
  memset(&cfg, 0, sizeof(cfg));
  cfg.show_hidden = 1;
  cfg.scan_type = WIFI_SCAN_TYPE_PASSIVE;
  cfg.scan_time.passive = MS_PER_CHANNEL;
  resultReady = false;
  if (!wifi_station_scan(&cfg, onScanDone)) { Serial.println("scan failed"); return; }
  scanning = true;
  scanStarted = millis();
  Serial.println("scan start");
}

void printResults() {
  int n = netCount;
  char mac[18];
  for (int i = 0; i < n; i++) {
    const Net &d = nets[i];
    snprintf(mac, sizeof(mac), "%02X:%02X:%02X:%02X:%02X:%02X", d.bssid[0], d.bssid[1], d.bssid[2], d.bssid[3], d.bssid[4], d.bssid[5]);
    Serial.print("net ");
    Serial.print(d.rssi);
    Serial.print(' ');
    Serial.print(d.channel);
    Serial.print(' ');
    Serial.print(encName(d.auth));
    Serial.print(' ');
    Serial.print(mac);
    if (d.ssid[0]) {
      Serial.print(' ');
      // an SSID is 32 arbitrary bytes: only control characters, which would break the line, are replaced
      for (int k = 0; d.ssid[k]; k++) {
        uint8_t c = (uint8_t)d.ssid[k];
        Serial.print((c < 0x20 || c == 0x7f) ? '?' : (char)c);
      }
    }
    Serial.println();
    yield();
  }
  Serial.print("scan done ");
  Serial.println(n);
}

void command(String cmd) {
  cmd.trim();
  if (!cmd.length()) return;
  if (cmd == "scan") startScan();
  else if (cmd == "?") Serial.println(scanning ? "state scanning" : "state idle");
  else { Serial.print("err unknown "); Serial.println(cmd); }
}

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  led(false);
  Serial.begin(115200);
  WiFi.persistent(false);        // never write Wi-Fi settings to flash (the ones already there are left alone)
  WiFi.setAutoReconnect(false);
  WiFi.mode(WIFI_STA);           // station only: no access point of our own
  WiFi.disconnect();             // and not connected to anything (begin() is never called)
  delay(100);
  Serial.println();
  Serial.print("hello wifi-scanner ");
  Serial.print(VERSION);
  Serial.println(" esp8266");
}

void loop() {
  unsigned long now = millis();
  if (scanning) {
    if (resultReady) {
      if (resultOk) printResults(); else Serial.println("scan failed");
      scanning = false;
      led(false);
    } else if (now - scanStarted > SCAN_TIMEOUT_MS) {
      Serial.println("scan failed");   // a late callback is ignored: resultReady is reset by the next scan
      scanning = false;
      led(false);
    } else if (now - lastBlink >= 100) {   // still running: blink at 5 Hz
      lastBlink = now;
      led(!ledOn);
    }
  }

  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      command(line);
      line = "";
    } else if (line.length() < 64) {
      line += c;
    }
  }
  yield();   // keep the Wi-Fi/system tasks and the software watchdog fed
}
