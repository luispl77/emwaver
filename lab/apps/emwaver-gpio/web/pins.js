// The EMWaver board's CN1 expansion header (2x4) and what stock firmware 1.0.3 can do on each pin.
// Header order (pins 1-8): GND, 3.3V, PB6, PA14, SCK (PA5), MOSI (PA7), MISO (PA6), PB7; drawn odd pins on the top row.
// Pin codes as the firmware takes them (main.c decode_encoded_pin): PA0-15 = 0-15, PB0-15 = 16-31.
//
// PWM routes (fw main.c pwm_route_from_pin, lab/templates/emwaver-f042/fw/emwaver/Core/Src/main.c:591-592):
//   PB6 -> TIM16 CH1N (AF2), PB7 -> TIM17 CH1N (AF2). PA14 has no route: PWM WRITE/STOP answer ERR on it, so this app
//   never sends them there. No plain digital write op exists: High/Low is PWM WRITE with duty 4095/0, which the firmware
//   turns into a push-pull output level (main.c:1522-1531).
// Replay (TRANSMIT 0x80) takes pins 0..3 only, PA0-PA3 through TIM2 (main.c:1557): no header pin can replay.
// Sampling (SAMPLE 0x60) takes any pin (input, pull-down).

export const HEADER = [
  { n: 1, name: 'GND', kind: 'power' },
  { n: 2, name: '3.3V', kind: 'power' },
  { n: 3, name: 'PB6', kind: 'gpio', code: 22 },
  { n: 4, name: 'PA14', kind: 'gpio', code: 14 },
  { n: 5, name: 'SCK', kind: 'spi', port: 'PA5' },
  { n: 6, name: 'MOSI', kind: 'spi', port: 'PA7' },
  { n: 7, name: 'MISO', kind: 'spi', port: 'PA6' },
  { n: 8, name: 'PB7', kind: 'gpio', code: 23 },
];

export const GPIO = HEADER.filter((p) => p.kind === 'gpio');
export const PWM_ROUTE = { 22: 'TIM16 CH1N', 23: 'TIM17 CH1N' };
export const hasPwm = (code) => code in PWM_ROUTE;
export const TX_PINS = [];   // header pins TRANSMIT accepts on fw 1.0.3: none (PA0-PA3 only)
export const canReplay = (code) => TX_PINS.includes(code);
export const pinOf = (code) => GPIO.find((p) => p.code === code) || null;
export const pinName = (code) => { const p = pinOf(code); return p ? p.name : code < 16 ? 'PA' + code : 'PB' + (code - 16); };
export const pinLabel = (code) => { const p = pinOf(code); return p ? `${p.name} · pin ${p.n}` : pinName(code); };

// EMW_OP_PWM 0x70: WRITE 0x01 (pin, u16 LE duty 0..4095, u32 LE Hz; 0 Hz keeps the timer's rate), STOP 0x02 (pin).
const u32le = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
export function pwmWrite(emw, code, duty12, hz = 0) {
  if (!hasPwm(code)) return Promise.reject(new Error(`${pinName(code)} has no PWM output in this firmware.`));
  const d = Math.max(0, Math.min(4095, Math.round(duty12)));
  return emw.call([0x70, 0x01, code, d & 255, d >> 8, ...u32le(Math.max(0, Math.round(hz)))]);
}
export function pwmStop(emw, code) {
  if (!hasPwm(code)) return Promise.reject(new Error(`${pinName(code)} has no PWM output in this firmware.`));
  return emw.call([0x70, 0x02, code]);
}
export const FW_OK = '1.0.3';
