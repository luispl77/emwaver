// Serial console over a Web Serial port: open at a baud rate, text in, lines out.
// The flasher needs the port closed, so the page closes this before flashing and reopens it after.
export class SerialConsole {
  constructor({ onText = () => {}, onClose = () => {} } = {}) {
    this.onText = onText; this.onClose = onClose;
    this.port = null; this.reader = null; this.closing = false; this.loop = null;
  }
  get isOpen() { return !!this.port; }

  async open(port, baudRate = 115200) {
    if (this.port) return;
    await port.open({ baudRate });
    this.port = port; this.closing = false;
    this.loop = this.readLoop();
  }

  async readLoop() {
    const dec = new TextDecoder();
    let error = null;
    try {
      while (this.port && this.port.readable && !this.closing) {
        this.reader = this.port.readable.getReader();
        try {
          for (;;) {
            const { value, done } = await this.reader.read();
            if (done) break;
            const t = dec.decode(value, { stream: true });
            if (t) this.onText(t);
          }
        } catch (e) { if (!this.closing) error = e; }   // a framing/parity error is not fatal: loop again
        finally { try { this.reader.releaseLock(); } catch {} this.reader = null; }
        if (error && !this.port?.readable) break;
        error = null;
      }
    } catch (e) { error = e; }
    if (!this.closing) { const p = this.port; this.port = null; try { await p?.close(); } catch {} this.onClose(error); }
  }

  async close() {
    const p = this.port; if (!p) return;
    this.closing = true;
    try { if (this.reader) await this.reader.cancel(); } catch {}
    try { await this.loop; } catch {}
    this.port = null;
    try { await p.close(); } catch {}
  }

  async send(text) {
    if (!this.port || !this.port.writable) throw new Error('port is not open');
    const w = this.port.writable.getWriter();
    try { await w.write(new TextEncoder().encode(text)); } finally { w.releaseLock(); }
  }
}
