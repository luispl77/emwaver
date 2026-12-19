// A fake board running fw/wifi_scan/wifi_scan.ino, for the page test (test/page.test.mjs). It is the flasher tests'
// FakeESP32 / FakeESP8266 (lab/tests/flashers/: auto-reset circuit, ROM, stub, flash) with the blink app replaced by
// the scanner's serial protocol. Same file in esp32-wifi and esp8266-wifi. Runs in Chromium.
//   new (wifiBoard(FakeESP32, 'esp32'))({ md5, preflashed: true })   preflashed: the scanner already runs at power-up
// Records every command line it gets in .cmds.

// What the scanner would hear: [rssi, channel, enc, bssid, ssid]. Unsorted on purpose (the page sorts).
export const NETS = {
  esp32: [
    [-71, 6, 'wpa2', '3C:84:6A:11:22:33', 'Vodafone-5A2C'],
    [-48, 1, 'wpa2-wpa3', 'A4:2B:B0:10:20:30', 'Casa da Ana'],
    [-83, 11, 'open', '02:1A:11:F0:00:01', 'Cafe Central Free Wi-Fi'],
    [-62, 6, 'wpa2', 'A4:2B:B0:10:20:31', ''],
    [-77, 11, 'wpa3', '7C:10:C9:AA:BB:CC', 'Lab 3'],
    [-90, 13, 'wep', '00:11:22:33:44:55', 'oldrouter'],
    [-66, 1, 'wpa2-ent', 'F0:9F:C2:01:02:03', 'eduroam'],
    [-55, 6, 'wpa-wpa2', 'B0:4E:26:9A:8B:7C', 'Caf\u00e9  2.4  \u2615'],
  ],
  esp8266: [
    [-71, 6, 'wpa2', '3C:84:6A:11:22:33', 'Vodafone-5A2C'],
    [-48, 1, 'wpa2', 'A4:2B:B0:10:20:30', 'Casa da Ana'],
    [-83, 11, 'open', '02:1A:11:F0:00:01', 'Cafe Central Free Wi-Fi'],
    [-62, 6, 'wpa2', 'A4:2B:B0:10:20:31', ''],
    [-90, 13, 'wep', '00:11:22:33:44:55', 'oldrouter'],
    [-55, 6, 'wpa-wpa2', 'B0:4E:26:9A:8B:7C', 'Caf\u00e9  2.4  \u2615'],
  ],
};

export function wifiBoard(Base, chip) {
  const APP_AT = chip === 'esp8266' ? [0x0, 0x1000] : [0x1000, 0x10000];
  return class FakeWifiBoard extends Base {
    constructor({ preflashed = false, ...opts } = {}) {
      super(opts);
      this.cmds = []; this.scanning = false; this.running = false; this.scanMs = 400;
      if (preflashed) { for (const a of APP_AT) this.flash[a] = 0xe9; this.boot(false); }   // powered up running it
    }
    boot(download) {
      super.boot(download);
      this.running = false; this.scanning = false;
      if (download || !this.timer) return;     // ROM, or a blank flash
      this.stopApp();                          // not the blink app: the scanner
      this.running = true; this.lineBuf = '';
      setTimeout(() => this.emitText(`\r\nhello wifi-scanner 1.0 ${chip}\r\n`), 10);
    }
    receive(chunk) {
      if (this.mode !== 'app' || !this.running) return super.receive(chunk);
      if (this.openBaud !== this.baud) return;
      for (const c of chunk) {
        if (c === 10) { this.appCommand(this.lineBuf.trim()); this.lineBuf = ''; }
        else if (c !== 13 && this.lineBuf.length < 64) this.lineBuf += String.fromCharCode(c);
      }
    }
    appCommand(cmd) {
      if (!cmd) return;
      this.cmds.push(cmd);
      if (cmd === '?') return this.emitText(this.scanning ? 'state scanning\r\n' : 'state idle\r\n');
      if (cmd !== 'scan') return this.emitText(`err unknown ${cmd}\r\n`);
      if (this.scanning) return this.emitText('scan busy\r\n');
      this.scanning = true; this.emitText('scan start\r\n');
      setTimeout(() => {
        if (!this.running) return;
        const nets = NETS[chip];
        this.emitText(nets.map(([r, ch, e, b, s]) => `net ${r} ${ch} ${e} ${b}${s ? ' ' + s : ''}\r\n`).join('') + `scan done ${nets.length}\r\n`);
        this.scanning = false;
      }, this.scanMs);
    }
  };
}
