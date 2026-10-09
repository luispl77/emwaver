import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "@/components/emwaver/SiteHeader";
import { SELLER } from "@/lib/emwaver/seller";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "Privacy policy for the EMWaver app and public website.",
};

const lastUpdated = "October 9, 2026";

function PolicySection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mt-10">
      <h2 className="text-2xl font-semibold tracking-tight text-[color:var(--ink)]">{title}</h2>
      <div className="mt-4 space-y-4 text-[15px] leading-7 text-[color:var(--ink-dim)]">{children}</div>
    </section>
  );
}

export default function PrivacyPage() {
  return (
    <div className="docs-mode min-h-dvh">
      <SiteHeader />

      <main className="mx-auto max-w-4xl px-5 py-14">
        <article className="rounded-3xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-6 md:p-10">
          <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[color:var(--sky)]">
            EMWaver app
          </div>
          <h1 className="mt-3 text-4xl font-semibold tracking-tight text-[color:var(--ink)] md:text-5xl">
            Privacy Policy
          </h1>
          <p className="mt-5 max-w-2xl text-[17px] leading-8 text-[color:var(--ink-dim)]">
            EMWaver is built to be local-first. Hardware control and your saved data run on your
            device and do not require an EMWaver account, cloud activation, hosted relay, or
            subscription.
          </p>
          <p className="mt-4 text-sm text-[color:var(--ink-dim)]">Last updated: {lastUpdated}</p>

          <PolicySection title="Who We Are">
            <p>
              EMWaver is an electronics app and website by {SELLER.legalName}, trading
              as EMWaver. This policy covers the EMWaver native apps and the public
              website at{" "}
              <a
                href="https://emwaver.ai"
                className="text-[color:var(--sky)] underline decoration-[color:var(--link-underline)] hover:decoration-[color:var(--link-underline-hover)]"
              >
                emwaver.ai
              </a>
              .
            </p>
            <div className="rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface)] p-5 text-sm leading-7">
              <div className="font-semibold text-[color:var(--ink)]">{SELLER.legalName}</div>
              <div>{SELLER.address}</div>
              <div>NIF {SELLER.nif}</div>
              <div>
                <a
                  href={`mailto:${SELLER.email}`}
                  className="text-[color:var(--sky)] underline decoration-[color:var(--link-underline)] hover:decoration-[color:var(--link-underline-hover)]"
                >
                  {SELLER.email}
                </a>
              </div>
            </div>
          </PolicySection>

          <PolicySection title="Information EMWaver Handles Locally">
            <p>
              The EMWaver apps may store saved remotes, captured signals, settings, terminal output,
              connection status, and firmware version on your device. This local information is used
              to render the app and to let you continue work between sessions. It stays on your
              phone.
            </p>
          </PolicySection>

          <PolicySection title="Permissions">
            <p>
              EMWaver requests device permissions only to support local hardware workflows. USB
              access is used to communicate with the board, which appears as a class-compliant
              USB-MIDI device. The apps do not use Bluetooth, Wi-Fi provisioning, local-network
              discovery, or location.
            </p>
          </PolicySection>

          <PolicySection title="Network Use">
            <p>
              The apps make no network calls. Not for hardware control, not for remote codes,
              not for anything else: the infrared catalogue ships inside the app, codes are
              rendered to pulses on your phone, and no remote you use and no signal you capture
              is ever sent anywhere. There is no account and no cloud service to require. The
              apps may open documentation and external community links, but only when you tap
              one.
            </p>
          </PolicySection>

          <PolicySection title="What We Do Not Do">
            <ul className="list-disc space-y-2 pl-5">
              <li>We do not require an EMWaver account at all — there is no sign-in.</li>
              <li>We do not sell personal information.</li>
              <li>We do not use local hardware access for advertising profiles.</li>
              <li>We do not use hosted device activation, ownership checks, or subscription gates for local control.</li>
              <li>We do not store your remotes or captured signals in any EMWaver cloud service.</li>
            </ul>
          </PolicySection>

          <PolicySection title="Third-Party Services">
            <p>
              EMWaver may link to third-party websites. Those services have their own privacy
              practices. The public website may also produce ordinary hosting and security logs, such
              as IP address, user agent, requested URL, and request time, as part of operating the site.
            </p>
          </PolicySection>

          <PolicySection title="Buying a Board">
            <p>
              Orders are paid through Stripe, which processes your card under its own privacy policy;
              card details never reach us. From an order we receive your name, email address, shipping
              address, phone number if you give one, and what you bought. We use them only to ship the
              board, issue the invoice, and handle returns and guarantee claims, and we keep them for
              as long as Portuguese tax law requires invoices and their records to be kept. None of it
              is linked to the apps, which still have no account to link it to.
            </p>
          </PolicySection>

          <PolicySection title="Retention and Deletion">
            <p>
              Saved remotes, settings, terminal output, and captured signals remain on
              your device until you delete them through the app, remove local files, clear app data, or
              uninstall the app. Operating-system backups may include app-local data depending on your
              device and backup settings.
            </p>
          </PolicySection>

          <PolicySection title="Children">
            <p>
              EMWaver is a technical electronics tool and is not directed to children under 13. We do
              not knowingly collect personal information from children through the EMWaver app.
            </p>
          </PolicySection>

          <PolicySection title="Governing Law">
            <p>
              This policy and the sale of EMWaver are governed by the law of Portugal.
            </p>
          </PolicySection>

          <PolicySection title="Changes">
            <p>
              We may update this policy as EMWaver changes. When we do, we will update the date at the
              top of this page.
            </p>
          </PolicySection>

          <PolicySection title="Contact">
            <p>
              For privacy questions, email{" "}
              <a
                href={`mailto:${SELLER.email}`}
                className="text-[color:var(--sky)] underline decoration-[color:var(--link-underline)] hover:decoration-[color:var(--link-underline-hover)]"
              >
                {SELLER.email}
              </a>{" "}
              or use the{" "}
              <Link
                href="/support"
                className="text-[color:var(--sky)] underline decoration-[color:var(--link-underline)] hover:decoration-[color:var(--link-underline-hover)]"
              >
                EMWaver support page
              </Link>
              .
            </p>
          </PolicySection>
        </article>
      </main>
    </div>
  );
}
