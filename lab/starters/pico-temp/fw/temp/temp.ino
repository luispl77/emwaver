// EMWaver Lab starter "Chip thermometer": Raspberry Pi Pico (RP2040), FQBN rp2040:rp2040:rpipico (arduino-pico).
// Reads the RP2040's own temperature sensor (ADC input 4, analogReadTemp()) and prints it on USB serial; the
// on-board LED flashes briefly on each sample. It is the chip's temperature: a few degrees above the room, not the air.
// Protocol (also in ../../AGENTS.md), one line each, '\n'-terminated:
//   in : every <ms> | ?
//   out: hello pico-temp <version>     when the host opens the port (and at boot, if a host is already there)
//        state <ms>                    after hello, every <ms>, and ?
//        temp <celsius, 1 decimal>     every <ms>; also right after every <ms> and ?
//        err <text>                    a command it did not understand

const char VERSION[] = "1";
const unsigned long EVERY_MIN = 500, EVERY_MAX = 60000, EVERY_DEFAULT = 1000;
const unsigned long LED_MS = 40;     // the LED's flash on each sample
const int AVERAGE = 32;              // one reading is noisy (about ±1 °C): average a burst of them (a few µs each)

unsigned long every = EVERY_DEFAULT;
unsigned long lastSample = 0;
unsigned long ledAt = 0;
bool ledOn = false;
bool host = false;                   // a host has the port open (DTR): say hello when that starts
unsigned long hostAt = 0;

char line[33];
uint8_t len = 0;

float readTemp() {
  float sum = 0;
  for (int i = 0; i < AVERAGE; i++) sum += analogReadTemp();
  return sum / AVERAGE;
}

void sample() {
  lastSample = millis();
  float t = readTemp();
  Serial.print("temp ");
  Serial.println(t, 1);
  digitalWrite(LED_BUILTIN, HIGH);
  ledOn = true;
  ledAt = lastSample;
}

void printState() {
  Serial.print("state ");
  Serial.println(every);
}

void command(char* s) {
  while (*s == ' ') s++;
  if (!strcmp(s, "?")) { printState(); sample(); return; }
  if (!strncmp(s, "every ", 6)) {
    long v = atol(s + 6);
    if (v <= 0) { Serial.println("err every wants milliseconds, e.g. every 1000"); return; }
    every = v < (long)EVERY_MIN ? EVERY_MIN : v > (long)EVERY_MAX ? EVERY_MAX : (unsigned long)v;
    printState();
    sample();
    return;
  }
  if (!*s) return;
  Serial.print("err unknown command: ");
  Serial.println(s);
}

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);   // GP25 on a Pico; on a Pico W build (rpipicow) it is the Wi-Fi chip's LED
  Serial.begin(115200);           // USB CDC: the baud rate is ignored, never wait for the host here
}

void loop() {
  unsigned long now = millis();

  if (now - hostAt >= 100) {      // is a host holding the port open (DTR set)? checked 10 times a second
    hostAt = now;
    bool h = (bool)Serial;
    if (h && !host) {
      Serial.print("hello pico-temp ");
      Serial.println(VERSION);
      printState();
      sample();
    }
    host = h;
  }

  if (now - lastSample >= every) sample();
  if (ledOn && millis() - ledAt >= LED_MS) { digitalWrite(LED_BUILTIN, LOW); ledOn = false; }

  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      line[len] = 0;
      command(line);
      len = 0;
    } else if (len < sizeof(line) - 1) {
      line[len++] = c;
    }
  }
}
