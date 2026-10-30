// Probe: does esptool-js 0.7.0 after('hard_reset') reset a USB-UART DevKit (EN pulse via RTS)?
import { ESPLoader, Transport } from '../../templates/esp32-devkit/web/vendor/esptool.js';
import { md5hex } from '../../templates/esp32-devkit/web/md5.js';
import { FakeESP32 } from './fake-esp32.mjs';

const dev = new FakeESP32({ md5: md5hex });
const signals = [];
const orig = dev.setSignals.bind(dev);
dev.setSignals = async (s) => { signals.push(JSON.stringify(s)); return orig(s); };
const transport = new Transport(dev, false);
const loader = new ESPLoader({ transport, baudrate: 115200, terminal: { clean() {}, write() {}, writeLine() {} } });
await loader.main();
signals.length = 0;
await loader.after('hard_reset');
console.log('signals during after(hard_reset):', signals.join(' '));
console.log('fake events:', dev.events.join(', '), '→ mode now', dev.mode);
await transport.disconnect();
