import Link from "next/link";

/**
 * Hardware reference.
 *
 * The old version of this page was the EMWaver Air's spec sheet and full GPIO
 * pinout. That board is retired, and the board replacing it is not an open
 * build — its design files are not published, so there is no pinout to put
 * here. What is public is the specification, which is what this page carries.
 */

const SPECS: [string, string][] = [
  ["MCU", "STM32F042G6U6 · 48 MHz · native USB"],
  ["Sub-GHz radio", "TI CC1101 · 433.05–434.79 MHz"],
  ["Infrared", "38 kHz receiver + high-current emitter"],
  ["Connection", "USB-C plug · class-compliant USB-MIDI"],
  ["Works with", "iPhone and Android · no adapter, no driver"],
  ["Power", "Bus powered — no battery to charge"],
];

export default function HardwareDocPage() {
  return (
    <>
      <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[color:var(--sky)]">
        Hardware
      </div>
      <h1>The EMWaver device</h1>
      <p>
        One board that does two things well: <strong>433 MHz</strong> and{" "}
        <strong>infrared</strong>, on a USB-C plug that seats directly in a phone. It is not
        for sale yet — it is headed for radio certification on the EU 433 MHz band.{" "}
        <Link href="/device">See the device page</Link>.
      </p>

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

      <h2>Why USB-MIDI</h2>
      <p>
        The board enumerates as a class-compliant USB-MIDI device. That is the whole reason
        it works on iOS: Core MIDI accepts a class-compliant MIDI device with no MFi chip and
        no certification, and Android needs no driver. There is no Wi-Fi, no Bluetooth, no
        relay, and nothing to pair.
      </p>

      <h2>Pinout</h2>
      <p>
        Not published. Unlike the earlier EMWaver designs, this board is going through
        certification as a product to sell rather than as an open build, so the schematic,
        pinout, and manufacturing files are not released.
      </p>

      <h2>Updates &amp; recovery</h2>
      <p>
        Firmware goes through the STM32 ROM DFU bootloader, from{" "}
        <Link href="/flash/">the web flasher</Link> on a desktop or an Android phone. Updates
        are destructive: there is no room on a 32 KB part for a bootloader of our own, which
        is also why iOS cannot flash.
      </p>
    </>
  );
}
