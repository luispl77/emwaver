import Link from "next/link";

export default function FlashingTutorial() {
  return (
    <>
      <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[color:var(--sky)]">
        Tutorial
      </div>
      <h1>Flash or recover over WebUSB</h1>
      <p>
        Firmware updates go through the STM32 ROM DFU bootloader, driven from{" "}
        <Link href="/flash/">the web flasher</Link> in the browser. Nothing is installed —
        the page talks to the board over WebUSB and pushes the image from there.
      </p>

      <h2>What you need</h2>
      <ul>
        <li>
          A Chromium-based browser (Chrome or Edge) — WebUSB is not in Safari or Firefox.
          That means a desktop, or an Android phone. <strong>iOS cannot flash.</strong>
        </li>
        <li>The board, and a way to plug it into that machine.</li>
        <li>
          A <code>.bin</code> built from <code>stm/emwaver-firmware</code>.
        </li>
      </ul>

      <h2>Steps</h2>
      <ol>
        <li>
          <strong>Put the board in DFU mode.</strong> In the app, open the terminal on the
          Home screen and run <code>dfu</code>. The board re-enumerates as an STM32 device
          in bootloader mode.
        </li>
        <li>
          <strong>Open the flasher</strong> in a Chromium browser and click Connect. Pick
          the STM32 BOOTLOADER device from the browser prompt.
        </li>
        <li>
          <strong>Choose the firmware file.</strong> It is read in your browser and written
          straight to the board — it is never uploaded anywhere.
        </li>
        <li>
          <strong>Flash and wait.</strong> The image is written to <code>0x08000000</code>
          and verified. Keep it connected until it finishes.
        </li>
        <li>
          <strong>Let it restart.</strong> The board reboots into the new firmware and the
          app picks it up again on the Home screen.
        </li>
      </ol>

      <h2>Notes</h2>
      <ul>
        <li>
          Updates are <strong>destructive</strong>. There is no room on a 32 KB part for a
          bootloader of our own, so the ROM bootloader is the only path — an interrupted
          flash means flashing again, not a rollback.
        </li>
        <li>
          There is no over-the-air update and nothing to provision. The board has no Wi-Fi.
        </li>
      </ul>

      <p>
        Next, try <Link href="/docs/tutorials/433-mhz">Capture &amp; replay a 433 MHz signal</Link>.
      </p>
    </>
  );
}
