import Link from "next/link";
import { SiteHeader } from "@/components/emwaver/SiteHeader";

export const metadata = {
  title: "Pricing — EMWaver",
  description:
    "The emwaver.ai web app, your Continual account, and the signal library are free. EMWaver Air hardware is coming soon — and the full design is open, so you can build your own today.",
};

type Card = {
  id: string;
  name: string;
  tagline: string;
  price: string;
  priceNote: string;
  badge?: string;
  features: string[];
  cta: string;
  href: string;
  featured?: boolean;
};

const CARDS: Card[] = [
  {
    id: "app",
    name: "The web app",
    tagline: "Everything you need to use EMWaver.",
    price: "Free",
    priceNote: "no subscription",
    featured: true,
    features: [
      "Connect and control an EMWaver Air — or any ESP32-S3 running the firmware",
      "Sub-GHz workspace: capture, replay & transmit on 433 MHz",
      "Infrared workspace: learn, browse & transmit IR remotes",
      "Save and browse captures in your signal library",
      "Continual sign-in and account included",
    ],
    cta: "Open the app",
    href: "/air",
  },
  {
    id: "air",
    name: "EMWaver Air",
    tagline: "The finished all-in-one board.",
    price: "Coming soon",
    priceNote: "design files available now",
    badge: "Hardware",
    features: [
      "ESP32-S3 with a CC1101 433 MHz radio and IR receiver + LEDs",
      "Runs the same firmware and workspaces as the web app",
      "USB-C for power, flashing, and recovery; Wi-Fi to emwaver.ai",
      "The full design is open — schematic, PCB, Gerbers & BOM",
      "Build your own today, or wait for a finished unit",
    ],
    cta: "Build your own",
    href: "/device/emwaver-v2",
  },
];

function Check() {
  return (
    <svg viewBox="0 0 20 20" className="mt-0.5 h-4 w-4 shrink-0 fill-none stroke-[color:var(--aqua)]" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 10.5l4 4 8-9" />
    </svg>
  );
}

function PlanCard({ card }: { card: Card }) {
  return (
    <div
      className={
        "relative flex h-full flex-col rounded-2xl border p-6 sm:p-7 " +
        (card.featured
          ? "border-[color:var(--aqua)] bg-[color:var(--aqua-tint)]"
          : "border-[color:var(--line)] bg-[color:var(--surface-3)]")
      }
    >
      {card.badge && (
        <span className="absolute -top-3 left-6 rounded-full border border-[color:var(--line)] bg-[color:var(--paper)] px-3 py-0.5 font-mono text-[10px] uppercase tracking-[0.18em] text-[color:var(--ink-dim)]">
          {card.badge}
        </span>
      )}
      <div className="text-lg font-semibold text-[color:var(--ink)]">{card.name}</div>
      <p className="pt-1 text-sm text-[color:var(--ink-dim)]">{card.tagline}</p>

      <div className="mt-5 flex items-baseline gap-2">
        <span className="text-4xl font-semibold tracking-tight text-[color:var(--ink)]">{card.price}</span>
        <span className="text-sm text-[color:var(--ink-dim)]">{card.priceNote}</span>
      </div>

      <ul className="mt-6 grid gap-2.5">
        {card.features.map((f) => (
          <li key={f} className="flex gap-2.5 text-sm leading-6 text-[color:var(--ink-dim)]">
            <Check />
            {f}
          </li>
        ))}
      </ul>

      <Link
        href={card.href}
        className={
          "mt-7 inline-flex items-center justify-center rounded-xl px-6 py-3 text-sm font-semibold transition " +
          (card.featured
            ? "bg-[color:var(--aqua)] text-[color:var(--paper)] hover:opacity-90"
            : "border border-[color:var(--line)] bg-[color:var(--surface)] text-[color:var(--ink)] hover:bg-[color:var(--surface-2)]")
        }
      >
        {card.cta}
      </Link>
    </div>
  );
}

export default function PricingPage() {
  return (
    <div className="min-h-dvh">
      <SiteHeader />

      <main className="mx-auto max-w-4xl px-5 py-16">
        {/* header */}
        <section className="max-w-2xl">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.28em] text-[color:var(--aqua)]">
            Pricing
          </div>
          <h1 className="mt-4 text-4xl font-semibold tracking-tight text-[color:var(--ink)] md:text-5xl">
            Free to use. Hardware coming soon.
          </h1>
          <p className="mt-4 text-[15px] leading-7 text-[color:var(--ink-dim)]">
            The emwaver.ai web app, your Continual sign-in and account, and the signal
            library are all free. The EMWaver Air hardware is coming soon — and the full
            design is open, so you can build your own today.
          </p>
        </section>

        {/* cards */}
        <section className="mt-10 grid gap-5 sm:grid-cols-2">
          {CARDS.map((card) => (
            <PlanCard key={card.id} card={card} />
          ))}
        </section>

        <p className="mt-8 text-center text-xs text-[color:var(--ink-dim)]">
          Want a finished unit?{" "}
          <Link
            href="/device"
            className="text-[color:var(--sky)] underline decoration-[color:var(--link-underline)] hover:decoration-[color:var(--link-underline-hover)]"
          >
            See the device page
          </Link>{" "}
          — checkout isn&apos;t live yet.
        </p>
      </main>
    </div>
  );
}
