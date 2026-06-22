"use client";

import React from "react";
import Link from "next/link";

/**
 * First-run quick-start steps, matched to the docs quick start. Shared by the
 * Welcome tab (desktop) and the stacked banner (mobile) so the copy lives once.
 */
export const GETSTARTED_STEPS: { n: number; title: string; body: React.ReactNode }[] = [
  {
    n: 1,
    title: "Flash",
    body: (
      <>
        New ESP32-S3? Use <span className="font-semibold text-[color:var(--air-ink)]">Flash</span> to
        load EMWaver firmware over USB-C. Pre-flashed Airs skip this.
      </>
    ),
  },
  {
    n: 2,
    title: "Provision",
    body: (
      <>
        Use <span className="font-semibold text-[color:var(--air-ink)]">Provision</span> to join
        Wi-Fi and register the device ID — once per board.
      </>
    ),
  },
  {
    n: 3,
    title: "Connect & run",
    body: (
      <>
        Hit <span className="font-semibold text-[color:var(--air-ink)]">Connect</span> to pair through
        the relay, then pick an <span className="font-mono text-[color:var(--air-cyan)]">.emw</span>{" "}
        script to run.
      </>
    ),
  },
];

/** Guided reading, surfaced as a card grid on the Welcome page. */
const LEARN_LINKS: { href: string; title: string; desc: string }[] = [
  { href: "/docs", title: "Quick start", desc: "Flash, provision, and pair your Air end to end." },
  { href: "/docs/tutorials", title: "Tutorials", desc: "Guided, hands-on walkthroughs." },
  { href: "/docs/scripts", title: "Scripting model", desc: ".emw JavaScript + JSX that runs in your browser." },
  { href: "/docs/tutorials/433-mhz", title: "433 MHz radio", desc: "Capture and replay with the CC1101." },
  { href: "/docs/tutorials/flashing", title: "Flashing", desc: "Get firmware onto a bare ESP32-S3." },
  { href: "/docs/mcp", title: "Automation (MCP)", desc: "Drive the Air from agents and tooling." },
];

/**
 * The "Get started with EMWaver Air" page — a full panel that opens as a tab in
 * the workspace (VS Code's Welcome tab). Purely informational: quick-start steps
 * plus links into the docs. Closing the tab dismisses it (handled by the
 * workspace), and it can be reopened from the View menu.
 */
export function WelcomePanel() {
  return (
    <div className="air-pane air-welcome">
      <div className="air-panel__head">
        <span className="air-led air-led--cyan" />
        <span className="air-panel__title">Get started</span>
        <Link href="/docs" className="air-link ml-auto text-xs">
          Read the docs →
        </Link>
      </div>
      <div className="air-panel__body air-scroll">
        <div className="air-welcome__inner">
          <div className="air-welcome__hero">
            <span className="air-wordmark text-sm">
              EMWAVER<span className="sep">{"//"}</span>
              <b>AIR</b>
            </span>
            <h1 className="air-welcome__title">Welcome to EMWaver Air</h1>
            <p className="air-welcome__lede">
              Your browser is the runtime. Pair your Air through the relay, then explore radio, IR,
              and GPIO with live <span className="font-mono text-[color:var(--air-cyan)]">.emw</span>{" "}
              scripts — no install, no toolchain.
            </p>
          </div>

          <section className="air-welcome__section">
            <h2 className="air-welcome__h2">First run</h2>
            <ol className="air-getstarted__steps">
              {GETSTARTED_STEPS.map((s) => (
                <li key={s.n} className="air-getstarted__step">
                  <span className="air-getstarted__num">{s.n}</span>
                  <div>
                    <div className="air-getstarted__steptitle">{s.title}</div>
                    <p className="air-getstarted__stepbody">{s.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </section>

          <section className="air-welcome__section">
            <h2 className="air-welcome__h2">Learn</h2>
            <div className="air-welcome__cards">
              {LEARN_LINKS.map((l) => (
                <Link key={l.href} href={l.href} className="air-welcome__card">
                  <span className="air-welcome__cardtitle">{l.title}</span>
                  <span className="air-welcome__carddesc">{l.desc}</span>
                  <span className="air-welcome__cardarrow">→</span>
                </Link>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
