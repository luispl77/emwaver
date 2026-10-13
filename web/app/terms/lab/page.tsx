import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "@/components/emwaver/SiteHeader";
import { LAB_PLAN } from "@/lib/emwaver/lab";
import { SELLER } from "@/lib/emwaver/seller";

export const metadata: Metadata = {
  title: "EMWaver Lab Terms of Service",
  description: "Terms of service for the EMWaver Lab subscription at emwaver.ai.",
};

const lastUpdated = "October 13, 2026";

const linkClass =
  "text-[color:var(--sky)] underline decoration-[color:var(--link-underline)] hover:decoration-[color:var(--link-underline-hover)]";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="text-2xl font-semibold tracking-tight text-[color:var(--ink)]">{title}</h2>
      <div className="mt-4 space-y-4 text-[15px] leading-7 text-[color:var(--ink-dim)]">{children}</div>
    </section>
  );
}

const mail = (subject: string) => (
  <a href={`mailto:${SELLER.email}?subject=${encodeURIComponent(subject)}`} className={linkClass}>
    {SELLER.email}
  </a>
);

export default function LabTermsPage() {
  return (
    <div className="docs-mode min-h-dvh">
      <SiteHeader />
      <main className="mx-auto max-w-4xl px-5 py-14">
        <article className="rounded-3xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-6 md:p-10">
          <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[color:var(--sky)]">
            EMWaver Lab
          </div>
          <h1 className="mt-3 text-4xl font-semibold tracking-tight text-[color:var(--ink)] md:text-5xl">
            Terms of Service
          </h1>
          <p className="mt-4 text-sm text-[color:var(--ink-dim)]">Last updated: {lastUpdated}</p>
          <p className="mt-4 text-sm text-[color:var(--ink-dim)]">
            These terms cover EMWaver Lab, the hosted service at emwaver.ai. The EMWaver device is covered by the{" "}
            <Link href="/terms/" className={linkClass}>
              terms of sale
            </Link>
            .
          </p>

          <Section title="Who provides the service">
            <p>
              EMWaver Lab is provided by {SELLER.legalName}, NIF {SELLER.nif}, {SELLER.address}, trading as EMWaver.
              Contact: {mail("EMWaver Lab")}.
            </p>
            <p>
              Subscriptions are sold through Link, operated by Stripe, which acts as reseller and merchant of record.
              Link charges your payment method, collects VAT where it applies and issues your receipts and invoices,
              under its own terms that you accept at checkout. These terms govern the service itself.
            </p>
          </Section>

          <Section title="The service">
            <p>
              You describe the electronics you want and connect a supported board to your computer. EMWaver SI, an AI
              agent, writes firmware and a web page for it, compiles the firmware on our servers, and gives you a page
              that flashes and talks to your board through your browser (WebUSB, Web Serial). Each app you create is
              kept in your account with its own chat.
            </p>
            <p>
              The agent is software and makes mistakes. Check what it builds before you rely on it, and never use it
              for anything safety-critical, medical, or where a failure could injure someone or damage property.
            </p>
          </Section>

          <Section title="Your account">
            <p>
              You sign in with your email address and a one-time code. Keep access to that email secure: whoever can
              read it can use your account. One account is for one person; do not share it.
            </p>
          </Section>

          <Section title="Price, billing and the monthly allowance">
            <p>
              The subscription is {LAB_PLAN.priceLabel}, {LAB_PLAN.vat}, billed in advance each month from the day you
              subscribe until you cancel. The current price is on the{" "}
              <Link href="/pricing/" className={linkClass}>
                pricing page
              </Link>
              . If we change it, we tell you by email at least 30 days before your next charge at the new price, and
              you can cancel before then.
            </p>
            <p>
              Each month includes a usage allowance for the agent&apos;s work, shown as a percentage in Settings. When
              it is used up, the agent pauses until your next billing month; everything you have built keeps working
              and stays available. The allowance does not roll over.
            </p>
            <p>
              If a payment fails, Link retries it. If it still fails, building stops until the subscription is paid;
              your apps are kept.
            </p>
          </Section>

          <Section title="Cancelling, withdrawal and refunds">
            <p>
              You can cancel at any time in Settings → Manage billing. Cancelling stops the next charge; you keep
              access until the end of the month already paid for.
            </p>
            <p>
              <strong className="text-[color:var(--ink)]">14-day refund.</strong> If you live in the EU you have a
              14-day right to withdraw from a digital service contract. Because the service starts as soon as you
              subscribe, at checkout you ask us to start it straight away. Whatever the legal position, we offer this:
              within 14 days of your first payment, email {mail("EMWaver Lab refund")} and we refund that payment in
              full and end the subscription. Later monthly payments are not refunded, except where the law requires
              it or the service was unavailable through our fault.
            </p>
          </Section>

          <Section title="Your content and your code">
            <p>
              What you write to the agent, the files you upload, and the firmware and pages built for you are yours.
              We use them only to run the service for you: we do not sell them and we do not use them to train
              models. You give us the permission needed to store, compile and serve them for that purpose.
            </p>
            <p>
              Code the agent writes may include open-source components under their own licences, which you must
              respect when you distribute it.
            </p>
          </Section>

          <Section title="Acceptable use">
            <p>Do not use EMWaver Lab to:</p>
            <ul className="list-disc space-y-2 pl-5">
              <li>break the law, including radio-spectrum rules: transmitting where you have no right to is illegal;</li>
              <li>access, clone or interfere with devices, cards or systems you do not own or have permission to use;</li>
              <li>build malware, or attack, probe or overload our servers or anyone else&apos;s;</li>
              <li>get around the monthly allowance, or resell access to the service.</li>
            </ul>
            <p>
              We may suspend an account that breaks these rules. Unless the breach is serious or the law forbids it,
              we tell you first and give you a chance to fix it, and we refund any month you paid for and cannot use.
            </p>
          </Section>

          <Section title="Your hardware">
            <p>
              Flashing firmware changes your board. A wrong build can stop it working until it is re-flashed, and
              wiring mistakes can damage parts. You flash at your own risk; we are not responsible for boards or parts
              damaged by firmware you chose to flash, except where the damage is caused by our negligence.
            </p>
          </Section>

          <Section title="Availability and changes">
            <p>
              We aim to keep the service running but cannot promise it will never be interrupted. We may improve or
              change features; if a change takes away something substantial you are paying for, you may cancel and
              we refund the unused part of the month.
            </p>
          </Section>

          <Section title="Liability">
            <p>
              Nothing in these terms limits liability that cannot be limited by law, including for death or personal
              injury caused by negligence, for fraud, or your statutory rights as a consumer. Otherwise our total
              liability to you is limited to what you paid in the 12 months before the claim, and we are not liable
              for losses that were not foreseeable.
            </p>
          </Section>

          <Section title="Ending the service">
            <p>
              You can cancel at any time and ask us to delete your account and data ({mail("EMWaver Lab data deletion")}
              ). If we stop offering EMWaver Lab, we give at least 30 days&apos; notice, refund any unused prepaid time,
              and let you download your apps first.
            </p>
          </Section>

          <Section title="Complaints and disputes">
            <p>
              Write to us first at {mail("EMWaver Lab complaint")}. You can also use the{" "}
              <a href="https://www.livroreclamacoes.pt" className={linkClass}>
                Livro de Reclamações Eletrónico
              </a>{" "}
              or, out of court, the CNIACC (
              <a href="https://www.cniacc.pt" className={linkClass}>
                www.cniacc.pt
              </a>
              ). Other consumer dispute entities are listed at{" "}
              <a href="https://www.consumidor.gov.pt" className={linkClass}>
                www.consumidor.gov.pt
              </a>
              .
            </p>
          </Section>

          <Section title="Governing law">
            <p>
              These terms are governed by the law of Portugal. If you live elsewhere in the EU, you keep the protection
              of the mandatory consumer law of your own country.
            </p>
          </Section>

          <Section title="Privacy">
            <p>
              How your account, apps and payment details are handled is in the{" "}
              <Link href="/privacy/" className={linkClass}>
                privacy policy
              </Link>
              .
            </p>
          </Section>
        </article>
      </main>
    </div>
  );
}
