// The fake Optiboot board of lab/tests/flashers/ with fw/led/led.ino's protocol as its "sketch" (same step tables,
// same reporting rule), for the page test. resetOnOpen: opening the port restarts the sketch (the Uno's DTR reset).
import { FakeOptiboot } from '/__fake/fake-optiboot.mjs';

const STEPS = { blink: [1, 1], heart: [1, 1, 1, 5], sos: [1, 1, 1, 1, 1, 3, 3, 1, 3, 1, 3, 3, 1, 1, 1, 1, 1, 7] };
const NAMES = ['steady', 'blink', 'heart', 'sos'];

export class FakeLedUno extends FakeOptiboot {
  constructor({ flashed = false, resetOnOpen = true, ...o } = {}) {
    super(o);
    if (flashed) this.flash[0] = 0x0c;
    this.resetOnOpen = resetOnOpen;
    this.cmds = [];
    this.s = { on: true, pattern: 'blink', ms: 500 };
    this.running = false; this.led = false; this.saidBlink = false; this.stepTimer = null; this.idx = 0;
  }
  async open(o) {
    await super.open(o);
    if (this.resetOnOpen) setTimeout(() => { if (!this.inBoot && this.running) { this.stopApp(); this.startApp(); } else if (!this.inBoot && this.flash[0] !== 0xff) this.startApp(); }, 300);
  }
  say(s) { this.emit(new TextEncoder().encode(s + '\r\n'), 115200); }
  startApp() {
    if (this.dead || this.flash[0] === 0xff) return;
    this.log.push('app'); this.running = true; this.appTimer = 1;   // appTimer truthy: receive() routes to the sketch
    this.say('hello uno-led 1'); this.state(); this.restart();
  }
  stopApp() { this.running = false; this.appTimer = null; clearTimeout(this.stepTimer); }
  unit() { return this.s.pattern === 'heart' ? Math.floor(this.s.ms / 8) : Math.floor(this.s.ms / 2); }
  quiet() { return this.s.on && this.s.pattern !== 'steady' && this.unit() < 100; }
  setLed(v, force) {
    const changed = v !== this.led; this.led = v;
    if (this.quiet()) { if (!this.saidBlink || force) { this.say('led blink'); this.saidBlink = true; } }
    else if (changed || force) this.say(v ? 'led 1' : 'led 0');
  }
  restart() {
    clearTimeout(this.stepTimer); this.idx = 0; this.saidBlink = false; this.setLed(this.s.on, true);
    const tick = () => {
      if (!this.running || !this.s.on || this.s.pattern === 'steady') return;
      const st = STEPS[this.s.pattern];
      this.stepTimer = setTimeout(() => { this.idx = (this.idx + 1) % st.length; this.setLed(this.idx % 2 === 0, false); tick(); }, st[this.idx] * this.unit());
    };
    tick();
  }
  state() { this.say(`state ${this.s.on ? 1 : 0} ${this.s.pattern} ${this.s.ms}`); }
  receive(chunk) {
    if (!(this.running && this.openBaud === 115200)) return super.receive(chunk);
    for (const c of chunk) {
      if (c === 10) { this.command(this.lineBuf.trim()); this.lineBuf = ''; }
      else if (c !== 13) this.lineBuf += String.fromCharCode(c);
    }
  }
  command(l) {
    this.cmds.push(l);
    const changed = () => { this.state(); this.restart(); };
    if (l === '?') { this.state(); this.setLed(this.led, true); return; }
    if (l === 'on') { this.s.on = true; return changed(); }
    if (l === 'off') { this.s.on = false; return changed(); }
    let m;
    if ((m = /^rate (\d+)$/.exec(l))) { this.s.ms = Math.min(2000, Math.max(50, +m[1])); return changed(); }
    if ((m = /^pattern (\w+)$/.exec(l)) && NAMES.includes(m[1])) { this.s.pattern = m[1]; return changed(); }
    if (l) this.say('err unknown command: ' + l);
  }
}
