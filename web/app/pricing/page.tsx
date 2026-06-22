import { SiteHeader } from "@/components/emwaver/SiteHeader";
import { societySiteUrl } from "@/lib/emwaver/societySite";

export const metadata = {
  title: "Pricing — EMWaver",
  description:
    "Continual Plus and Max unlock the AI agent on your EMWaver Air — script generation and trace interpretation — plus saved signal and script files. One subscription across the whole platform, with on-demand credits any time.",
};

// Billing is centralized on Continual — one subscription across EMWaver, MGPT,
// and MDL. CTAs send people to the Continual checkout.
const SUBSCRIBE_URL = `${societySiteUrl()}/pricing`;
const MGPT_URL = `${societySiteUrl()}/mgpt`;
const MDL_URL = `${societySiteUrl()}/mdl`;

type Plan = {
  id: string;
  name: string;
  tagline: string;
  price: string;
  weekly?: string;
  burst?: string;
  features: string[];
  cta: string;
  href?: string;
  featured?: boolean;
  badge?: string;
};

const PLANS: Plan[] = [
  {
    id: "free",
    name: "Free",
    tagline: "Everything you need to use your Air.",
    price: "$0",
    features: [
      "Connect and control your EMWaver Air",
      "Capture, replay & transmit on 433 MHz and IR",
      "Full .emw script runtime in the browser",
      "Run the canonical default scripts",
      "No AI agent or cloud file storage",
    ],
    cta: "Open the app",
    href: "/",
  },
  {
    id: "plus",
    name: "Continual Plus",
    tagline: "For regular capture, replay, and scripting.",
    price: "$9.99",
    weekly: "1,000 credits weekly",
    burst: "250 per 5 hours",
    features: [
      "A built-in AI agent — hardware help, learning electronics, and driving devices on your Air",
      "Script generation from plain English",
      "Trace interpretation — decode unknown captures",
      "Saved signal & script files on emwaver.ai",
      "On-demand credits available",
    ],
    cta: "Get Plus",
  },
  {
    id: "max",
    name: "Continual Max",
    tagline: "For heavy, sustained use.",
    price: "$39.99",
    weekly: "4,000 credits weekly",
    burst: "1,000 per 5 hours",
    badge: "Most capacity",
    featured: true,
    features: [
      "Everything in Plus — same features",
      "4× the weekly credits",
      "Higher 5-hour burst limit",
    ],
    cta: "Get Max",
  },
];

function Check() {
  return (
    <svg viewBox="0 0 20 20" className="mt-0.5 h-4 w-4 shrink-0 fill-none stroke-[color:var(--aqua)]" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 10.5l4 4 8-9" />
    </svg>
  );
}

function PlanCard({ plan }: { plan: Plan }) {
  return (
    <div
      className={
        "relative flex h-full flex-col rounded-2xl border p-6 sm:p-7 " +
        (plan.featured
          ? "border-[color:var(--aqua)] bg-[color:var(--aqua-tint)]"
          : "border-[color:var(--line)] bg-[color:var(--surface-3)]")
      }
    >
      {plan.badge && (
        <span className="absolute -top-3 left-6 rounded-full border border-[color:var(--aqua)] bg-[color:var(--paper)] px-3 py-0.5 font-mono text-[10px] uppercase tracking-[0.18em] text-[color:var(--aqua)]">
          {plan.badge}
        </span>
      )}
      <div className="text-lg font-semibold text-[color:var(--ink)]">{plan.name}</div>
      <p className="pt-1 text-sm text-[color:var(--ink-dim)]">{plan.tagline}</p>

      <div className="mt-5 flex items-baseline gap-1.5">
        <span className="text-4xl font-semibold tracking-tight text-[color:var(--ink)]">{plan.price}</span>
        <span className="text-sm text-[color:var(--ink-dim)]">/ month</span>
      </div>

      {plan.weekly || plan.burst ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {plan.weekly && (
            <span className="rounded-md border border-[color:var(--line)] bg-[color:var(--surface)] px-2.5 py-1 font-mono text-[11px] text-[color:var(--ink-dim)]">
              {plan.weekly}
            </span>
          )}
          {plan.burst && (
            <span className="rounded-md border border-[color:var(--line)] bg-[color:var(--surface)] px-2.5 py-1 font-mono text-[11px] text-[color:var(--ink-dim)]">
              {plan.burst}
            </span>
          )}
        </div>
      ) : null}

      <ul className="mt-6 grid gap-2.5">
        {plan.features.map((f) => (
          <li key={f} className="flex gap-2.5 text-sm leading-6 text-[color:var(--ink-dim)]">
            <Check />
            {f}
          </li>
        ))}
      </ul>

      <a
        href={plan.href ?? SUBSCRIBE_URL}
        target={plan.href ? undefined : "_blank"}
        rel={plan.href ? undefined : "noreferrer"}
        className={
          "mt-7 inline-flex items-center justify-center rounded-xl px-6 py-3 text-sm font-semibold transition " +
          (plan.featured
            ? "bg-[color:var(--aqua)] text-[color:var(--paper)] hover:opacity-90"
            : "border border-[color:var(--line)] bg-[color:var(--surface)] text-[color:var(--ink)] hover:bg-[color:var(--surface-2)]")
        }
      >
        {plan.cta}
      </a>
    </div>
  );
}

export default function PricingPage() {
  return (
    <div className="min-h-dvh">
      <SiteHeader />

      <main className="mx-auto max-w-5xl px-5 py-16">
        {/* header */}
        <section className="max-w-2xl">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.28em] text-[color:var(--aqua)]">
            Pricing
          </div>
          <h1 className="mt-4 text-4xl font-semibold tracking-tight text-[color:var(--ink)] md:text-5xl">
            One subscription across the whole platform.
          </h1>
          <p className="mt-4 text-[15px] leading-7 text-[color:var(--ink-dim)]">
            Continual Plus and Max unlock the in-app AI agent — hardware help, learning
            electronics, decoding captures, and writing scripts — plus signal &amp; script
            file storage on emwaver.ai. Credits work across EMWaver,{" "}
            <a
              href={MGPT_URL}
              target="_blank"
              rel="noreferrer"
              className="text-[color:var(--sky)] underline decoration-[color:var(--link-underline)] hover:decoration-[color:var(--link-underline-hover)]"
            >
              MGPT
            </a>
            , and{" "}
            <a
              href={MDL_URL}
              target="_blank"
              rel="noreferrer"
              className="text-[color:var(--sky)] underline decoration-[color:var(--link-underline)] hover:decoration-[color:var(--link-underline-hover)]"
            >
              MDL
            </a>
            .
          </p>
        </section>

        {/* plans */}
        <section className="mt-10 grid gap-5 md:grid-cols-3">
          {PLANS.map((plan) => (
            <PlanCard key={plan.id} plan={plan} />
          ))}
        </section>

        {/* on-demand credits — compact */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-5">
          <div>
            <div className="text-sm font-semibold text-[color:var(--ink)]">On-demand credits</div>
            <div className="mt-0.5 text-sm text-[color:var(--ink-dim)]">
              Top up any time · 100 credits = $1 (1¢ each)
            </div>
          </div>
          <a
            href={SUBSCRIBE_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center justify-center rounded-xl border border-[color:var(--line)] bg-[color:var(--surface)] px-5 py-2.5 text-sm font-semibold text-[color:var(--ink)] transition hover:bg-[color:var(--surface-2)]"
          >
            Buy credits
          </a>
        </div>

        <p className="mt-4 text-center text-xs text-[color:var(--ink-dim)]">
          Limits reset on a rolling basis. Prices in USD.
        </p>
      </main>
    </div>
  );
}
