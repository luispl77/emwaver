import Link from "next/link";
import { SiteHeader } from "@/components/emwaver/SiteHeader";
import { SiteFooter } from "@/components/emwaver/SiteFooter";
import { societySiteUrl } from "@/lib/emwaver/societySite";

export const metadata = {
  title: "Pricing — EMWaver",
  description:
    "Continual Plus and Max unlock the Continual agent on your EMWaver Air — script generation, trace interpretation, remote access, and saved sessions. One subscription across the whole platform, with on-demand credits any time.",
};

// Billing is centralized on Continual — one subscription across EMWaver, MGPT,
// and MDL. CTAs send people to the Continual checkout / account.
const SUBSCRIBE_URL = `${societySiteUrl()}/pricing`;
const ACCOUNT_URL = `${societySiteUrl()}/pricing`;

type Plan = {
  id: string;
  name: string;
  tagline: string;
  price: string;
  weekly: string;
  burst: string;
  features: string[];
  cta: string;
  featured?: boolean;
  badge?: string;
};

const PLANS: Plan[] = [
  {
    id: "plus",
    name: "Continual Plus",
    tagline: "For regular capture, replay, and scripting.",
    price: "$9.99",
    weekly: "1,000 credits weekly",
    burst: "250 per 5 hours",
    features: [
      "The Continual agent, inside the EMWaver web app",
      "Script generation from plain English",
      "Trace interpretation — decode unknown captures",
      "Remote access to your Air from anywhere",
      "Saved sessions and captures",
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
      "Everything in Plus",
      "4× the weekly credits",
      "Higher 5-hour burst limit",
      "Headroom for long capture/decode sessions",
    ],
    cta: "Get Max",
  },
];

const UNLOCKS: [string, string][] = [
  ["EMWaver Air", "Agent script generation, trace decoding, remote access, saved sessions"],
  ["MGPT Platform", "Access the Continual models"],
  ["MDL Platform", "Create persistent, generative worlds"],
  ["Games", "Play Monte Lua & more"],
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

      <div className="mt-4 flex flex-wrap gap-2">
        <span className="rounded-md border border-[color:var(--line)] bg-[color:var(--surface)] px-2.5 py-1 font-mono text-[11px] text-[color:var(--ink-dim)]">
          {plan.weekly}
        </span>
        <span className="rounded-md border border-[color:var(--line)] bg-[color:var(--surface)] px-2.5 py-1 font-mono text-[11px] text-[color:var(--ink-dim)]">
          {plan.burst}
        </span>
      </div>

      <ul className="mt-6 grid gap-2.5">
        {plan.features.map((f) => (
          <li key={f} className="flex gap-2.5 text-sm leading-6 text-[color:var(--ink-dim)]">
            <Check />
            {f}
          </li>
        ))}
      </ul>

      <a
        href={SUBSCRIBE_URL}
        target="_blank"
        rel="noreferrer"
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

      <main className="mx-auto max-w-6xl px-5 py-16">
        {/* header */}
        <section className="max-w-3xl">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.28em] text-[color:var(--aqua)]">
            Continual Plus
          </div>
          <h1 className="mt-4 text-4xl font-semibold tracking-tight text-[color:var(--ink)] md:text-5xl">
            One subscription across the whole platform.
          </h1>
          <p className="mt-5 text-[16px] leading-8 text-[color:var(--ink-dim)]">
            Your EMWaver Air&apos;s intelligence runs on Continual. The same plan that powers
            MGPT and MDL unlocks the agent on your Air — script generation, trace
            interpretation, remote access, and saved sessions. Credits are shared across
            everything Continual MI builds.
          </p>
        </section>

        {/* hardware note */}
        <div className="mt-8 rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-5 text-sm leading-7 text-[color:var(--ink-dim)]">
          <span className="font-semibold text-[color:var(--ink)]">The EMWaver Air is a one-time purchase.</span>{" "}
          Basic capture, replay, and local control of a device you own are never metered.
          Continual Plus and Max are optional — they add the AI agent and remote/cloud
          convenience on top.
        </div>

        {/* plans */}
        <section className="mt-10 grid gap-5 md:grid-cols-2">
          {PLANS.map((plan) => (
            <PlanCard key={plan.id} plan={plan} />
          ))}
        </section>
        <p className="mt-4 text-center text-xs text-[color:var(--ink-dim)]">
          Limits reset on a rolling basis. Prices in USD.
        </p>

        {/* on-demand credits */}
        <section className="mt-12 overflow-hidden rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-6 sm:p-8">
          <div className="grid items-center gap-6 md:grid-cols-[1.4fr_1fr]">
            <div>
              <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.22em] text-[color:var(--copper)]">
                On-demand credits
              </div>
              <h2 className="mt-3 text-2xl font-semibold tracking-tight text-[color:var(--ink)]">
                Top up any time.
              </h2>
              <p className="mt-3 max-w-md text-sm leading-7 text-[color:var(--ink-dim)]">
                Credits power Continual model calls — generating scripts and decoding
                captures. Add more whenever your usage spikes; they stack on top of your
                plan&apos;s allowance and work across EMWaver, MGPT, and MDL.
              </p>
            </div>
            <div className="rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface)] p-6 text-center">
              <div className="font-mono text-sm text-[color:var(--ink-dim)]">1¢ per credit</div>
              <div className="mt-1 text-3xl font-semibold tracking-tight text-[color:var(--ink)]">
                100 credits = $1
              </div>
              <a
                href={SUBSCRIBE_URL}
                target="_blank"
                rel="noreferrer"
                className="mt-5 inline-flex w-full items-center justify-center rounded-xl border border-[color:var(--line)] bg-[color:var(--surface-2)] px-6 py-3 text-sm font-semibold text-[color:var(--ink)] transition hover:bg-[color:var(--surface-3)]"
              >
                Buy credits
              </a>
            </div>
          </div>
        </section>

        {/* what a plan unlocks */}
        <section className="mt-12">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.22em] text-[color:var(--sky)]">
            What a plan unlocks
          </div>
          <h2 className="mt-3 text-2xl font-semibold tracking-tight text-[color:var(--ink)]">
            Everything Continual MI builds, in one place.
          </h2>
          <div className="mt-6 grid gap-px overflow-hidden rounded-2xl border border-[color:var(--line)] bg-[color:var(--line)] sm:grid-cols-2 lg:grid-cols-4">
            {UNLOCKS.map(([k, v]) => (
              <div key={k} className="bg-[color:var(--surface-3)] p-5">
                <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-[color:var(--aqua)]">{k}</div>
                <div className="mt-2 text-sm leading-6 text-[color:var(--ink)]">{v}</div>
              </div>
            ))}
          </div>
        </section>

        {/* closing */}
        <section className="mt-12 rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-8 text-center">
          <h2 className="text-2xl font-semibold tracking-tight text-[color:var(--ink)]">
            Ready when you are.
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-sm leading-7 text-[color:var(--ink-dim)]">
            Start on Plus, scale to Max, and add on-demand credits whenever your usage
            spikes.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <a
              href={ACCOUNT_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center justify-center rounded-xl bg-[color:var(--aqua)] px-7 py-3.5 text-sm font-semibold text-[color:var(--paper)] transition hover:opacity-90"
            >
              Go to account
            </a>
            <Link
              href="/support"
              className="inline-flex items-center justify-center rounded-xl border border-[color:var(--line)] bg-[color:var(--surface)] px-7 py-3.5 text-sm font-semibold text-[color:var(--ink)] transition hover:bg-[color:var(--surface-2)]"
            >
              Talk to us
            </Link>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
