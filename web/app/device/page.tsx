import Image from "next/image";
import Link from "next/link";
import { SiteHeader } from "@/components/emwaver/SiteHeader";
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
  { label: "MCU", value: "STM32F042G6U6, 48 MHz, native USB" },
  { label: "Connection", value: "USB-C plug, class-compliant USB-MIDI" },
  { label: "Works with", value: "iPhone and Android, no adapter, no driver" },
  { label: "Power", value: "Bus powered — no battery to charge" },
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
