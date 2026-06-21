import { CatalogImage } from "@/components/emwaver/CatalogImage";

const BOARD_IMAGE = "/hardware-catalog/hardware/emwaver-v2/IMG_0068.jpg";

const GALLERY: { src: string; alt: string }[] = [
  { src: "/emw-board.png", alt: "EMWaver Air board render" },
  { src: "/hardware-catalog/hardware/emwaver-v2/IMG_0069.jpg", alt: "EMWaver Air in its case" },
  { src: "/hardware-catalog/hardware/emwaver-v2/IMG_0070.jpg", alt: "EMWaver Air case, angled" },
  { src: "/hardware-catalog/hardware/emwaver-v2/IMG_0079.jpg", alt: "EMWaver Air held in hand" },
];

const SPECS: [string, string][] = [
  ["MCU", "ESP32-S3-MINI-1-N8 · dual-core 240 MHz · 8 MB flash · native USB"],
  ["Sub-GHz radio", "EBYTE E07-400M10S (CC1101) · 433 MHz chip antenna"],
  ["Infrared", "IR receiver + dual IR LEDs (38 kHz carrier)"],
  ["Expansion", "8-pin MFRC522 (RC522) RFID header · 2×4 NRF24L01 header"],
  ["Link", "Wi-Fi → outbound wss relay to emwaver.ai"],
  ["Power / USB", "USB-C · 5 V → AMS1117-3.3"],
];

const CORE_PINS: [string, string][] = [
  ["GPIO1", "CC1101 GDO0 (async radio data) · onboard white status LED"],
  ["GPIO2", "CC1101 GDO2 (radio status)"],
  ["GPIO4", "IR transmit — drives the dual IR LEDs"],
  ["GPIO5", "IR receive — demodulator input · red status LED"],
  ["GPIO10", "SPI NSS / CS — CC1101 and module headers"],
  ["GPIO11", "SPI MOSI"],
  ["GPIO12", "SPI SCK"],
  ["GPIO13", "SPI MISO"],
  ["GPIO19 / GPIO20", "Native USB D− / D+ (USB-C)"],
];

const CC1101_PINS: [string, string][] = [
  ["CSN", "GPIO10 (shared SPI chip-select)"],
  ["SCK", "GPIO12"],
  ["MOSI", "GPIO11"],
  ["MISO / GDO1", "GPIO13"],
  ["GDO0", "GPIO1"],
  ["GDO2", "GPIO2"],
  ["ANT", "433 MHz chip antenna"],
];

const RFID_HEADER: [string, string][] = [
  ["3V3 / GND", "Power"],
  ["SCK / MOSI / MISO", "GPIO12 / GPIO11 / GPIO13"],
  ["NSS", "GPIO10"],
  ["GPIO6 / GPIO7 / GPIO9", "Spare lines — RST / IRQ / aux"],
];

const NRF_HEADER: [string, string][] = [
  ["3V3 / GND", "Power"],
  ["SCK / MOSI / MISO", "GPIO12 / GPIO11 / GPIO13"],
  ["GPIO14 / GPIO15 / GPIO16", "CE / CSN / IRQ (module-dependent)"],
];

function PinTable({ left, rows }: { left: string; rows: [string, string][] }) {
  return (
    <table>
      <thead>
        <tr>
          <th style={{ width: "38%" }}>{left}</th>
          <th>Function</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([a, b]) => (
          <tr key={a}>
            <td>
              <code>{a}</code>
            </td>
            <td>{b}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function HardwareDocPage() {
  return (
    <>
      <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[color:var(--sky)]">
        Hardware
      </div>
      <h1>EMWaver Air</h1>
      <p>
        EMWaver Air is the single supported board — an all-in-one ESP32-S3 with a CC1101
        sub-GHz radio, infrared RX/TX, and SPI/I²C/UART expansion. The pinout below is the
        REV 1.0 design.
      </p>

      <div className="not-prose my-6 overflow-hidden rounded-2xl border border-[color:var(--line)] bg-[color:var(--image-well)]">
        <div className="relative aspect-[4/3] w-full">
          <CatalogImage src={BOARD_IMAGE} alt="EMWaver Air board" className="h-full w-full object-cover" />
        </div>
      </div>

      <h2>Specifications</h2>
      <table>
        <tbody>
          {SPECS.map(([k, v]) => (
            <tr key={k}>
              <td style={{ width: "30%" }}>
                <strong>{k}</strong>
              </td>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Gallery</h2>
      <div className="not-prose my-4 grid grid-cols-2 gap-3">
        {GALLERY.map((g) => (
          <div
            key={g.src}
            className="overflow-hidden rounded-xl border border-[color:var(--line)] bg-[color:var(--image-well)]"
          >
            <div className="relative aspect-[4/3] w-full">
              <CatalogImage src={g.src} alt={g.alt} className="h-full w-full object-cover" />
            </div>
          </div>
        ))}
      </div>

      <h2>Core pinout</h2>
      <p>The fixed-function GPIOs used by the firmware.</p>
      <PinTable left="GPIO" rows={CORE_PINS} />

      <h2>CC1101 sub-GHz radio</h2>
      <p>
        The EBYTE E07-400M10S (CC1101) shares the SPI bus; GDO0 carries the async OOK data
        the sampler reads. The on-board white LED follows GDO0, so radio activity is visible.
      </p>
      <PinTable left="CC1101" rows={CC1101_PINS} />

      <h2>Expansion headers</h2>
      <p>
        Two module headers break out the SPI bus and spare GPIOs. The 8-pin header fits an
        MFRC522 (RC522) RFID reader and the 2×4 header fits an NRF24L01 radio — or wire up
        any custom SPI/I²C/UART hardware of your own.
      </p>
      <h3>RFID header (MFRC522 / RC522)</h3>
      <PinTable left="Pin" rows={RFID_HEADER} />
      <h3>NRF24L01 header (2×4)</h3>
      <PinTable left="Pin" rows={NRF_HEADER} />

      <h2>USB &amp; power</h2>
      <ul>
        <li>
          <strong>USB-C (native)</strong> — D−/D+ on GPIO19/20 for USB device emulation,
          flashing, and recovery.
        </li>
        <li>
          <strong>USB-serial</strong> — a CH340 path to the UART0 console for USB debugging.
        </li>
        <li>
          <strong>Power</strong> — 5 V in, regulated to 3.3 V by an AMS1117-3.3.
        </li>
      </ul>

      <h2>Updates &amp; recovery</h2>
      <p>
        The Air updates over the air (A/B partitions with rollback). USB-C is only needed
        for first-time provisioning, factory flashing, or recovery — there is no manual
        build/flash loop.
      </p>
    </>
  );
}
