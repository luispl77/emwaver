import Link from "next/link";

export default function DocsIndex() {
  return (
    <>
      <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[color:var(--sky)]">
        Documentation
      </div>
      <h1>Start with the device, not the toolchain.</h1>
      <p>
        EMWaver is a pocket signal lab. Plug the board into your phone, open the app, and
        start capturing, decoding, and replaying real RF and infrared — no adapter, no
        driver, no account.
      </p>

      <h2>Quick start</h2>
      <ol>
        <li>
          <strong>Get the device</strong> — one board (STM32F042 · CC1101 433 MHz · IR
          RX/TX) on a USB-C plug.{" "}
          <Link href="/device">See the device</Link>.
        </li>
        <li>
          <strong>Plug it into your phone</strong> — it seats directly in a USB-C phone and
          comes up as a class-compliant MIDI device. Nothing to pair and nothing to
          provision.
        </li>
        <li>
          <strong>Open the app</strong> — iPhone or Android. The Home screen shows the
          connection, the board, and the firmware version.
        </li>
        <li>
          <strong>Pick a screen</strong> — <strong>Remotes</strong>,{" "}
          <strong>Sampler</strong>, <strong>Sub-GHz</strong>, or <strong>Packet</strong>.
        </li>
      </ol>

      <h2>What you can do</h2>
      <ul>
        <li>
          <strong>Remotes</strong> — search a bundled catalogue of 14,847 remotes across
          1,228 brands, pick your brand and model, and press the keys. Nothing is fetched;
          the catalogue is in the app. Or point a remote at the receiver and learn a key
          directly.
        </li>
        <li>
          <strong>Sub-GHz</strong> — capture, inspect, and retransmit 433 MHz OOK signals
          through the on-board CC1101 radio.
        </li>
        <li>
          <strong>Packet</strong> — fixed-length packet transmit and receive, with RSSI and
          link quality on every frame.
        </li>
      </ul>

      <h2>How it works</h2>
      <p>
        The board owns the microsecond-tight hardware loop, so timing never sits on a link.
        The apps orchestrate: they send opcodes and render what comes back. The CC1101
        register maths lives in firmware precisely so the two apps cannot drift apart.
      </p>
      <p>
        The transport is class-compliant <strong>USB-MIDI</strong>, which is what makes this
        work on iOS at all — Core MIDI accepts it with no MFi chip and no certification, and
        Android needs no driver. Remotes, captured signals, and device state stay on your
        phone, and the apps make no network calls at all — remote codes ship inside the
        app and are decoded on the phone.
      </p>

      <h2>Updates</h2>
      <p>
        Firmware updates run through the STM32 ROM DFU bootloader, from{" "}
        <Link href="/flash/">the web flasher</Link> on a desktop or an Android phone.
        Updates are destructive — there is no room on this part for a bootloader of our own,
        which is also why iOS cannot flash.
      </p>

      <h2>What to read next</h2>
      <div className="mt-4 overflow-hidden rounded-2xl border border-[color:var(--line)]">
        {NEXT_LINKS.map((link, i) => (
          <Link
            key={link.href}
            href={link.href}
            className={`group flex items-center justify-between gap-4 px-5 py-4 no-underline transition hover:bg-[color:var(--surface-2)]${
              i > 0 ? " border-t border-[color:var(--line)]" : ""
            }`}
          >
            <div>
              <div className="text-base font-semibold text-[color:var(--ink)]">{link.title}</div>
              <div className="mt-0.5 text-sm text-[color:var(--ink-dim)]">{link.desc}</div>
            </div>
            <span className="shrink-0 text-sm font-medium text-[color:var(--ink-dim)] transition group-hover:translate-x-0.5 group-hover:text-[color:var(--ink)]">
              →
            </span>
          </Link>
        ))}
      </div>
    </>
  );
}

const NEXT_LINKS = [
  {
    href: "/docs/hardware",
    title: "The hardware",
    desc: "Board specs, the CC1101 sub-GHz radio, the IR pins, and open design files.",
  },
  {
    href: "/docs/tutorials",
    title: "Step-by-step walkthroughs",
    desc: "CC1101 433 MHz capture and replay, and IR record and retransmit.",
  },
  {
    href: "/docs/community",
    title: "Get support and discuss builds",
    desc: "Join the Continual community on Discord for troubleshooting, ideas, and EMWaver discussion.",
  },
];
