import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "@/components/emwaver/SiteHeader";
import { LAB_PLAN, LAB_URL } from "@/lib/emwaver/lab";
import { SELLER } from "@/lib/emwaver/seller";

export const metadata: Metadata = {
  title: "Pricing",
  description: `EMWaver Lab is ${LAB_PLAN.priceLabel}. Describe the electronics you want; EMWaver SI writes the firmware and the web app and flashes your board from the browser.`,
};

const linkClass =
  "text-[color:var(--sky)] underline decoration-[color:var(--link-underline)] hover:decoration-[color:var(--link-underline-hover)]";

const included = [
  "EMWaver SI, the agent that writes your firmware and the web app that drives it",
  "Builds for Arduino (AVR), ESP32 and STM32 boards, compiled on our servers",
  "Flashing and a serial console from your browser over WebUSB and Web Serial, no installs",
  "Unlimited apps, each with its own chat and history",
  "A monthly usage allowance that covers regular building (see below)",
  "Your code is yours: download it or keep building on it",
];

const faq: [string, React.ReactNode][] = [
  [
    "What is the monthly allowance?",
    <>
      Each subscription includes a fixed amount of agent work per month. It covers regular use: many apps and
      many rounds of changes. Settings shows how much of this month&apos;s allowance you have used. If you use it
      all, the agent pauses until your next billing month starts; your apps, pages and firmware keep working.
    </>,
  ],
  [
    "Can I cancel?",
    <>
      Yes, at any time, from Settings → Manage billing. You keep access until the end of the month you have paid
      for, and you are not charged again.
    </>,
  ],
  [
    "Refunds",
    <>
      If you are not happy within 14 days of your first payment, email{" "}
      <a href={`mailto:${SELLER.email}?subject=${encodeURIComponent("EMWaver Lab refund")}`} className={linkClass}>
        {SELLER.email}
      </a>{" "}
      and we refund it in full. After that, cancelling stops the next charge. The full rules are in the{" "}
      <Link href="/terms/lab/" className={linkClass}>
        Lab terms
      </Link>
      .
    </>,
  ],
  [
    "Who charges my card?",
    <>
      Payments are processed by Link, Stripe&apos;s checkout, as the reseller and merchant of record. Your card
      statement shows the charge and your receipts and VAT invoices come from them. The price includes VAT
      where it applies.
    </>,
  ],
  [
    "Which boards work?",
    <>
      Arduino boards with an AVR chip (Uno, Nano, Mega), ESP32 boards, and STM32 boards such as the Black Pill.
      You need Chrome or Edge on a computer for USB access from the browser.
    </>,
  ],
];

export default function PricingPage() {
  return (
    <div className="docs-mode min-h-dvh">
      <SiteHeader />
      <main className="mx-auto max-w-4xl px-5 py-14">
        <h1 className="text-4xl font-semibold tracking-tight text-[color:var(--ink)] md:text-5xl">Pricing</h1>
        <p className="mt-4 max-w-2xl text-[15px] leading-7 text-[color:var(--ink-dim)]">
          One plan. Describe the electronics you want, plug in your board, and EMWaver SI writes the firmware and the
          app and flashes it from your browser.
        </p>

        <section className="mt-10 rounded-3xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-6 md:p-10">
          <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[color:var(--sky)]">
            {LAB_PLAN.name}
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-5xl font-semibold tracking-tight text-[color:var(--ink)]">€{LAB_PLAN.priceEur}</span>
            <span className="text-[15px] text-[color:var(--ink-dim)]">per month, {LAB_PLAN.vat}</span>
          </div>
          <p className="mt-2 text-sm text-[color:var(--ink-dim)]">Billed monthly. Cancel any time.</p>
          <ul className="mt-6 space-y-2 text-[15px] leading-7 text-[color:var(--ink-dim)]">
            {included.map((item) => (
              <li key={item} className="flex gap-3">
                <span aria-hidden className="text-[color:var(--aqua)]">✓</span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
          <a
            href={`${LAB_URL}login?next=%2F%23subscribe`}
            className="mt-8 inline-flex rounded-xl bg-[color:var(--aqua)] px-5 py-2.5 text-[15px] font-semibold text-[#04101c] hover:opacity-90"
          >
            Sign in and subscribe
          </a>
          <p className="mt-4 text-xs leading-5 text-[color:var(--ink-dim)]">
            By subscribing you agree to the{" "}
            <Link href="/terms/lab/" className={linkClass}>
              EMWaver Lab terms
            </Link>{" "}
            and the{" "}
            <Link href="/privacy/" className={linkClass}>
              privacy policy
            </Link>
            . Payment is handled by Link (Stripe) as merchant of record.
          </p>
        </section>

        <section className="mt-12">
          <h2 className="text-2xl font-semibold tracking-tight text-[color:var(--ink)]">Questions</h2>
          <dl className="mt-6 space-y-6">
            {faq.map(([q, a]) => (
              <div key={q}>
                <dt className="font-semibold text-[color:var(--ink)]">{q}</dt>
                <dd className="mt-1 text-[15px] leading-7 text-[color:var(--ink-dim)]">{a}</dd>
              </div>
            ))}
          </dl>
        </section>
      </main>
    </div>
  );
}
