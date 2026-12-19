// Flash a classic ESP32 over Web Serial with esptool-js 0.7.0 (vendor/esptool.js).
//
//   const { chip } = await flashEsp32(port, [{ data: Uint8Array, address: 0x1000 }, …], { baudrate: 921600, log, onProgress });
//
// `port` must be CLOSED: esptool-js opens it (at 115200 for the ROM, then switches to `baudrate`) and this closes it again.
// Each part is written compressed and checked by MD5 against the chip, then the board is reset into the new firmware.
import { ESPLoader, Transport } from './vendor/esptool.js';
import { md5hex } from './md5.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function flashEsp32(port, files, {
  baudrate = 921600, chipName = 'ESP32', flashMode = 'keep', flashFreq = 'keep', flashSize = 'keep',
  log = () => {}, onProgress = () => {}, onConnected = () => {},
} = {}) {
  for (const f of files) if (!(f.data instanceof Uint8Array)) throw new Error('each part must be a Uint8Array (esptool-js 0.7 rejects strings)');
  const transport = new Transport(port, false);
  const loader = new ESPLoader({
    transport, baudrate, romBaudrate: 115200,
    terminal: { clean() {}, writeLine: (s) => log(s), write: (s) => { if (String(s).trim()) log(String(s).trim()); } },
  });
  try {
    const chip = await loader.main();          // opens the port, resets into the ROM (DTR/RTS), syncs, uploads the stub
    if (chipName && loader.chip?.CHIP_NAME !== chipName) throw new Error(`this firmware is for ${chipName}, the board is ${chip}`);
    onConnected(chip);
    const sizes = files.map((f) => f.data.length), total = sizes.reduce((a, b) => a + b, 0);
    await loader.writeFlash({
      fileArray: files.map(({ data, address }) => ({ data, address })),
      flashMode, flashFreq, flashSize, eraseAll: false, compress: true,
      reportProgress: (i, written, size) => {   // written/size count the compressed bytes of part i
        const before = sizes.slice(0, i).reduce((a, b) => a + b, 0);
        onProgress((before + sizes[i] * (size ? written / size : 1)) / total);
      },
      calculateMD5Hash: md5hex,
    });
    // Reset into the new firmware. esptool-js 0.7.0's after('hard_reset') only releases RTS on a USB-UART bridge
    // (it never pulls EN low), so pulse EN ourselves: RTS on with DTR off = EN low, IO0 high; then RTS off.
    await transport.setDTR(false);
    await transport.setRTS(true);
    await sleep(120);
    await transport.setRTS(false);
    log('hard reset via RTS');
    return { chip };
  } finally {
    try { await transport.disconnect(); } catch {}
  }
}
