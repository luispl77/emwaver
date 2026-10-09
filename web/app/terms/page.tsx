import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "@/components/emwaver/SiteHeader";
import { SELLER } from "@/lib/emwaver/seller";

export const metadata: Metadata = {
  title: "Terms of Sale",
  description: "Terms of sale for the EMWaver device.",
};

const lastUpdated = "October 9, 2026";

const linkClass =
  "text-[color:var(--sky)] underline decoration-[color:var(--link-underline)] hover:decoration-[color:var(--link-underline-hover)]";

function TermsSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="text-2xl font-semibold tracking-tight text-[color:var(--ink)]">{title}</h2>
      <div className="mt-4 space-y-4 text-[15px] leading-7 text-[color:var(--ink-dim)]">{children}</div>
    </section>
  );
}

export default function TermsPage() {
  return (
    <div className="docs-mode min-h-dvh">
      <SiteHeader />

      <main className="mx-auto max-w-4xl px-5 py-14">
        <article className="rounded-3xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-6 md:p-10">
          <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[color:var(--sky)]">
            EMWaver device
          </div>
          <h1 className="mt-3 text-4xl font-semibold tracking-tight text-[color:var(--ink)] md:text-5xl">
            Terms of Sale
          </h1>
          <p className="mt-4 text-sm text-[color:var(--ink-dim)]">Last updated: {lastUpdated}</p>

          <TermsSection title="Who you are buying from">
            <p>
              The EMWaver device is sold by {SELLER.legalName}, trading as EMWaver, a sole trader
              registered in Portugal (NIF {SELLER.nif}), {SELLER.address}. Contact:{" "}
              <a href={`mailto:${SELLER.email}`} className={linkClass}>
                {SELLER.email}
              </a>
              .
            </p>
          </TermsSection>

          <TermsSection title="What you are buying">
            <p>
              One EMWaver board: a 433 MHz sub-GHz radio and an infrared receiver and emitter on a
              USB-C plug, used with the free EMWaver apps for iPhone and Android. The{" "}
              <Link href="/device/" className={linkClass}>
                device page
              </Link>{" "}
              describes it in full.
            </p>
            <p>
              It is a radio transmitter. You are responsible for using it in line with the radio rules
              where you are, and only on equipment you own or are allowed to operate.
            </p>
          </TermsSection>

          <TermsSection title="Price, payment and your order">
            <p>
              Prices are in euros. The total shown at checkout, before you pay, is the full price:
              it includes any VAT due and the delivery cost to the address you give. Payment is taken
              by Stripe; we never see your card details.
            </p>
            <p>
              The contract is made when your payment is confirmed and Stripe emails your
              confirmation. An invoice is issued for every order.
            </p>
          </TermsSection>

          <TermsSection title="Delivery">
            <p>
              Boards ship from Portugal to the countries offered at checkout. We dispatch within the
              time stated at checkout and, in any case, deliver within 30 days of your order unless we
              agree otherwise. If we cannot, you may cancel and are refunded in full.
            </p>
          </TermsSection>

          <TermsSection title="Your right to withdraw">
            <p>
              You may withdraw from the purchase within 14 days of receiving the board, without giving
              a reason. Tell us by email at{" "}
              <a href={`mailto:${SELLER.email}`} className={linkClass}>
                {SELLER.email}
              </a>{" "}
              — a plain statement is enough, or you can use the model form below.
            </p>
            <p>
              Send the board back within 14 days of telling us. You pay the cost of returning it. We
              refund everything you paid, including the original standard delivery cost, within 14
              days of your notice, using the same payment method; we may wait until the board is back
              or you have shown that you sent it. You are only responsible for any loss in value caused
              by handling it beyond what is needed to check how it works.
            </p>
            <div className="rounded-2xl border border-[color:var(--line)] p-5 text-sm leading-6">
              <p className="font-semibold text-[color:var(--ink)]">Model withdrawal form</p>
              <p className="mt-2">
                To {SELLER.legalName}, {SELLER.address}, {SELLER.email}:
              </p>
              <p className="mt-2">
                I hereby give notice that I withdraw from my contract of sale of the following goods:
                ____. Ordered on ____ / received on ____. Name: ____. Address: ____. Date: ____.
              </p>
            </div>
          </TermsSection>

          <TermsSection title="Guarantee">
            <p>
              The board carries the legal guarantee of conformity of three years from delivery under
              Portuguese law (Decreto-Lei n.º 84/2021). If it is faulty, email us and we will repair or
              replace it, or refund you where the law provides. This does not affect any other right
              you have as a consumer.
            </p>
          </TermsSection>

          <TermsSection title="Complaints and disputes">
            <p>
              Write to us first at{" "}
              <a href={`mailto:${SELLER.email}`} className={linkClass}>
                {SELLER.email}
              </a>
              . You can also file a complaint in the{" "}
              <a href="https://www.livroreclamacoes.pt" className={linkClass}>
                Livro de Reclamações Eletrónico
              </a>
              .
            </p>
            <p>
              For out-of-court resolution you may go to the CNIACC — Centro Nacional de Informação e
              Arbitragem de Conflitos de Consumo (
              <a href="https://www.cniacc.pt" className={linkClass}>
                www.cniacc.pt
              </a>
              ). The full list of consumer dispute resolution entities is on the Portuguese consumer
              portal,{" "}
              <a href="https://www.consumidor.gov.pt" className={linkClass}>
                www.consumidor.gov.pt
              </a>
              .
            </p>
          </TermsSection>

          <TermsSection title="Governing law">
            <p>
              These terms are governed by the law of Portugal. If you live elsewhere in the EU, you keep
              the protection of the mandatory consumer law of your own country.
            </p>
          </TermsSection>

          <TermsSection title="Privacy">
            <p>
              How your order details are handled is in the{" "}
              <Link href="/privacy/" className={linkClass}>
                privacy policy
              </Link>
              .
            </p>
          </TermsSection>
        </article>
      </main>
    </div>
  );
}
