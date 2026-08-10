import Link from "next/link";
import { SiteHeader } from "@/components/emwaver/SiteHeader";

export default function SupportPage() {
  return (
    <div className="min-h-dvh overflow-hidden">
      <SiteHeader />

      <main className="mx-auto max-w-6xl px-5 py-14">
        <section className="max-w-3xl">
          <div className="inline-flex items-center gap-2 rounded-full border border-[color:var(--line)] bg-[color:var(--surface)] px-4 py-1.5 text-xs font-semibold text-[color:var(--ink-dim)]">
            <span className="h-2 w-2 rounded-full bg-[color:var(--sky)]" />
            Support
          </div>
          <h1 className="mt-6 text-4xl font-semibold tracking-tight text-[color:var(--ink)] md:text-5xl">
            EMWaver Support
          </h1>
          <p className="mt-5 max-w-2xl text-[17px] leading-8 text-[color:var(--ink-dim)]">
            Help with supported boards, pairing, Sub-GHz and Infrared, firmware, and more.
          </p>
        </section>

        {/* ── Quick Links ── */}
        <section className="mt-12 grid gap-4 md:grid-cols-3">
          {[
            {
              title: "Documentation",
              body: "Quick start, hardware specs, Sub-GHz and Infrared guides, and board references.",
              href: "/docs",
              cta: "Browse docs",
            },
            {
              title: "Community",
              body: "Join the Continual MI Discord for help, discussion, and updates.",
              href: "https://discord.gg/eHMfkp5Vjd",
              cta: "Join Discord",
              external: true,
            },
            {
              title: "Build & Hardware",
              body: "Find supported boards, build instructions, and hardware catalog.",
              href: "/device",
              cta: "Open Build",
            },
          ].map((card) => (
            <Link
              key={card.href}
              href={card.href}
              target={card.external ? "_blank" : undefined}
              rel={card.external ? "noreferrer" : undefined}
              className="rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-6 transition hover:bg-[color:var(--surface-2)]"
            >
              <h2 className="text-lg font-semibold text-[color:var(--ink)]">
                {card.title}
              </h2>
              <p className="pt-2 text-sm leading-6 text-[color:var(--ink-dim)]">
                {card.body}
              </p>
              <div className="pt-5 text-sm font-semibold text-[color:var(--sky)]">
                {card.cta}
              </div>
            </Link>
          ))}
        </section>

        {/* ── FAQ ── */}
        <section className="mt-16 max-w-3xl">
          <h2 className="text-2xl font-semibold tracking-tight text-[color:var(--ink)]">
            Frequently asked questions
          </h2>

          <div className="mt-8 space-y-6">
            {[
              {
                q: "Do I need to create an account?",
                a: "No. There is no account and no sign-in, and the apps make no network calls at all — not even for remote codes, which ship inside the app. Remotes, captured signals, and device state never leave your phone.",
              },
              {
                q: "What boards are supported?",
                a: (
                  <>
                    One board: a 433 MHz radio and infrared on a USB-C plug. It is not for
                    sale yet — it is headed for radio certification.{" "}
                    <Link href="/device" className="text-[color:var(--sky)] underline decoration-[color:var(--link-underline)] hover:decoration-[color:var(--link-underline-hover)]">
                      See the device
                    </Link>
                    .
                  </>
                ),
              },
              {
                q: "Do I need to install any drivers?",
                a: "No. The board speaks class-compliant USB-MIDI, so iPhone and Android both see it the moment it is plugged in — no MFi chip, no driver, no Bluetooth pairing, no adapter.",
              },
              {
                q: "How do firmware updates work?",
                a: (
                  <>
                    Through the STM32 ROM bootloader, from{" "}
                    <Link href="/flash/" className="text-[color:var(--sky)] underline decoration-[color:var(--link-underline)] hover:decoration-[color:var(--link-underline-hover)]">
                      the web flasher
                    </Link>{" "}
                    on a desktop or an Android phone. iOS cannot flash: there is no room on
                    this part for a bootloader of our own, so updates go through the ROM one
                    and are destructive.
                  </>
                ),
              },
              {
                q: "Where can I get help?",
                a: (
                  <>
                    The fastest way is the{" "}
                    <a
                      href="https://discord.gg/eHMfkp5Vjd"
                      target="_blank"
                      rel="noreferrer"
                      className="text-[color:var(--sky)] underline decoration-[color:var(--link-underline)] hover:decoration-[color:var(--link-underline-hover)]"
                    >
                      Continual MI Discord
                    </a>
                    . For documentation-specific questions, start with the{" "}
                    <Link href="/docs" className="text-[color:var(--sky)] underline decoration-[color:var(--link-underline)] hover:decoration-[color:var(--link-underline-hover)]">
                      documentation
                    </Link>
                    . For bug reports, reach out on the{" "}
                    <a
                      href="https://discord.gg/eHMfkp5Vjd"
                      target="_blank"
                      rel="noreferrer"
                      className="text-[color:var(--sky)] underline decoration-[color:var(--link-underline)] hover:decoration-[color:var(--link-underline-hover)]"
                    >
                      Discord community
                    </a>
                    .
                  </>
                ),
              },
            ].map((faq) => (
              <div
                key={faq.q}
                className="rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-6"
              >
                <h3 className="text-base font-semibold text-[color:var(--ink)]">
                  {faq.q}
                </h3>
                <div className="mt-2 text-sm leading-7 text-[color:var(--ink-dim)]">
                  {faq.a}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* ── Contact ── */}
        <section className="mt-16 max-w-3xl">
          <h2 className="text-2xl font-semibold tracking-tight text-[color:var(--ink)]">
            Contact
          </h2>
          <p className="mt-4 text-[15px] leading-7 text-[color:var(--ink-dim)]">
            EMWaver is built by{" "}
            <a
              href="https://continualmi.com"
              target="_blank"
              rel="noreferrer"
              className="text-[color:var(--sky)] underline decoration-[color:var(--link-underline)] hover:decoration-[color:var(--link-underline-hover)]"
            >
              Continual MI
            </a>
            . For product questions, partnership inquiries, or press, join the Discord
            or reach out through the community.
          </p>

          <div className="mt-6 flex flex-wrap gap-3">
            <a
              href="https://discord.gg/eHMfkp5Vjd"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center justify-center rounded-xl border border-[color:var(--line)] bg-[color:var(--surface)] px-6 py-3 text-sm font-semibold text-[color:var(--ink)] transition hover:bg-[color:var(--surface-2)]"
            >
              Discord Community
            </a>
          </div>
        </section>
      </main>
    </div>
  );
}
