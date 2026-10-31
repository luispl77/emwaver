// EMWaver Lab template: Raspberry Pi Pico (RP2040), FQBN rp2040:rp2040:rpipico (arduino-pico core).
// Blinks the on-board LED (GP25), prints "emwaver rp2040 alive <n>" every second on USB serial (CDC),
// and echoes back every line it receives as "echo: <line>".

const unsigned long HALF_PERIOD_MS = 500;

unsigned long lastTick = 0;
unsigned long count = 0;
bool ledOn = false;
char line[81];
uint8_t len = 0;

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);   // GP25 on a Pico; on a Pico W it is the Wi-Fi chip's LED (still works)
  Serial.begin(115200);           // USB CDC: the baud rate is ignored, never wait for the host here
  Serial.println("emwaver rp2040 boot");
}

void loop() {
  unsigned long now = millis();
  if (now - lastTick >= HALF_PERIOD_MS) {
    lastTick = now;
    ledOn = !ledOn;
    digitalWrite(LED_BUILTIN, ledOn ? HIGH : LOW);
    if (ledOn) {
      Serial.print("emwaver rp2040 alive ");
      Serial.println(count++);
    }
  }

  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      line[len] = 0;
      Serial.print("echo: ");
      Serial.println(line);
      len = 0;
    } else if (len < sizeof(line) - 1) {
      line[len++] = c;
    }
  }
}
