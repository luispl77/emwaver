import Link from "next/link";

export default function FlashingTutorial() {
  return (
    <>
      <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[color:var(--sky)]">
        Tutorial
      </div>
      <h1>Flash or recover over Web Serial</h1>
      <p>
        The EMWaver Air ships pre-flashed and updates itself over the air, so you usually
        never touch a cable. You only need this for <strong>factory flashing</strong> or{" "}
        <strong>recovery</strong> — for example if an update was interrupted. It all happens
        in the browser over USB; there are no drivers or toolchains to install.
      </p>

      <h2>What you need</h2>
      <ul>
        <li>A Chromium-based browser (Chrome or Edge) — Web Serial isn&apos;t in Safari or Firefox.</li>
        <li>A USB-C cable and your EMWaver Air.</li>
        <li>The firmware or recovery image (linked from the flasher).</li>
      </ul>

      <h2>Steps</h2>
      <ol>
        <li>
          <strong>Open the flasher</strong> in a Chromium browser. Web Serial talks to the
          device directly from the page — nothing is installed.
        </li>
        <li>
          <strong>Connect the Air</strong> over USB-C. If it&apos;s stuck, hold the boot
          button while plugging in to force the bootloader.
        </li>
        <li>
          <strong>Click Connect</strong> and pick the Air&apos;s serial port from the browser
          prompt.
        </li>
        <li>
          <strong>Select the image and flash.</strong> Choose the firmware (or the minimal
          recovery image) and start. Keep the cable connected until it finishes.
        </li>
        <li>
          <strong>Let it reboot.</strong> The Air restarts, rejoins Wi-Fi, and dials back to
          emwaver.ai. When it shows <em>connected</em> in the browser, you&apos;re done.
        </li>
      </ol>

      <h2>Notes</h2>
      <ul>
        <li>
          Normal updates are <strong>over the air</strong> (A/B partitions with rollback) —
          USB flashing is the recovery floor, not the routine path.
        </li>
        <li>
          First-time Wi-Fi setup uses the SoftAP captive portal, not a cable. See the{" "}
          <Link href="/docs">overview</Link> for the full quick start.
        </li>
      </ul>

      <p>
        Next, try <Link href="/docs/tutorials/433-mhz">Capture &amp; replay a 433 MHz signal</Link>.
      </p>
    </>
  );
}
