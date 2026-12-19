// EMWaver Lab starter "LED blinker": Arduino Uno / Nano (ATmega328P), FQBN arduino:avr:uno.
// Drives the on-board LED (LED_BUILTIN, pin 13) in one of four patterns at a set speed, driven over serial
// (115200 baud, one command per line). Protocol (also in ../../AGENTS.md):
//   in : on | off | rate <ms> | pattern steady|blink|heart|sos | ?
//   out: hello uno-led <version>            at boot
//        state <on 0|1> <pattern> <ms>      after every command and at boot
//        led 1 | led 0                      each time the LED changes, while a step lasts >= 100 ms
//        led blink                          once, when the LED changes too fast to report every change
//        err <text>                         a command it did not understand
// Settings are kept in EEPROM (written 2 s after the last change, only bytes that changed).
#include <EEPROM.h>

const char VERSION[] = "1";
const uint16_t MS_MIN = 50, MS_MAX = 2000, MS_DEFAULT = 500;   // one period: 20 .. 0.5 blinks per second
const uint16_t REPORT_MIN_MS = 100;                            // shorter steps: "led blink" instead of each change
const unsigned long SAVE_AFTER_MS = 2000;

enum { P_STEADY, P_BLINK, P_HEART, P_SOS, P_COUNT };
const char* const NAMES[P_COUNT] = { "steady", "blink", "heart", "sos" };

// A pattern is step lengths in units, alternating on, off, on, off... The unit is a fraction of the period.
const uint8_t BLINK_STEPS[] = { 1, 1 };                         // unit = period / 2: on half, off half
const uint8_t HEART_STEPS[] = { 1, 1, 1, 5 };                   // unit = period / 8: two beats and a rest per period
const uint8_t SOS_STEPS[] = { 1, 1, 1, 1, 1, 3,                 // S  ...   unit = period / 2 (a dot is one blink)
                              3, 1, 3, 1, 3, 3,                 // O  ---
                              1, 1, 1, 1, 1, 7 };               // S  ...   then the gap between words

bool on = true;
uint8_t pat = P_BLINK;
uint16_t ms = MS_DEFAULT;

uint8_t step = 0;
unsigned long stepAt = 0;
bool led = false;
bool saidBlink = false;
bool dirty = false;
unsigned long dirtyAt = 0;

char line[33];
uint8_t len = 0;

// ---------- patterns ----------
const uint8_t* steps(uint8_t* n) {
  switch (pat) {
    case P_HEART: *n = sizeof(HEART_STEPS); return HEART_STEPS;
    case P_SOS:   *n = sizeof(SOS_STEPS);   return SOS_STEPS;
    default:      *n = sizeof(BLINK_STEPS); return BLINK_STEPS;
  }
}
uint16_t unitMs() { return pat == P_HEART ? ms / 8 : ms / 2; }
bool quiet() { return on && pat != P_STEADY && unitMs() < REPORT_MIN_MS; }

void setLed(bool v, bool force) {
  bool changed = v != led;
  led = v;
  digitalWrite(LED_BUILTIN, v ? HIGH : LOW);
  if (quiet()) {
    if (!saidBlink || force) { Serial.println(F("led blink")); saidBlink = true; }
  } else if (changed || force) {
    Serial.println(v ? F("led 1") : F("led 0"));
  }
}

// start the pattern again from its first step (after any change), reporting the LED
void restart() {
  step = 0;
  stepAt = millis();
  saidBlink = false;
  setLed(on, true);   // every pattern starts with an "on" step; off is off
}

void printState() {
  Serial.print(F("state "));
  Serial.print(on ? 1 : 0);
  Serial.print(' ');
  Serial.print(NAMES[pat]);
  Serial.print(' ');
  Serial.println(ms);
}

// ---------- settings in EEPROM: 'E' 'L' on pattern ms_lo ms_hi ----------
void load() {
  if (EEPROM.read(0) != 'E' || EEPROM.read(1) != 'L') return;
  uint8_t o = EEPROM.read(2), p = EEPROM.read(3);
  uint16_t m = EEPROM.read(4) | (uint16_t)EEPROM.read(5) << 8;
  if (o > 1 || p >= P_COUNT || m < MS_MIN || m > MS_MAX) return;
  on = o; pat = p; ms = m;
}
void save() {
  EEPROM.update(0, 'E'); EEPROM.update(1, 'L');
  EEPROM.update(2, on ? 1 : 0); EEPROM.update(3, pat);
  EEPROM.update(4, ms & 0xff); EEPROM.update(5, ms >> 8);
}
void changed() { dirty = true; dirtyAt = millis(); printState(); restart(); }

// ---------- commands ----------
void command(char* s) {
  while (*s == ' ') s++;
  if (!strcmp(s, "?")) { printState(); setLed(led, true); return; }
  if (!strcmp(s, "on")) { on = true; changed(); return; }
  if (!strcmp(s, "off")) { on = false; changed(); return; }
  if (!strncmp(s, "rate ", 5)) {
    long v = atol(s + 5);
    if (v <= 0) { Serial.println(F("err rate wants milliseconds, e.g. rate 500")); return; }
    ms = v < MS_MIN ? MS_MIN : v > MS_MAX ? MS_MAX : (uint16_t)v;
    changed();
    return;
  }
  if (!strncmp(s, "pattern ", 8)) {
    for (uint8_t i = 0; i < P_COUNT; i++)
      if (!strcmp(s + 8, NAMES[i])) { pat = i; changed(); return; }
    Serial.println(F("err pattern is steady, blink, heart or sos"));
    return;
  }
  if (!*s) return;
  Serial.print(F("err unknown command: "));
  Serial.println(s);
}

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.begin(115200);
  load();
  Serial.print(F("hello uno-led "));
  Serial.println(VERSION);
  printState();
  restart();
}

void loop() {
  unsigned long now = millis();

  if (on && pat != P_STEADY) {
    uint8_t n;
    const uint8_t* s = steps(&n);
    if (now - stepAt >= (unsigned long)s[step] * unitMs()) {
      stepAt = now;
      step = (step + 1) % n;
      setLed(step % 2 == 0, false);
    }
  }

  if (dirty && now - dirtyAt >= SAVE_AFTER_MS) { save(); dirty = false; }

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
