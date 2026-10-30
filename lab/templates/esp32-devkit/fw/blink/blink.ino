// EMWaver Lab template: classic ESP32 DevKit (ESP32-WROOM-32), FQBN esp32:esp32:esp32.
// Blinks the LED on GPIO 2, prints "emwaver esp32 alive <n>" every second at 115200 baud,
// and echoes back every line it receives as "echo: <line>".

const int LED_PIN = 2;          // the blue LED on most DevKits; a generic esp32 has no LED_BUILTIN
const unsigned long PERIOD_MS = 1000;

unsigned long lastTick = 0;
unsigned long count = 0;
bool ledOn = false;
String line;

void setup() {
  pinMode(LED_PIN, OUTPUT);
  Serial.begin(115200);
  delay(100);
  Serial.println();
  Serial.println("emwaver esp32 boot");
}

void loop() {
  unsigned long now = millis();
  if (now - lastTick >= PERIOD_MS / 2) {
    lastTick = now;
    ledOn = !ledOn;
    digitalWrite(LED_PIN, ledOn ? HIGH : LOW);
    if (ledOn) {
      Serial.print("emwaver esp32 alive ");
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
}
