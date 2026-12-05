// EMWaver Lab starter: Wi-Fi scanner on a classic ESP32 DevKit (ESP32-WROOM-32), FQBN esp32:esp32:esp32.
// Lists the 2.4 GHz Wi-Fi networks around the board. PASSIVE: station mode, never connected, and the scan only
// listens for the beacons access points broadcast (no probe requests), so the board transmits nothing on Wi-Fi.
//
// Serial protocol, 115200 baud, one command per line ("\n", "\r" ignored), one reply per line:
//   at boot     -> hello wifi-scanner <version> esp32
//   scan        -> scan start
//                  net <rssi> <channel> <enc> <bssid> <ssid…>     one per network, ssid last (may hold spaces;
//                                                                  empty for a hidden network, then no space after bssid)
//                  scan done <count>
//               or scan busy                   (a scan is already running: its lines are still coming)
//               or scan failed                 (the radio refused or timed out; state is idle again)
//   ?           -> state idle | state scanning
//   other       -> err unknown <command>
// <enc>: open wep wpa wpa2 wpa-wpa2 wpa2-ent wpa3 wpa2-wpa3 wapi owe wpa3-ent192 wpa3-ent wpa2-wpa3-ent wpa-ent dpp
//        unknown — the same strings as the ESP8266 build.
// The LED on GPIO 2 blinks while a scan runs and is off otherwise.

#include <WiFi.h>

const char *VERSION = "1.0";
const int LED_PIN = 2;                    // the blue LED on most DevKits; a generic esp32 has no LED_BUILTIN
const uint32_t MS_PER_CHANNEL = 200;      // passive dwell per channel: beacons come every ~102 ms, so >= 2 per channel
const uint32_t SCAN_TIMEOUT_MS = 15000;   // 13 channels x 200 ms ~ 2.6 s; anything past 15 s is a stuck scan

bool scanning = false;
unsigned long lastBlink = 0;
bool ledOn = false;
String line;

const char *encName(wifi_auth_mode_t m) {
  switch (m) {
    case WIFI_AUTH_OPEN: return "open";
    case WIFI_AUTH_WEP: return "wep";
    case WIFI_AUTH_WPA_PSK: return "wpa";
    case WIFI_AUTH_WPA2_PSK: return "wpa2";
    case WIFI_AUTH_WPA_WPA2_PSK: return "wpa-wpa2";
    case WIFI_AUTH_WPA2_ENTERPRISE: return "wpa2-ent";
    case WIFI_AUTH_WPA3_PSK: return "wpa3";
    case WIFI_AUTH_WPA2_WPA3_PSK: return "wpa2-wpa3";
    case WIFI_AUTH_WAPI_PSK: return "wapi";
    case WIFI_AUTH_OWE: return "owe";
    case WIFI_AUTH_WPA3_ENT_192: return "wpa3-ent192";
    case WIFI_AUTH_WPA3_EXT_PSK: return "wpa3";
    case WIFI_AUTH_WPA3_EXT_PSK_MIXED_MODE: return "wpa3";
    case WIFI_AUTH_DPP: return "dpp";
    case WIFI_AUTH_WPA3_ENTERPRISE: return "wpa3-ent";
    case WIFI_AUTH_WPA2_WPA3_ENTERPRISE: return "wpa2-wpa3-ent";
    case WIFI_AUTH_WPA_ENTERPRISE: return "wpa-ent";
    default: return "unknown";
  }
}

void led(bool on) { ledOn = on; digitalWrite(LED_PIN, on ? HIGH : LOW); }

void startScan() {
  if (scanning) { Serial.println("scan busy"); return; }
  // async, show hidden, passive, dwell per channel
  int16_t r = WiFi.scanNetworks(true, true, true, MS_PER_CHANNEL);
  if (r == WIFI_SCAN_FAILED) { Serial.println("scan failed"); return; }
  scanning = true;
  Serial.println("scan start");
}

void printResults(int16_t n) {
  for (int16_t i = 0; i < n; i++) {
    String ssid = WiFi.SSID(i);
    Serial.print("net ");
    Serial.print(WiFi.RSSI(i));
    Serial.print(' ');
    Serial.print(WiFi.channel(i));
    Serial.print(' ');
    Serial.print(encName(WiFi.encryptionType(i)));
    Serial.print(' ');
    Serial.print(WiFi.BSSIDstr(i));
    if (ssid.length()) {
      Serial.print(' ');
      // an SSID is 32 arbitrary bytes: only control characters, which would break the line, are replaced
      for (unsigned int k = 0; k < ssid.length(); k++) {
        uint8_t c = (uint8_t)ssid[k];
        Serial.print((c < 0x20 || c == 0x7f) ? '?' : (char)c);
      }
    }
    Serial.println();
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
  pinMode(LED_PIN, OUTPUT);
  led(false);
  Serial.begin(115200);
  WiFi.persistent(false);        // never write Wi-Fi settings to flash
  WiFi.setAutoReconnect(false);
  WiFi.mode(WIFI_STA);           // station only: no access point of our own
  WiFi.disconnect();             // and not connected to anything (begin() is never called)
  WiFi.setScanTimeout(SCAN_TIMEOUT_MS);
  delay(100);
  Serial.println();
  Serial.print("hello wifi-scanner ");
  Serial.print(VERSION);
  Serial.println(" esp32");
}

void loop() {
  unsigned long now = millis();
  if (scanning) {
    int16_t n = WiFi.scanComplete();
    if (n >= 0) {
      printResults(n);
      WiFi.scanDelete();
      scanning = false;
      led(false);
    } else if (n == WIFI_SCAN_FAILED) {
      Serial.println("scan failed");
      WiFi.scanDelete();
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
}
