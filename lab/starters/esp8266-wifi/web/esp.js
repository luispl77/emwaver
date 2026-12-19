// Flash an Espressif chip over Web Serial with esptool-js 0.7.0 (vendor/esptool.js). This page: an ESP8266.
//
//   const { chip } = await flashEsp(port, [{ data: Uint8Array, address: 0x0 }], { chipName: 'ESP8266', baudrate: 460800, log, onProgress });
//
// `port` must be CLOSED: esptool-js opens it (at 115200 for the ROM, then switches to `baudrate`) and this closes it again.
// `chipName` is esptool-js's CHIP_NAME ('ESP8266', 'ESP32', 'ESP32-S3', …): any other chip is refused before anything is
// written. Each part is written compressed and checked by MD5 against the chip (the stub's SPI_FLASH_MD5), then the
// board is reset into the new firmware.
import { ESPLoader, Transport } from './vendor/esptool.js';
import { md5hex } from './md5.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function flashEsp(port, files, {
  chipName, baudrate = 460800, flashMode = 'keep', flashFreq = 'keep', flashSize = 'keep',
  log = () => {}, onProgress = () => {}, onConnected = () => {},
} = {}) {
  if (!chipName) throw new Error('chipName is required (the chip this firmware was built for)');
  for (const f of files) if (!(f.data instanceof Uint8Array)) throw new Error('each part must be a Uint8Array (esptool-js 0.7 rejects strings)');
  const transport = new Transport(port, false);
  const loader = new ESPLoader({
    transport, baudrate, romBaudrate: 115200,
    terminal: { clean() {}, writeLine: (s) => log(s), write: (s) => { if (String(s).trim()) log(String(s).trim()); } },
  });
  try {
    const chip = await loader.main();          // opens the port, resets into the ROM (DTR/RTS), syncs, uploads the stub
    if (loader.chip?.CHIP_NAME !== chipName) throw new Error(`this firmware is for ${chipName}, the board is ${chip}`);
    onConnected(chip);
    const sizes = files.map((f) => f.data.length), total = sizes.reduce((a, b) => a + b, 0);
    await loader.writeFlash({
      // 'keep' (the default) writes the images exactly as built: the ESP8266 image's header (byte 2 mode, byte 3
      // size|freq) is what the core chose, and its eboot CRC at 0x1010 covers those bytes.
      fileArray: files.map(({ data, address }) => ({ data, address })),
      flashMode, flashFreq, flashSize, eraseAll: false, compress: true,
      reportProgress: (i, written, size) => {   // written/size count the compressed bytes of part i
        const before = sizes.slice(0, i).reduce((a, b) => a + b, 0);
        onProgress((before + sizes[i] * (size ? written / size : 1)) / total);
      },
      calculateMD5Hash: md5hex,
    });
    // Reset into the new firmware. esptool-js 0.7.0's after('hard_reset') only releases RTS on a USB-UART bridge
    // (it never pulls EN/RST low), so pulse it ourselves: RTS on with DTR off = RST low, GPIO0 high; then RTS off.
    // NodeMCU and Wemos D1 mini wire DTR/RTS to GPIO0/RST the same way the ESP32 DevKit does.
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
