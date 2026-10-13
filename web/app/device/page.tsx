import Image from "next/image";
import Link from "next/link";
import { SiteHeader } from "@/components/emwaver/SiteHeader";
import { LAB_URL } from "@/lib/emwaver/lab";
import { STORE, storeOpen } from "@/lib/emwaver/store";

export const metadata = {
  title: "The EMWaver device",
  description:
    "One pocket-sized board: 433 MHz sub-GHz radio and infrared, in a USB-C plug that goes straight into your phone.",
};

/**
 * One device, one page.
 *
 * The Air and the Carrier are gone. What is coming is a single merged board:
 * the ISM Waver's 433 MHz radio and the Infrared Waver's IR block on one PCB,
 * with the second antenna branch removed to make room. No GPIO headers, no
 * Wi-Fi, no relay — a USB-C plug that seats directly in a phone.
 *
 * Design files are not published for this one. The picture is the real layout,
 * rendered from the private EasyEDA source with no parts placed.
 */

const SPECS: { label: string; value: string }[] = [
  { label: "Radio", value: "TI CC1101 — 433.05–434.79 MHz" },
  { label: "Infrared", value: "38 kHz receiver + high-current emitter" },
  { label: "Capture", value: "Raw OOK and IR timing, microsecond-precise" },
  { label: "MCU", value: "STM32F042G6U6, 48 MHz, native USB" },
  { label: "Connection", value: "USB-C plug, class-compliant USB-MIDI" },
  { label: "Works with", value: "iPhone and Android, no adapter, no driver" },
  { label: "Power", value: "Bus powered — no battery to charge" },
];

const SCREENS = ["Home", "Remotes", "Sampler", "Sub-GHz", "Packet"];

const COMPARISON: [string, string, string, string][] = [
  ["Interface", "Your phone's screen — live timing charts", "128×64 monochrome screen", "External serial monitor or display"],
  ["Sub-GHz + IR", "CC1101 433 MHz + IR RX/TX built in", "Sub-GHz + IR built in", "Add modules and wiring yourself"],
  ["Control", "Native iPhone and Android apps", "Handheld, on-device only", "USB-tethered to a host"],
  ["Workflow", "Purpose-built Sub-GHz + IR screens", "Apps you build and install", "Sketch compile/upload loop"],
  ["Carry", "USB-C plug — pocket-sized, bus powered", "Handheld with a battery to charge", "Board, cables and a host"],
];

const DOES: { title: string; body: string }[] = [
  {
    title: "Infrared remotes",
    body:
      "Search 14,847 remotes across 1,228 brands — the whole catalogue ships inside the app, so it works with no signal and nothing is fetched. Pick your brand and model and the keys appear as a grid you can press. Or point a remote at it and learn a key directly.",
  },
  {
    title: "Sub-GHz capture and replay",
    body:
      "Capture the raw 433 MHz waveform off the air, look at the timing, and send it back out. The full CC1101 register model is there when you want it.",
  },
  {
    title: "Packet mode",
    body: "Fixed-length packet transmit and receive, with RSSI and link quality on every frame.",
  },
];

export default function DevicePage() {
  return (
    <div className="min-h-screen bg-[color:var(--paper)]">
      <SiteHeader />

      <main className="mx-auto w-full max-w-5xl px-6 pb-24 pt-12">
        <section className="pb-14">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.28em] text-[color:var(--aqua)]">
            {storeOpen ? "Available now" : "Coming soon"}
          </div>

          <p className="mt-4 max-w-2xl rounded-xl border border-[color:var(--line)] bg-[color:var(--copper-tint)] px-4 py-3 text-sm leading-6 text-[color:var(--ink)]">
            The device is not for sale yet. What you can use today is{" "}
            <a
              href={LAB_URL}
                            className="font-semibold text-[color:var(--sky)] underline underline-offset-4"
            >
              EMWaver Lab
            </a>
            , the web bench where an agent builds firmware and apps for STM32, Arduino and ESP32
            boards (early access).
          </p>

          <h1 className="mt-5 text-4xl font-semibold tracking-tight text-[color:var(--ink)] md:text-5xl">
            The EMWaver device
          </h1>

          <p className="mt-5 max-w-2xl text-lg leading-relaxed text-[color:var(--ink-dim)]">
            One board that does two things well: <strong>433 MHz</strong> and{" "}
            <strong>infrared</strong>. It plugs straight into your phone — no cable, no adapter, no
            driver, no account. Small enough to forget it is in your pocket.
          </p>

          <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[color:var(--ink-dim)]">
            It speaks class-compliant USB-MIDI, which is the trick that makes it work on iOS at all:
            no MFi chip, no certification, no Bluetooth pairing. iPhone and Android see it the moment
            it is plugged in.
          </p>

          {storeOpen ? (
            <>
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <a
                  href={STORE.checkoutUrl!}
                  className="rounded-full bg-[color:var(--aqua)] px-5 py-2.5 text-sm font-semibold text-[color:var(--paper)] transition hover:opacity-90"
                >
                  Buy — {STORE.priceLabel}
                </a>
                <Link
                  href="/docs/"
                  className="rounded-full border border-[color:var(--line)] px-5 py-2.5 text-sm font-semibold text-[color:var(--ink)] transition hover:border-[color:var(--ink)]"
                >
                  Read the docs
                </Link>
              </div>
              <p className="mt-6 text-sm text-[color:var(--ink-dim)]">
                Checkout is handled by Stripe. Ships from Portugal; delivery cost is shown at checkout
                before you pay. See the{" "}
                <Link href="/terms/" className="underline underline-offset-4">
                  terms of sale
                </Link>{" "}
                for returns and the 14-day right of withdrawal.
              </p>
            </>
          ) : (
            <>
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Link
                  href="/support/"
                  className="rounded-full bg-[color:var(--ink)] px-5 py-2.5 text-sm font-semibold text-[color:var(--paper)] transition hover:opacity-90"
                >
                  Get told when it ships
                </Link>
                <Link
                  href="/docs/"
                  className="rounded-full border border-[color:var(--line)] px-5 py-2.5 text-sm font-semibold text-[color:var(--ink)] transition hover:border-[color:var(--ink)]"
                >
                  Read the docs
                </Link>
              </div>

              <p className="mt-6 text-sm text-[color:var(--ink-dim)]">
                Not for sale yet. The board is headed for radio certification on the EU 433 MHz band,
                and the apps are being finished against the existing prototypes.
              </p>
            </>
          )}

          <figure className="mt-10">
            <div className="relative aspect-[16/11] w-full overflow-hidden rounded-2xl border border-[color:var(--line)] bg-black">
              <Image
                src="/emwaver-board.webp"
                alt="The EMWaver board layout: chip antenna, CC1101 radio, STM32, IR emitter and receiver, USB-C"
                fill
                unoptimized
                priority
                sizes="(min-width: 1024px) 64rem, 100vw"
                className="object-contain"
              />
            </div>
            <figcaption className="mt-3 text-sm text-[color:var(--ink-dim)]">
              The board as laid out, rendered from its design files, before parts are placed. About
              25 × 50 mm. The 433 MHz chip antenna runs along one arm, the IR emitter sits at the tip
              of the other, and the USB-C plug is at the far end.
            </figcaption>
          </figure>
        </section>

        <section className="border-t border-[color:var(--line)] py-14">
          <h2 className="text-2xl font-semibold tracking-tight text-[color:var(--ink)]">
            What it does
          </h2>
          <div className="mt-8 grid gap-8 md:grid-cols-3">
            {DOES.map((item) => (
              <div key={item.title}>
                <h3 className="text-base font-semibold text-[color:var(--ink)]">{item.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[color:var(--ink-dim)]">
                  {item.body}
                </p>
              </div>
            ))}
          </div>
        </section>

        <section className="border-t border-[color:var(--line)] py-14">
          <h2 className="text-2xl font-semibold tracking-tight text-[color:var(--ink)]">
            Specifications
          </h2>
          <dl className="mt-8 grid gap-x-10 gap-y-5 sm:grid-cols-2">
            {SPECS.map((spec) => (
              <div key={spec.label} className="border-b border-[color:var(--line)] pb-4">
                <dt className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-[color:var(--ink-dim)]">
                  {spec.label}
                </dt>
                <dd className="mt-1.5 text-[15px] text-[color:var(--ink)]">{spec.value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="border-t border-[color:var(--line)] py-14">
          <h2 className="text-2xl font-semibold tracking-tight text-[color:var(--ink)]">
            Two apps, nothing in the cloud
          </h2>
          <p className="mt-5 max-w-2xl text-[15px] leading-relaxed text-[color:var(--ink-dim)]">
            The iPhone and Android apps have the same five screens: {SCREENS.join(", ")}. Remotes,
            captured signals and device state stay on your phone. There is nothing to pair, no
            account to make, and the apps make no network calls at all.
          </p>
        </section>

        <section className="border-t border-[color:var(--line)] py-14">
          <h2 className="text-2xl font-semibold tracking-tight text-[color:var(--ink)]">
            EMWaver vs Flipper Zero vs Arduino
          </h2>
          <p className="mt-5 max-w-2xl text-[15px] leading-relaxed text-[color:var(--ink-dim)]">
            EMWaver is a Flipper-class explorer that trades the cramped handheld and the
            firmware-flash loop for the screen already in your pocket. It does two things — 433 MHz
            and infrared — and it does them well.
          </p>

          {/* mobile: stacked cards */}
          <div className="mt-8 grid gap-3 md:hidden">
            {COMPARISON.map(([feature, air, flipper, arduino]) => (
              <article
                key={feature}
                className="rounded-xl border border-[color:var(--line)] bg-[color:var(--surface-2)] p-4"
              >
                <h3 className="font-semibold text-[color:var(--ink)]">{feature}</h3>
                <dl className="mt-3 grid gap-2 text-sm leading-6">
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-[color:var(--aqua)]">EMWaver</dt>
                    <dd className="text-[color:var(--aqua)]">{air}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-[color:var(--ink-dim)]">Flipper Zero</dt>
                    <dd className="text-[color:var(--ink-dim)]">{flipper}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-[color:var(--ink-dim)]">Arduino</dt>
                    <dd className="text-[color:var(--ink-dim)]">{arduino}</dd>
                  </div>
                </dl>
              </article>
            ))}
          </div>

          {/* desktop: table */}
          <div className="mt-8 hidden overflow-hidden rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] md:block">
            <table className="w-full table-fixed text-left text-sm">
              <colgroup>
                <col className="w-[16%]" />
                <col className="w-[30%]" />
                <col className="w-[27%]" />
                <col className="w-[27%]" />
              </colgroup>
              <thead className="bg-[color:var(--table-header-bg)]">
                <tr>
                  <th className="px-4 py-3" />
                  <th className="px-4 py-3 font-semibold text-[color:var(--aqua)]">EMWaver</th>
                  <th className="px-4 py-3 font-semibold text-[color:var(--ink-dim)]">Flipper Zero</th>
                  <th className="px-4 py-3 font-semibold text-[color:var(--ink-dim)]">Arduino</th>
                </tr>
              </thead>
              <tbody className="text-[color:var(--ink-dim)]">
                {COMPARISON.map(([feature, air, flipper, arduino]) => (
                  <tr key={feature} className="border-t border-[color:var(--table-border)] align-top">
                    <td className="px-4 py-4 font-medium text-[color:var(--ink)]">{feature}</td>
                    <td className="bg-[color:var(--aqua-tint)] px-4 py-4 text-[color:var(--aqua)]">{air}</td>
                    <td className="px-4 py-4">{flipper}</td>
                    <td className="px-4 py-4">{arduino}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="border-t border-[color:var(--line)] py-14">
          <h2 className="text-2xl font-semibold tracking-tight text-[color:var(--ink)]">
            What it deliberately is not
          </h2>
          <p className="mt-5 max-w-2xl text-[15px] leading-relaxed text-[color:var(--ink-dim)]">
            There are no GPIO headers, no Wi-Fi, no scripting language, and no cloud. Earlier EMWaver
            boards had all of it, and that breadth is exactly what made them hard to finish and hard
            to carry. This one is small on purpose.
          </p>
          <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[color:var(--ink-dim)]">
            Firmware updates run from{" "}
            <Link href="/flash/" className="underline underline-offset-4">
              the web flasher
            </Link>{" "}
            on a desktop or an Android phone.
          </p>
        </section>
      </main>
    </div>
  );
}
