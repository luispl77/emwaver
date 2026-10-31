// EMWaver Lab template: ESP8266 NodeMCU v2/v3 or Wemos D1 mini (ESP-12E/F, 4 MB), FQBN esp8266:esp8266:nodemcuv2.
// Blinks LED_BUILTIN (GPIO 2, the ESP-12's own blue LED, active low), prints "emwaver esp8266 alive <n>" every
// second at 115200 baud, and echoes back every line it receives as "echo: <line>".
// (On reset the ESP8266 ROM first prints a few lines at 74880 baud: at 115200 they show as garbage. Harmless.)

const unsigned long PERIOD_MS = 1000;

unsigned long lastTick = 0;
unsigned long count = 0;
bool ledOn = false;
String line;

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, HIGH);   // active low: HIGH = off
  Serial.begin(115200);
  delay(100);
  Serial.println();
  Serial.println("emwaver esp8266 boot");
}

void loop() {
  unsigned long now = millis();
  if (now - lastTick >= PERIOD_MS / 2) {
    lastTick = now;
    ledOn = !ledOn;
    digitalWrite(LED_BUILTIN, ledOn ? LOW : HIGH);
    if (ledOn) {
      Serial.print("emwaver esp8266 alive ");
      Serial.println(count++);
    }
  }

  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      Serial.print("echo: ");
      Serial.println(line);
      line = "";
    } else if (line.length() < 200) {
      line += c;
    }
  }
  yield();   // keep the Wi-Fi/system tasks and the software watchdog fed
}
