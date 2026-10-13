"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { motion } from "motion/react";

import { SiteHeader } from "@/components/emwaver/SiteHeader";
import SmoothScroll from "@/components/emwaver/SmoothScroll";
import Reveal from "@/components/emwaver/Reveal";
import { LAB_ACCESS_MAILTO, LAB_URL } from "@/lib/emwaver/lab";

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

/* The device board is the real layout, rendered by hardware/merged-board/render-board.py
   from the EasyEDA source — no parts placed, because none have been photographed. */
const HERO_READOUT = ["WebUSB", "Web Serial", "Web Bluetooth", "ROM DFU"];

/* ──────────────────────────────────────────────────────────────
   Instrument primitives — graticule, readout chip, browser frame
   ────────────────────────────────────────────────────────────── */

function Graticule({ className = "" }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={`pointer-events-none absolute inset-0 ${className}`}
      style={{
        backgroundImage:
          "linear-gradient(var(--grid-line) 1px, transparent 1px), linear-gradient(90deg, var(--grid-line) 1px, transparent 1px)",
        backgroundSize: "44px 44px",
        maskImage: "radial-gradient(120% 100% at 50% 30%, #000 55%, transparent 100%)",
        WebkitMaskImage:
          "radial-gradient(120% 100% at 50% 30%, #000 55%, transparent 100%)",
      }}
    />
  );
}

/* Device carousel — the real board layout leads, then the phone illustration.
   Earlier slides showed the retired ESP32 board and a laptop-and-wires setup. */
const DEVICE_SLIDES: { src: string; alt: string }[] = [
  { src: "/emwaver-board.webp", alt: "The EMWaver board layout, rendered from its design files" },
  { src: "/landing1-old.jpeg", alt: "EMWaver driven from a phone" },
];

function DeviceCarousel({ slides }: { slides: { src: string; alt: string }[] }) {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused) return;
    const t = setInterval(() => setI((v) => (v + 1) % slides.length), 4500);
    return () => clearInterval(t);
  }, [slides.length, paused]);
  const go = (delta: number) => setI((v) => (v + delta + slides.length) % slides.length);
  return (
    <div
      className="group relative aspect-[4/3] w-full overflow-hidden bg-black"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      {/* sliding track — auto-scrolls through the slides. The board render has a
          pure-black background, so a black field hides the contain letterbox;
          the illustrations are 4:3 and fill the frame. */}
      <div
        className="flex h-full w-full transition-transform duration-700 ease-out"
        style={{ transform: `translateX(-${i * 100}%)` }}
      >
        {slides.map((s) => (
          <div key={s.src} className="relative h-full w-full shrink-0">
            <Image
              src={s.src}
              alt={s.alt}
              fill
              unoptimized
              loading="eager"
              sizes="(min-width: 1024px) 45vw, 100vw"
              className="object-contain"
            />
          </div>
        ))}
      </div>
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(120% 90% at 50% 120%, var(--card-glow-aqua), transparent 60%)",
        }}
      />

      {/* prev / next */}
      <button
        type="button"
        aria-label="Previous image"
        onClick={() => go(-1)}
        className="absolute left-3 top-1/2 z-10 -translate-y-1/2 rounded-full border border-[color:var(--line)] bg-[color:var(--glass)] p-2 text-[color:var(--ink)] opacity-0 backdrop-blur transition hover:bg-[color:var(--surface-2)] group-hover:opacity-100"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
      </button>
      <button
        type="button"
        aria-label="Next image"
        onClick={() => go(1)}
        className="absolute right-3 top-1/2 z-10 -translate-y-1/2 rounded-full border border-[color:var(--line)] bg-[color:var(--glass)] p-2 text-[color:var(--ink)] opacity-0 backdrop-blur transition hover:bg-[color:var(--surface-2)] group-hover:opacity-100"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 18l6-6-6-6" /></svg>
      </button>

      {/* counter */}
      <div className="absolute right-3 top-3 z-10 rounded-md border border-[color:var(--line)] bg-[color:var(--glass)] px-2 py-0.5 font-mono text-[10px] text-[color:var(--ink-dim)] backdrop-blur">
        {i + 1}/{slides.length}
      </div>

      <div className="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2">
        {slides.map((s, idx) => (
          <button
            key={s.src}
            type="button"
            aria-label={`Show ${s.alt}`}
            onClick={() => setI(idx)}
            className={`h-2.5 rounded-full transition-all ${
              idx === i
                ? "w-6 bg-[color:var(--aqua)]"
                : "w-2.5 bg-[color:var(--ink-dim)] hover:bg-[color:var(--ink)]"
            }`}
          />
        ))}
      </div>
    </div>
  );
}

function ReadoutChip({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-2 rounded-md border border-[color:var(--line)] bg-[color:var(--surface-3)] px-2.5 py-1 font-mono text-[11px] tracking-wide text-[color:var(--ink-dim)]">
      <span className="h-1.5 w-1.5 rounded-full bg-[color:var(--aqua)]" />
      {label}
    </span>
  );
}

function BrowserFrame({
  src,
  alt,
  priority = false,
  sizes,
}: {
  src: string;
  alt: string;
  priority?: boolean;
  sizes: string;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-[color:var(--line)] bg-[color:var(--paper)] shadow-[0_40px_120px_var(--shadow-heavy)] sm:rounded-2xl">
      <div className="flex items-center gap-3 border-b border-[color:var(--line)] bg-[color:var(--surface)] px-3 py-2 sm:px-4 sm:py-2.5">
        <div className="flex gap-1.5" aria-hidden>
          <span className="h-2.5 w-2.5 rounded-full bg-[color:var(--ink-dim)] opacity-40" />
          <span className="h-2.5 w-2.5 rounded-full bg-[color:var(--ink-dim)] opacity-40" />
          <span className="h-2.5 w-2.5 rounded-full bg-[color:var(--ink-dim)] opacity-40" />
        </div>
        <div className="min-w-0 flex-1 truncate rounded-md border border-[color:var(--line)] bg-[color:var(--surface-3)] px-3 py-0.5 text-center font-mono text-[11px] text-[color:var(--ink-dim)]">
          lab.emwaver.ai
        </div>
        <div className="w-10 sm:w-12" aria-hidden />
      </div>
      <Image
        src={src}
        alt={alt}
        width={2880}
        height={1800}
        unoptimized
        priority={priority}
        sizes={sizes}
        className="block h-auto w-full"
      />
    </div>
  );
}

function SectionHead({
  eyebrow,
  title,
  accent = "var(--aqua)",
  children,
}: {
  eyebrow: string;
  title: string;
  accent?: string;
  children?: React.ReactNode;
}) {
  return (
    <Reveal className="max-w-3xl">
      <div
        className="font-mono text-[11px] font-semibold uppercase tracking-[0.24em]"
        style={{ color: accent }}
      >
        {eyebrow}
      </div>
      <h2 className="mt-3 text-3xl font-semibold tracking-tight text-[color:var(--ink)] md:text-4xl">
        {title}
      </h2>
      {children ? (
        <p className="mt-4 text-[15px] leading-7 text-[color:var(--ink-dim)]">{children}</p>
      ) : null}
    </Reveal>
  );
}

function LabButtons({ size = "md" }: { size?: "md" | "lg" }) {
  const pad = size === "lg" ? "px-7 py-3.5" : "px-6 py-3";
  return (
    <>
      <a
        href={LAB_URL}
        className={`inline-flex items-center justify-center rounded-xl bg-[color:var(--aqua)] ${pad} text-sm font-semibold text-[color:var(--paper)] transition hover:opacity-90`}
      >
        Start building
      </a>
      <a
        href={LAB_ACCESS_MAILTO}
        className={`inline-flex items-center justify-center rounded-xl border border-[color:var(--aqua)] bg-[color:var(--aqua-tint)] ${pad} text-sm font-semibold text-[color:var(--aqua)] transition hover:bg-[color:var(--aqua-tint-2)]`}
      >
        Request access
      </a>
    </>
  );
}

/* ──────────────────────────────────────────────────────────────
   Hero
   ────────────────────────────────────────────────────────────── */

const HEADLINE: { parts: string[]; className?: string }[] = [
  { parts: ["Describe it.", "Plug it in."] },
  { parts: ["EMWaver SI builds the rest."], className: "text-[color:var(--aqua)]" },
];

function Hero() {
  return (
    <section className="relative isolate overflow-hidden px-5 pb-20 pt-10 md:pt-14">
      <Graticule />
      <div
        className="pointer-events-none absolute inset-0 -z-10"
        style={{
          background:
            "radial-gradient(900px 540px at 22% 18%, var(--aqua-tint-2), transparent 60%), radial-gradient(820px 520px at 82% 22%, var(--sky-tint), transparent 62%)",
        }}
      />

      <div className="relative z-10 mx-auto w-full max-w-6xl">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, delay: 0.1, ease: EASE_OUT }}
          className="font-mono text-[11px] uppercase tracking-[0.32em] text-[color:var(--aqua)]"
        >
          EMWaver Lab · early access
        </motion.div>

        <h1 className="mt-5 max-w-5xl text-[2.5rem] font-semibold leading-[1.06] tracking-tight text-[color:var(--ink)] sm:text-5xl md:text-6xl">
          {HEADLINE.map((line, i) => (
            <span key={line.parts[0]} className="block overflow-hidden pb-1">
              <motion.span
                className={`block ${line.className ?? ""}`}
                initial={{ y: "110%" }}
                animate={{ y: "0%" }}
                transition={{ duration: 0.9, delay: 0.14 + i * 0.08, ease: EASE_OUT }}
              >
                {line.parts.map((part, j) => (
                  <span key={part} className="block sm:inline">
                    {j > 0 ? " " : ""}
                    {part}
                  </span>
                ))}
              </motion.span>
            </span>
          ))}
        </h1>

        <motion.p
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, delay: 0.46, ease: EASE_OUT }}
          className="mt-6 max-w-2xl text-[17px] leading-8 text-[color:var(--ink-dim)]"
        >
          Arduino, ESP32 and STM32 boards. Tell the Lab what you want and plug in your board:
          the agent writes the{" "}
          <span className="text-[color:var(--ink)]">firmware and the app</span>, and both are
          flashed from your browser. No toolchain, no driver.
        </motion.p>

        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, delay: 0.56, ease: EASE_OUT }}
          className="mt-8 flex flex-wrap gap-3"
        >
          <LabButtons />
        </motion.div>

        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.8, delay: 0.66 }}
          className="mt-4 max-w-xl text-[13px] leading-6 text-[color:var(--ink-dim)]"
        >
          Early access: sign-in is by invitation, with an email one-time code. There is no public
          sign-up yet.
        </motion.p>

        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.8, delay: 0.7 }}
          className="mt-6 flex flex-wrap gap-2"
        >
          {HERO_READOUT.map((r) => (
            <ReadoutChip key={r} label={r} />
          ))}
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 30, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 1, delay: 0.5, ease: EASE_OUT }}
          className="relative mt-12"
        >
          <div
            aria-hidden
            className="pointer-events-none absolute -inset-x-6 -bottom-10 -top-6 -z-10 opacity-90"
            style={{
              background:
                "radial-gradient(60% 60% at 50% 60%, var(--card-glow-aqua), transparent 70%)",
            }}
          />
          <BrowserFrame
            src="/lab/lab-home.webp"
            alt="EMWaver Lab on arrival: “What do you want to build?”, with a request typed in, a Connect your board button, and the apps and templates listed below"
            priority
            sizes="(min-width: 1152px) 1152px, 100vw"
          />
        </motion.div>
      </div>
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────
   How it works
   ────────────────────────────────────────────────────────────── */

const STEPS: { title: string; body: string }[] = [
  {
    title: "Describe it",
    body: "Say what you want to build, in plain words: “a door reader that scans a card and shows the UID”.",
  },
  {
    title: "Connect your board",
    body: "Plug the board into your computer and press Connect. The Lab reads its USB ID so EMWaver SI knows what is plugged in. Nothing is opened or sent to it.",
  },
  {
    title: "EMWaver SI writes and builds",
    body: "It writes the firmware and builds it on our server, then writes the web app that drives the board.",
  },
  {
    title: "Flash it and use it",
    body: "The page flashes the board and talks to it from the browser. The app you built is saved in your list.",
  },
];

function HowItWorks() {
  return (
    <section className="mx-auto max-w-6xl px-5 py-20">
      <SectionHead eyebrow="How it works" title="From a sentence to a working board in four steps." />
      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {STEPS.map((s, i) => (
          <Reveal key={s.title} delay={i * 0.08}>
            <div className="h-full rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-6">
              <div className="font-mono text-xs font-semibold text-[color:var(--aqua)]">
                {String(i + 1).padStart(2, "0")}
              </div>
              <div className="pt-3 text-lg font-semibold text-[color:var(--ink)]">{s.title}</div>
              <p className="pt-2 text-sm leading-6 text-[color:var(--ink-dim)]">{s.body}</p>
            </div>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────
   A real build
   ────────────────────────────────────────────────────────────── */

const EXAMPLE_FACTS = [
  "Flashes the Black Pill over its ROM DFU bootloader",
  "Opens a serial console from the page",
  "Reads and dumps MIFARE Classic 1K cards, and writes them",
  "Sets the UID of a Gen2 “magic” card",
];

function RealExample() {
  return (
    <section className="relative mx-auto max-w-6xl px-5 py-20">
      <SectionHead
        eyebrow="A real build · 2026-10-13"
        title="A Black Pill and an RC522 card reader."
        accent="var(--copper)"
      />
      <div className="mt-8 grid items-start gap-8 lg:grid-cols-2 lg:gap-12">
        <Reveal>
          <p className="text-[15px] leading-7 text-[color:var(--ink-dim)]">
            The first thing built on the Lab was an RFID tool for a Black Pill STM32F411 with an
            RC522 reader. The agent wrote the firmware and the page; it ran on the hardware on the
            first flash. It is now the first template.
          </p>
          <p className="mt-5 rounded-xl border border-[color:var(--line)] bg-[color:var(--copper-tint)] px-4 py-3 text-sm leading-6 text-[color:var(--ink)]">
            Use cards you own. The page says so itself, and asks for a typed confirmation before it
            writes block 0 or a sector trailer.
          </p>
        </Reveal>
        <Reveal delay={0.08}>
          <ul className="space-y-3">
            {EXAMPLE_FACTS.map((f) => (
              <li key={f} className="flex gap-3 text-[15px] leading-6 text-[color:var(--ink)]">
                <span
                  aria-hidden
                  className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[color:var(--aqua)]"
                />
                {f}
              </li>
            ))}
          </ul>
        </Reveal>
      </div>
      <Reveal delay={0.1} className="mt-10">
        <BrowserFrame
          src="/lab/lab-app.webp"
          alt="The Black Pill RFID app open in the Lab beside the agent’s board: Check reader, Scan card and Dump card buttons, a block writer and a magic-card UID writer, with the agent confirming a verified write"
          sizes="(min-width: 1152px) 1152px, 100vw"
        />
      </Reveal>
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────
   Boards and what you need
   ────────────────────────────────────────────────────────────── */

const BOARDS: { family: string; detail: string }[] = [
  { family: "STM32", detail: "Black Pill F411, flashed over its ROM DFU bootloader" },
  { family: "Arduino (AVR)", detail: "Uno and Nano" },
  { family: "ESP32", detail: "ESP32, ESP32-S3 and ESP32-C3" },
];

function BoardsAndNeeds() {
  return (
    <section className="mx-auto max-w-6xl px-5 py-20">
      <SectionHead eyebrow="Boards and what you need" title="A board, a browser, and an invitation." />
      <div className="mt-8 grid gap-4 lg:grid-cols-3">
        <Reveal>
          <div className="h-full rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-6">
            <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-[color:var(--aqua)]">
              Boards today
            </div>
            <dl className="mt-4 space-y-4">
              {BOARDS.map((b) => (
                <div key={b.family}>
                  <dt className="text-base font-semibold text-[color:var(--ink)]">{b.family}</dt>
                  <dd className="mt-0.5 text-sm leading-6 text-[color:var(--ink-dim)]">{b.detail}</dd>
                </div>
              ))}
            </dl>
          </div>
        </Reveal>
        <Reveal delay={0.08}>
          <div className="h-full rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-6">
            <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-[color:var(--sky)]">
              Your browser
            </div>
            <p className="mt-4 text-sm leading-6 text-[color:var(--ink)]">
              Chrome or Edge on a computer, or Chrome on Android. The Lab talks to your board
              through WebUSB, Web Serial and Web Bluetooth.
            </p>
            <p className="mt-3 text-sm leading-6 text-[color:var(--ink-dim)]">
              Safari, Firefox and iOS lack those APIs, so they cannot reach a board. You install no
              toolchain and no driver.
            </p>
          </div>
        </Reveal>
        <Reveal delay={0.16}>
          <div className="h-full rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-6">
            <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-[color:var(--copper)]">
              Your apps and templates
            </div>
            <p className="mt-4 text-sm leading-6 text-[color:var(--ink)]">
              Every app you build is kept and listed on your Lab home.
            </p>
            <p className="mt-3 text-sm leading-6 text-[color:var(--ink-dim)]">
              Good ones become templates, so the next project starts from something that already
              works.
            </p>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────
   Coming soon: the device
   ────────────────────────────────────────────────────────────── */

const DEVICE_READOUT = ["433 MHz sub-GHz", "Infrared", "iPhone + Android", "Fully local"];

function DeviceTeaser() {
  return (
    <section className="relative isolate overflow-hidden px-5 py-20">
      <Graticule className="opacity-60" />
      <div
        className="pointer-events-none absolute inset-0 -z-10"
        style={{
          background:
            "radial-gradient(760px 460px at 20% 50%, var(--aqua-tint-2), transparent 62%), radial-gradient(700px 460px at 90% 100%, var(--sky-tint), transparent 60%)",
        }}
      />
      <div className="relative mx-auto grid max-w-6xl items-center gap-10 lg:grid-cols-[1fr_0.9fr] lg:gap-14">
        <Reveal className="order-2 lg:order-1">
          <div className="relative overflow-hidden rounded-2xl border border-[color:var(--line)] bg-[color:var(--image-well)] shadow-[0_40px_120px_var(--shadow-heavy)]">
            <DeviceCarousel slides={DEVICE_SLIDES} />
          </div>
        </Reveal>

        <Reveal delay={0.08} className="order-1 lg:order-2">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.24em] text-[color:var(--copper)]">
            Coming soon
          </div>
          <h2 className="mt-3 text-3xl font-semibold tracking-tight text-[color:var(--ink)] md:text-4xl">
            The EMWaver device.
          </h2>
          <p className="mt-4 text-[15px] leading-7 text-[color:var(--ink-dim)]">
            One pocket-sized board with a 433 MHz sub-GHz radio and infrared, on a USB-C plug that
            goes straight into your phone. It comes with iPhone and Android apps to capture, decode
            and replay real remotes and radio signals, and it is fully local: no account, and the
            apps make no network calls. It is not for sale yet.
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            {DEVICE_READOUT.map((r) => (
              <ReadoutChip key={r} label={r} />
            ))}
          </div>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link
              href="/device"
              className="group inline-flex items-center gap-2 rounded-xl border border-[color:var(--line)] bg-[color:var(--surface)] px-6 py-3 text-sm font-semibold text-[color:var(--ink)] transition hover:bg-[color:var(--surface-2)]"
            >
              About the device
              <span className="transition-transform duration-300 group-hover:translate-x-1">→</span>
            </Link>
            <Link
              href="/videos"
              className="inline-flex items-center justify-center rounded-xl px-4 py-3 text-sm font-semibold text-[color:var(--sky)] transition hover:opacity-80"
            >
              Watch the trailer
            </Link>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────
   Page
   ────────────────────────────────────────────────────────────── */

export default function HomeLanding() {
  return (
    <div className="min-h-dvh overflow-x-clip">
      <SmoothScroll />
      <SiteHeader />
      <main>
        <Hero />
        <HowItWorks />
        <RealExample />
        <BoardsAndNeeds />
        <DeviceTeaser />
      </main>
    </div>
  );
}
