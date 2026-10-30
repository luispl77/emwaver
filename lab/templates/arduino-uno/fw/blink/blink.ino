// EMWaver Lab template: Arduino Uno / Nano (ATmega328P), FQBN arduino:avr:uno.
// Blinks LED_BUILTIN (pin 13), prints "emwaver avr alive <n>" every second at 115200 baud,
// and echoes back every line it receives as "echo: <line>".

const unsigned long PERIOD_MS = 1000;

unsigned long lastTick = 0;
unsigned long count = 0;
bool ledOn = false;
char line[81];
uint8_t len = 0;

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.begin(115200);
  Serial.println(F("emwaver avr boot"));
}

void loop() {
  unsigned long now = millis();
  if (now - lastTick >= PERIOD_MS / 2) {
    lastTick = now;
    ledOn = !ledOn;
    digitalWrite(LED_BUILTIN, ledOn ? HIGH : LOW);
    if (ledOn) {
      Serial.print(F("emwaver avr alive "));
      Serial.println(count++);
    }
  }

  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      line[len] = 0;
      Serial.print(F("echo: "));
      Serial.println(line);
      len = 0;
    } else if (len < sizeof(line) - 1) {
      line[len++] = c;
    }
  }
}
