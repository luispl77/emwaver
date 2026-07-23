import Link from "next/link";

export default function DocsIndex() {
  return (
    <>
      <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[color:var(--sky)]">
        Documentation
      </div>
      <h1>Start with the device, not the toolchain.</h1>
      <p>
        EMWaver Air is a cloud-connected signal lab. Power it on, open{" "}
        <strong>emwaver.ai</strong> in your browser, and start capturing, decoding, and
        replaying real RF and infrared — no app to install, no firmware to build, no
        drivers to hunt.
      </p>

      <h2>Quick start</h2>
      <ol>
        <li>
          <strong>Get a board</strong> — the EMWaver Air (ESP32-S3 · CC1101 433 MHz ·
          IR RX/TX) ships pre-flashed for the all-in-one experience, or flash
          the firmware onto any ESP32-S3 you already own.{" "}
          <Link href="/device">See the device</Link>.
        </li>
        <li>
          <strong>Power on &amp; join Wi-Fi</strong> — on first boot the Air opens a SoftAP
          captive portal. Connect from any phone or laptop and pick your network — no app,
          no cable.
        </li>
        <li>
          <strong>Open emwaver.ai &amp; pair</strong> — the Air dials a secure WebSocket to
          emwaver.ai and a relay pairs it to your browser. When it shows{" "}
          <em>connected</em>, you&apos;re live.
        </li>
        <li>
          <strong>Open a workspace</strong> — pick <strong>Sub-GHz</strong> or{" "}
          <strong>Infrared</strong>. The web app renders the controls and plots the signal
          live.
        </li>
      </ol>

      <h2>What you can do</h2>
      <ul>
        <li>
          <strong>Sub-GHz</strong> — capture, inspect, and retransmit 433 MHz OOK signals
          through the on-board CC1101 radio.
        </li>
        <li>
          <strong>Infrared</strong> — record remote codes on the IR receiver and replay
          them through the dual IR LEDs.
        </li>
      </ul>

      <h2>How it works</h2>
      <p>
        The Air owns the microsecond-tight hardware loop — RMT/DMA-clocked capture and
        replay — so timing never sits on the network. Everything else lives in the browser:
        the Sub-GHz and Infrared workspaces render the controls, plot the signal, and store
        your captures.
      </p>
      <p>
        The link is a device-initiated outbound <code>wss</code> connection to emwaver.ai. A
        relay pairs your Air to your browser, so there are no inbound ports, no port
        forwarding, and you can reach the device from across the room or across the world.
      </p>

      <h2>Updates</h2>
      <p>
        The Air updates over the air — A/B partitions with rollback — so there is no manual
        firmware build or flash loop. USB-C is used only for first-time provisioning,
        factory flashing, and recovery.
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
    title: "EMWaver Air hardware",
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
