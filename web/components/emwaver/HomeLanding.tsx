"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  motion,
  useScroll,
  useTransform,
  useMotionValueEvent,
} from "motion/react";

import { SiteHeader } from "@/components/emwaver/SiteHeader";
import SmoothScroll from "@/components/emwaver/SmoothScroll";
import Reveal from "@/components/emwaver/Reveal";

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

/* EMWaver Air imagery only — the device is the product. The phone-app shots
   (IMG_0071/0072/0074/0075) are deliberately excluded: they tell the old
   native-app story, not the web-native platform. */
const AIR = {
  phone: "/hardware-catalog/hardware/emwaver-v2/IMG_0075.jpg", // Air held, connected to a phone
  board: "/hardware-catalog/hardware/emwaver-v2/IMG_0068.jpg", // clean top-down PCB
  render: "/hardware-catalog/hardware/emwaver-v2/emwaver.png", // 3D render
  cased: "/hardware-catalog/hardware/emwaver-v2/IMG_0069.jpg", // finished cased unit
  inHand: "/hardware-catalog/hardware/emwaver-v2/IMG_0079.jpg", // scale, in hand
};

const trailer = {
  title: "EMWaver Trailer",
  href: "https://www.youtube.com/watch?v=6acoNgBqpe0",
  embedUrl: "https://www.youtube-nocookie.com/embed/6acoNgBqpe0?rel=0",
};

const HERO_READOUT = ["433.92 MHz", "IR · 38 kHz", "GPIO / SPI / I²C", "wss · paired"];

/* ──────────────────────────────────────────────────────────────
   Instrument primitives — graticule + an animated scope trace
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

// A deterministic OOK-style square wave (looks like a captured burst).
const TRACE_BITS = [1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 1, 0];

function squarePath(bits: number[], w: number, x0: number, hi: number, lo: number): string {
  const span = (w - x0 * 2) / bits.length;
  let d = `M ${x0} ${bits[0] ? hi : lo}`;
  bits.forEach((b, i) => {
    const x = x0 + i * span;
    const y = b ? hi : lo;
    d += ` L ${x} ${y} L ${x + span} ${y}`;
  });
  return d;
}

function ScopeTrace() {
  const w = 1200;
  const ch1 = squarePath(TRACE_BITS, w, 40, 64, 150);
  // CH3 sine reference
  let sine = `M 40 ${190}`;
  for (let x = 40; x <= w - 40; x += 12) {
    const y = 190 + Math.sin((x / 60) * Math.PI) * 22;
    sine += ` L ${x} ${y.toFixed(1)}`;
  }
  return (
    <svg
      viewBox={`0 0 ${w} 240`}
      preserveAspectRatio="none"
      className="h-full w-full"
      aria-hidden
    >
      <path d={ch1} fill="none" stroke="var(--aqua)" strokeWidth={2.5} opacity={0.9} />
      <path d={sine} fill="none" stroke="var(--sky)" strokeWidth={1.5} opacity={0.4} />
      {/* sweep bar */}
      <motion.rect
        y={0}
        width={2}
        height={240}
        fill="var(--copper)"
        opacity={0.5}
        initial={{ x: 40 }}
        animate={{ x: w - 40 }}
        transition={{ duration: 4.5, repeat: Infinity, ease: "linear" }}
      />
    </svg>
  );
}

/* Hero carousel — the dark EMWaver Air drawing leads, then the illustrated
   device shots. These illustrations read better than the raw photos here. */
const HERO_SLIDES: { src: string; alt: string }[] = [
  { src: "/emw-board.png", alt: "EMWaver Air board render" },
  { src: "/landing2-old.jpeg", alt: "EMWaver Air held in hand" },
  { src: "/landing1-old.jpeg", alt: "EMWaver Air driven from a phone" },
  { src: "/landing3-old.jpeg", alt: "EMWaver Air with a laptop" },
];

function HeroCarousel({ slides }: { slides: { src: string; alt: string }[] }) {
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
        {slides.map((s, idx) => (
          <div key={s.src} className="relative h-full w-full shrink-0">
            <Image
              src={s.src}
              alt={s.alt}
              fill
              unoptimized
              priority={idx === 0}
              loading={idx === 0 ? undefined : "eager"}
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

/* ──────────────────────────────────────────────────────────────
   Hero
   ────────────────────────────────────────────────────────────── */

function Hero() {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ["start start", "end start"],
  });
  const contentY = useTransform(scrollYProgress, [0, 1], ["0%", "26%"]);
  const contentOpacity = useTransform(scrollYProgress, [0, 0.75], [1, 0]);

  return (
    <section
      ref={ref}
      className="relative isolate flex min-h-[100svh] flex-col justify-center overflow-hidden px-5 pb-16 pt-28"
    >
      <Graticule />
      <div
        className="pointer-events-none absolute inset-0 -z-10"
        style={{
          background:
            "radial-gradient(900px 540px at 22% 18%, var(--aqua-tint-2), transparent 60%), radial-gradient(820px 520px at 82% 22%, var(--sky-tint), transparent 62%)",
        }}
      />

      <motion.div
        style={{ y: contentY, opacity: contentOpacity }}
        className="relative z-10 mx-auto grid w-full max-w-6xl items-center gap-12 lg:grid-cols-[1.05fr_0.95fr]"
      >
        <div>
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.7, delay: 0.1, ease: EASE_OUT }}
            className="font-mono text-[11px] uppercase tracking-[0.32em] text-[color:var(--aqua)]"
          >
            EMWaver Air · runs on any ESP32-S3
          </motion.div>

          <h1 className="mt-5 max-w-2xl text-5xl font-semibold leading-[1.02] tracking-tight text-[color:var(--ink)] md:text-7xl">
            <span className="block overflow-hidden">
              <motion.span
                className="block"
                initial={{ y: "110%" }}
                animate={{ y: "0%" }}
                transition={{ duration: 0.9, delay: 0.14, ease: EASE_OUT }}
              >
                Capture, decode,
              </motion.span>
            </span>
            <span className="block overflow-hidden">
              <motion.span
                className="block"
                initial={{ y: "110%" }}
                animate={{ y: "0%" }}
                transition={{ duration: 0.9, delay: 0.22, ease: EASE_OUT }}
              >
                and replay signals
              </motion.span>
            </span>
            <span className="block overflow-hidden">
              <motion.span
                className="block text-[color:var(--aqua)]"
                initial={{ y: "110%" }}
                animate={{ y: "0%" }}
                transition={{ duration: 0.9, delay: 0.3, ease: EASE_OUT }}
              >
                from anywhere.
              </motion.span>
            </span>
          </h1>

          <motion.p
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8, delay: 0.46, ease: EASE_OUT }}
            className="mt-6 max-w-xl text-[17px] leading-8 text-[color:var(--ink-dim)]"
          >
            EMWaver Air is a cloud-connected sub-GHz, infrared, and GPIO lab on a
            single board. Power it on, open <span className="text-[color:var(--ink)]">emwaver.ai</span>,
            and explore real hardware — on the Air, or
            {" "}<span className="text-[color:var(--ink)]">any ESP32-S3 board you already own</span>.
            No app to install, no driver to hunt.
          </motion.p>

          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8, delay: 0.56, ease: EASE_OUT }}
            className="mt-8 flex flex-wrap gap-3"
          >
            <Link
              href="/device"
              className="inline-flex items-center justify-center rounded-xl bg-[color:var(--aqua)] px-6 py-3 text-sm font-semibold text-[color:var(--paper)] transition hover:opacity-90"
            >
              Get the Air
            </Link>
            <Link
              href="/air"
              className="inline-flex items-center justify-center rounded-xl border border-[color:var(--aqua)] bg-[color:var(--aqua-tint)] px-6 py-3 text-sm font-semibold text-[color:var(--aqua)] transition hover:bg-[color:var(--aqua-tint-2)]"
            >
              Launch app
            </Link>
            <a
              href="#trailer"
              className="inline-flex items-center justify-center rounded-xl border border-[color:var(--line)] bg-[color:var(--surface)] px-6 py-3 text-sm font-semibold text-[color:var(--ink)] transition hover:bg-[color:var(--surface-2)]"
            >
              Watch trailer
            </a>
          </motion.div>

          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.8, delay: 0.7 }}
            className="mt-8 flex flex-wrap gap-2"
          >
            {HERO_READOUT.map((r) => (
              <ReadoutChip key={r} label={r} />
            ))}
          </motion.div>
        </div>

        {/* device + scope */}
        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 1, delay: 0.4, ease: EASE_OUT }}
          className="relative"
        >
          <div className="relative overflow-hidden rounded-2xl border border-[color:var(--line)] bg-[color:var(--image-well)] shadow-[0_40px_120px_var(--shadow-heavy)]">
            <HeroCarousel slides={HERO_SLIDES} />
            {/* scope strip under the device */}
            <div className="relative h-20 border-t border-[color:var(--line)] bg-[color:var(--paper)]">
              <Graticule />
              <div className="absolute inset-0">
                <ScopeTrace />
              </div>
              <div className="absolute left-3 top-2 font-mono text-[10px] uppercase tracking-[0.2em] text-[color:var(--ink-dim)]">
                CH1 433.92 MHz · OOK
              </div>
            </div>
          </div>
        </motion.div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 1.1, duration: 1 }}
        className="absolute bottom-5 left-1/2 z-10 -translate-x-1/2"
      >
        <div className="flex h-9 w-5 items-start justify-center rounded-full border border-[color:var(--line)] p-1">
          <div className="h-1.5 w-1.5 animate-bounce rounded-full bg-[color:var(--aqua)]" />
        </div>
      </motion.div>
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────
   Air interface panel — a faithful, themed stand-in for /air
   (device bar · live plot · capture controls · CLI log)
   ────────────────────────────────────────────────────────────── */

type AirVariant = "capture" | "agent";

function AirButton({
  label,
  tone = "ghost",
}: {
  label: string;
  tone?: "primary" | "ghost";
}) {
  return (
    <span
      className={
        "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-semibold " +
        (tone === "primary"
          ? "bg-[color:var(--aqua)] text-[color:var(--paper)]"
          : "border border-[color:var(--line)] bg-[color:var(--surface)] text-[color:var(--ink)]")
      }
    >
      {label}
    </span>
  );
}

function AirPanel({ variant = "capture" }: { variant?: AirVariant }) {
  return (
    <div className="absolute inset-0 flex flex-col bg-[color:var(--paper)]">
      {/* device / browser bar */}
      <div className="flex items-center gap-2 border-b border-[color:var(--line)] px-4 py-2.5">
        <span className="font-mono text-[11px] tracking-wide text-[color:var(--ink-dim)]">
          emwaver.ai/air
        </span>
        <span className="ml-auto font-mono text-[11px] text-[color:var(--ink-dim)]">
          air-bd0598
        </span>
        <span className="flex items-center gap-1.5 rounded-full border border-[color:var(--line)] bg-[color:var(--aqua-tint)] px-2 py-0.5 font-mono text-[10px] text-[color:var(--aqua)]">
          <span className="h-1.5 w-1.5 rounded-full bg-[color:var(--aqua)]" />
          connected
        </span>
      </div>

      {/* live plot */}
      <div className="relative min-h-0 flex-1">
        <Graticule className="opacity-60" />
        <div className="absolute inset-0">
          <ScopeTrace />
        </div>
        <div className="absolute left-3 top-2 font-mono text-[10px] uppercase tracking-[0.2em] text-[color:var(--ink-dim)]">
          CH1 · 433.92 MHz · OOK
        </div>
        <div className="absolute right-3 top-2 font-mono text-[10px] tracking-[0.12em] text-[color:var(--ink-dim)]">
          tick 10µs
        </div>
      </div>

      {/* capture controls */}
      <div className="flex items-center gap-2 border-t border-[color:var(--line)] px-4 py-3">
        <AirButton label="● Record" tone="primary" />
        <AirButton label="Stop" />
        <AirButton label="↻ Retransmit" />
        <span className="ml-auto font-mono text-[10px] text-[color:var(--ink-dim)]">
          ring 65536 B
        </span>
      </div>

      {/* CLI log */}
      <div className="border-t border-[color:var(--line)] px-4 py-2.5 font-mono text-[12px] leading-5">
        {variant === "agent" ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[color:var(--copper)]">agent ›</span>
            <span className="text-[color:var(--ink)]">
              decoded NEC · addr 0x00 · cmd 0x16 — that&apos;s “red”.
            </span>
            <span className="text-[color:var(--sky)]">writing red.emw</span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[color:var(--aqua)]">›</span>
            <span className="text-[color:var(--ink-dim)]">sampler.start --pin=5</span>
            <span className="text-[color:var(--aqua)]">OK · 4096 samples → plot</span>
          </div>
        )}
      </div>
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────
   Scroll-gated showcase
   ────────────────────────────────────────────────────────────── */

type Pillar = {
  id: string;
  index: string;
  eyebrow: string;
  title: string;
  headline: string;
  body: string;
  href: string;
  cta: string;
  image?: string;
  visual?: AirVariant;
  accent: string;
  glow: string;
};

const PILLARS: Pillar[] = [
  {
    id: "device",
    index: "01",
    eyebrow: "The device",
    title: "One board. RF, infrared, and GPIO.",
    headline: "ESP32-S3 · CC1101 433 MHz · IR RX/TX.",
    body: "A single all-in-one board: a sub-GHz radio with a 433 MHz chip antenna, an IR receiver with dual IR LEDs, and expansion headers for SPI/I²C/UART add-ons. The firmware owns the microsecond-tight timing, so your scripts never have to.",
    href: "/device",
    cta: "See the hardware",
    image: AIR.board,
    accent: "var(--aqua)",
    glow: "var(--card-glow-aqua)",
  },
  {
    id: "web",
    index: "02",
    eyebrow: "Web-native",
    title: "The browser is the runtime.",
    headline: "Open emwaver.ai. Nothing to install.",
    body: "The web app runs the canonical .emw JavaScript + JSX engine, renders each script's UI, and holds your captures. No native app, no toolchain, no driver hunt — just a tab.",
    href: "/scripts",
    cta: "Browse scripts",
    visual: "capture",
    accent: "var(--aqua)",
    glow: "var(--card-glow-aqua)",
  },
  {
    id: "anywhere",
    index: "03",
    eyebrow: "Control from anywhere",
    title: "Your Air dials home.",
    headline: "An outbound wss relay pairs device and browser.",
    body: "No port forwarding, no firewall holes. The Air opens a secure WebSocket to emwaver.ai and a relay pairs it to your browser — so you can capture and retransmit from across the room or across the world.",
    href: "/docs",
    cta: "How it works",
    image: AIR.cased,
    accent: "var(--sky)",
    glow: "var(--card-glow-sky)",
  },
];

function PillarContent({ pillar }: { pillar: Pillar }) {
  return (
    <div className="mx-auto grid w-full max-w-6xl items-center gap-10 px-5 sm:px-8 lg:grid-cols-2 lg:gap-14">
      <div className="order-2 lg:order-1">
        <div
          className="font-mono text-[11px] font-semibold uppercase tracking-[0.28em]"
          style={{ color: pillar.accent }}
        >
          {pillar.index} · {pillar.eyebrow}
        </div>
        <h3 className="mt-4 text-3xl font-semibold tracking-tight text-[color:var(--ink)] sm:text-4xl">
          {pillar.title}
        </h3>
        <div className="mt-3 text-lg font-semibold sm:text-xl" style={{ color: pillar.accent }}>
          {pillar.headline}
        </div>
        <p className="mt-5 max-w-xl text-[15px] leading-7 text-[color:var(--ink-dim)] sm:text-base">
          {pillar.body}
        </p>
        <Link
          href={pillar.href}
          className="group mt-7 inline-flex items-center gap-2 rounded-xl border border-[color:var(--line)] bg-[color:var(--surface)] px-6 py-3 text-sm font-semibold text-[color:var(--ink)] transition hover:bg-[color:var(--surface-2)]"
        >
          {pillar.cta}
          <span className="transition-transform duration-300 group-hover:translate-x-1">→</span>
        </Link>
      </div>

      <div className="order-1 lg:order-2">
        <div className="relative mx-auto aspect-[16/11] w-full max-h-[46vh] max-w-[620px] overflow-hidden rounded-2xl border border-[color:var(--line)] bg-[color:var(--image-well)] shadow-[0_40px_120px_var(--shadow-heavy)] lg:max-h-[60vh] lg:max-w-none">
          {pillar.visual ? (
            <AirPanel variant={pillar.visual} />
          ) : (
            <motion.div
              initial={{ scale: 1.08 }}
              animate={{ scale: 1 }}
              transition={{ duration: 1.1, ease: EASE_OUT }}
              className="absolute inset-0 will-change-transform"
            >
              <Image
                src={pillar.image ?? ""}
                alt={pillar.title}
                fill
                unoptimized
                sizes="(min-width: 1024px) 45vw, 100vw"
                className="object-cover"
              />
            </motion.div>
          )}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent" />
          <div
            className="pointer-events-none absolute inset-0 opacity-80"
            style={{ background: `radial-gradient(120% 90% at 50% 120%, ${pillar.glow}, transparent 60%)` }}
          />
        </div>
      </div>
    </div>
  );
}

function Showcase() {
  const ref = useRef<HTMLElement>(null);
  const [active, setActive] = useState(0);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end end"] });

  useMotionValueEvent(scrollYProgress, "change", (v) => {
    const i = Math.min(PILLARS.length - 1, Math.max(0, Math.floor(v * PILLARS.length)));
    setActive(i);
  });

  const pillar = PILLARS[active];

  return (
    <section ref={ref} className="relative" style={{ height: `${PILLARS.length * 100}vh` }}>
      <div className="sticky top-0 flex h-screen items-center overflow-hidden bg-[color:var(--paper)]">
        <Graticule className="opacity-50" />
        <div
          className="pointer-events-none absolute inset-0 transition-[background] duration-700"
          style={{ background: `radial-gradient(900px 600px at 78% 50%, ${pillar.glow}, transparent 65%)` }}
        />

        <div className="absolute left-0 right-0 top-0 z-20 px-5 pt-24 sm:px-8">
          <div className="mx-auto max-w-6xl">
            <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.28em] text-[color:var(--aqua)]">
              The platform
            </div>
            <div className="mt-2 text-sm text-[color:var(--ink-dim)]">
              One platform, any ESP32-S3, one browser.
            </div>
          </div>
        </div>

        {PILLARS.map((p, i) => (
          <div
            key={p.id}
            className={`absolute inset-0 flex items-center py-32 transition-opacity duration-500 ease-out sm:py-28 ${
              i === active ? "opacity-100" : "pointer-events-none opacity-0"
            }`}
          >
            <PillarContent pillar={p} />
          </div>
        ))}

        <div className="absolute bottom-9 left-1/2 z-20 flex -translate-x-1/2 items-center gap-3">
          {PILLARS.map((p, i) => (
            <div key={p.id} className="flex items-center gap-3">
              <span
                className="font-mono text-xs transition-colors duration-300"
                style={{ color: i === active ? "var(--ink)" : "var(--ink-dim)" }}
              >
                {p.index}
              </span>
              <div className="h-px w-10 overflow-hidden rounded-full bg-[color:var(--line)]">
                <div
                  className={`h-full rounded-full bg-[color:var(--aqua)] transition-[width] duration-500 ${
                    i === active ? "w-full" : i < active ? "w-full opacity-40" : "w-0"
                  }`}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────
   Specs — a measurement-style readout
   ────────────────────────────────────────────────────────────── */

const SPECS: [string, string][] = [
  ["MCU", "ESP32-S3 · dual-core 240 MHz · USB 2.0"],
  ["Sub-GHz", "CC1101 · 433 MHz chip antenna"],
  ["Infrared", "IR receive + dual IR-LED transmit"],
  ["Expansion", "8-pin GPIO · 2×4 (NRF24L01 / RC522)"],
  ["Link", "Wi-Fi → outbound wss relay"],
  ["Power", "USB-C · 5 V"],
];

function Specs() {
  return (
    <section className="mx-auto max-w-6xl px-5 py-20">
      <Reveal className="max-w-3xl">
        <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.24em] text-[color:var(--copper)]">
          Specifications
        </div>
        <h2 className="mt-3 text-3xl font-semibold tracking-tight text-[color:var(--ink)] md:text-4xl">
          Bench-grade hardware, pocket-sized.
        </h2>
        <p className="mt-4 text-[15px] leading-7 text-[color:var(--ink-dim)]">
          These are the EMWaver Air&apos;s specs. The platform itself — firmware,
          relay, and the browser app — runs on any ESP32-S3, so you can also flash
          a board you already own and bring whatever radios and modules you wire up.
        </p>
      </Reveal>
      <Reveal delay={0.08} className="mt-8 grid gap-px overflow-hidden rounded-2xl border border-[color:var(--line)] bg-[color:var(--line)] sm:grid-cols-2 lg:grid-cols-3">
        {SPECS.map(([k, v]) => (
          <div key={k} className="bg-[color:var(--surface-3)] p-5">
            <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-[color:var(--aqua)]">
              {k}
            </div>
            <div className="mt-2 text-sm leading-6 text-[color:var(--ink)]">{v}</div>
          </div>
        ))}
      </Reveal>
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────
   Trailer
   ────────────────────────────────────────────────────────────── */

function Trailer() {
  return (
    <section id="trailer" className="mx-auto max-w-6xl px-5 py-20">
      <Reveal>
        <div className="grid gap-8 md:grid-cols-[0.85fr_1.15fr] md:items-center">
          <div>
            <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-[color:var(--aqua)]">
              Trailer
            </div>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight text-[color:var(--ink)] md:text-4xl">
              See the EMWaver Air in motion.
            </h2>
            <p className="mt-4 text-[15px] leading-7 text-[color:var(--ink-dim)]">
              The fastest way to understand EMWaver: a cloud-connected signal lab
              that captures, decodes, and replays real RF and infrared from a
              single board you drive in the browser.
            </p>
            <a
              href={trailer.href}
              target="_blank"
              rel="noreferrer"
              className="mt-6 inline-flex items-center justify-center rounded-xl border border-[color:var(--line)] bg-[color:var(--surface-2)] px-5 py-3 text-sm font-semibold text-[color:var(--ink)] transition hover:bg-[color:var(--surface-3)]"
            >
              Open on YouTube
            </a>
          </div>
          <div className="overflow-hidden rounded-[1.5rem] border border-[color:var(--line)] bg-black/30 shadow-xl shadow-black/20">
            <div className="aspect-video">
              <iframe
                src={trailer.embedUrl}
                title={trailer.title}
                className="h-full w-full"
                credentialless=""
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                referrerPolicy="strict-origin-when-cross-origin"
                allowFullScreen
              />
            </div>
          </div>
        </div>
      </Reveal>
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────
   Comparison — EMWaver Air vs Flipper Zero vs Arduino
   ────────────────────────────────────────────────────────────── */

const comparisonRows: [string, string, string, string][] = [
  ["Interface", "Full browser UI — live plots & script UI", "128×64 monochrome screen", "External serial monitor or display"],
  ["Sub-GHz + IR", "CC1101 433 MHz + IR RX/TX built in", "Sub-GHz + IR built in", "Add modules and wiring yourself"],
  ["Control", "Web app, cloud-paired from anywhere", "Handheld, on-device only", "USB-tethered to a host"],
  ["Scripting", "Live .emw JavaScript — no flashing", "Apps you build and install", "Sketch compile/upload loop"],
  ["AI assist", "Continual Plus — decode & script generation", "None", "None"],
  ["Storage", "Unlimited (host + cloud)", "microSD card", "Limited board flash"],
];

function Comparison() {
  return (
    <section className="mx-auto max-w-6xl px-5 py-20">
      <Reveal className="max-w-3xl">
        <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-[color:var(--sky)]">
          Different from handhelds and dev boards
        </div>
        <h2 className="mt-3 text-3xl font-semibold tracking-tight text-[color:var(--ink)] md:text-4xl">
          EMWaver Air vs Flipper Zero vs Arduino
        </h2>
        <p className="mt-4 text-[15px] leading-7 text-[color:var(--ink-dim)]">
          The Air is a Flipper-class explorer that trades the cramped handheld and
          the firmware-flash loop for a real browser UI and a cloud-paired link.
          Don&apos;t want the dedicated board? The same platform runs on any
          ESP32-S3 you already own.
        </p>
      </Reveal>

      <Reveal delay={0.08} className="mt-8 rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-3 md:p-4">
        {/* mobile: stacked cards */}
        <div className="grid gap-3 md:hidden">
          {comparisonRows.map(([feature, air, flipper, arduino]) => (
            <article key={feature} className="rounded-xl border border-[color:var(--line)] bg-[color:var(--surface-2)] p-4">
              <h3 className="font-semibold text-[color:var(--ink)]">{feature}</h3>
              <dl className="mt-3 grid gap-2 text-sm leading-6">
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-[color:var(--aqua)]">EMWaver Air</dt>
                  <dd className="text-[color:var(--aqua)]">{air}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-[color:var(--ink-dim)]">Flipper Zero</dt>
                  <dd className="text-[color:var(--ink-dim)]">{flipper}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-[color:var(--ink-dim)]">Arduino</dt>
                  <dd className="text-[color:var(--ink-dim)]">{arduino}</dd>
                </div>
              </dl>
            </article>
          ))}
        </div>

        {/* desktop: table */}
        <table className="hidden w-full table-fixed text-left text-sm md:table">
          <colgroup>
            <col className="w-[16%]" />
            <col className="w-[30%]" />
            <col className="w-[27%]" />
            <col className="w-[27%]" />
          </colgroup>
          <thead className="bg-[color:var(--table-header-bg)]">
            <tr>
              <th className="rounded-tl-xl px-4 py-3 font-semibold text-[color:var(--ink)]" />
              <th className="px-4 py-3 font-semibold text-[color:var(--aqua)]">EMWaver Air</th>
              <th className="px-4 py-3 font-semibold text-[color:var(--ink-dim)]">Flipper Zero</th>
              <th className="rounded-tr-xl px-4 py-3 font-semibold text-[color:var(--ink-dim)]">Arduino</th>
            </tr>
          </thead>
          <tbody className="text-[color:var(--ink-dim)]">
            {comparisonRows.map(([feature, air, flipper, arduino]) => (
              <tr key={feature} className="border-t border-[color:var(--table-border)] align-top">
                <td className="px-4 py-4 font-medium text-[color:var(--ink)]">{feature}</td>
                <td className="bg-[color:var(--aqua-tint)] px-4 py-4 text-[color:var(--aqua)]">{air}</td>
                <td className="px-4 py-4">{flipper}</td>
                <td className="px-4 py-4">{arduino}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Reveal>
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────
   Bring your own board — the platform isn't locked to the Air
   ────────────────────────────────────────────────────────────── */

const BYO_POINTS: [string, string][] = [
  ["Any ESP32-S3", "Dev kits, custom boards, your own PCB — if it's an ESP32-S3, the EMWaver firmware runs on it."],
  ["Flash once", "Point the board at the relay, flash the firmware over USB-C, and it dials emwaver.ai like an Air."],
  ["Same browser app", "The .emw engine, live plots, and the Continual agent work the same — your board just appears as a device."],
  ["Wire your own radios", "Bring a CC1101, an NRF24L01, an RC522, IR LEDs — drive them from scripts over SPI/I²C/UART/GPIO."],
];

function BringYourOwnBoard() {
  return (
    <section className="relative overflow-hidden px-5 py-20">
      <div
        className="pointer-events-none absolute inset-0 opacity-80"
        style={{
          background:
            "radial-gradient(820px 460px at 80% 10%, var(--sky-tint), transparent 62%)",
        }}
      />
      <div className="relative mx-auto max-w-6xl">
        <Reveal className="max-w-3xl">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-[color:var(--sky)]">
            Bring your own board
          </div>
          <h2 className="mt-3 text-3xl font-semibold tracking-tight text-[color:var(--ink)] md:text-4xl">
            The Air is the easy path — not the only one.
          </h2>
          <p className="mt-4 text-[15px] leading-7 text-[color:var(--ink-dim)]">
            EMWaver is a platform, not just a board. The firmware, the wss relay,
            and the browser app all run on <span className="text-[color:var(--ink)]">any ESP32-S3</span> —
            so you can buy a finished Air for the all-in-one experience, or flash a
            dev kit or your own design and get the same cloud-paired signal lab.
          </p>
        </Reveal>
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {BYO_POINTS.map(([title, body], i) => (
            <Reveal key={title} delay={i * 0.06}>
              <div className="h-full rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-5">
                <div className="text-base font-semibold text-[color:var(--ink)]">{title}</div>
                <p className="mt-2 text-sm leading-6 text-[color:var(--ink-dim)]">{body}</p>
              </div>
            </Reveal>
          ))}
        </div>
        <Reveal delay={0.1}>
          <Link
            href="/docs"
            className="group mt-8 inline-flex items-center gap-2 rounded-xl border border-[color:var(--line)] bg-[color:var(--surface)] px-6 py-3 text-sm font-semibold text-[color:var(--ink)] transition hover:bg-[color:var(--surface-2)]"
          >
            Flash your own board
            <span className="transition-transform duration-300 group-hover:translate-x-1">→</span>
          </Link>
        </Reveal>
      </div>
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────
   Get started + closing CTA
   ────────────────────────────────────────────────────────────── */

const steps = [
  {
    step: "1",
    title: "Get a board",
    body: "Buy a finished EMWaver Air, build it yourself, or flash the firmware onto any ESP32-S3 you already own.",
    href: "/device",
    cta: "Build / buy / flash",
  },
  {
    step: "2",
    title: "Power on & join Wi-Fi",
    body: "First boot opens a captive portal. Pick your network from any phone — no app, no cable.",
    href: "/docs",
    cta: "Setup guide",
  },
  {
    step: "3",
    title: "Open emwaver.ai & pair",
    body: "The relay links your browser to the device. Run .emw scripts and start capturing in seconds.",
    href: "/scripts",
    cta: "Run a script",
  },
];

function GetStarted() {
  return (
    <section className="mx-auto max-w-6xl px-5 py-20">
      <Reveal>
        <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-[color:var(--aqua)]">
          Get started
        </div>
        <h2 className="mt-3 max-w-3xl text-3xl font-semibold tracking-tight text-[color:var(--ink)] md:text-4xl">
          From box to first capture in three steps.
        </h2>
      </Reveal>
      <div className="mt-8 grid gap-4 md:grid-cols-3">
        {steps.map((item, i) => (
          <Reveal key={item.step} delay={i * 0.08}>
            <Link
              href={item.href}
              className="block h-full rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-6 transition hover:bg-[color:var(--surface-2)]"
            >
              <div className="font-mono text-xs font-semibold text-[color:var(--aqua)]">
                Step {item.step}
              </div>
              <div className="pt-3 text-lg font-semibold text-[color:var(--ink)]">{item.title}</div>
              <p className="pt-2 text-sm leading-6 text-[color:var(--ink-dim)]">{item.body}</p>
              <div className="pt-5 text-sm font-semibold text-[color:var(--sky)]">{item.cta} →</div>
            </Link>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

function ClosingCTA() {
  return (
    <section className="relative overflow-hidden px-5 py-24">
      <Graticule className="opacity-60" />
      <div
        className="pointer-events-none absolute inset-0 opacity-90"
        style={{
          background:
            "radial-gradient(760px 460px at 50% 0%, var(--aqua-tint-2), transparent 62%), radial-gradient(700px 460px at 50% 120%, var(--sky-tint), transparent 60%)",
        }}
      />
      <Reveal className="relative mx-auto max-w-3xl text-center">
        <h2 className="text-4xl font-semibold tracking-tight text-[color:var(--ink)] md:text-5xl">
          Meet the EMWaver Air.
        </h2>
        <p className="mx-auto mt-5 max-w-xl text-[15px] leading-7 text-[color:var(--ink-dim)] sm:text-base">
          One board, one browser. Capture, decode, and replay real signals — open
          hardware, cloud-paired, and ready in minutes.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link
            href="/device"
            className="inline-flex items-center justify-center rounded-xl bg-[color:var(--aqua)] px-7 py-3.5 text-sm font-semibold text-[color:var(--paper)] transition hover:opacity-90"
          >
            Get the Air
          </Link>
          <Link
            href="/air"
            className="inline-flex items-center justify-center rounded-xl border border-[color:var(--aqua)] bg-[color:var(--aqua-tint)] px-7 py-3.5 text-sm font-semibold text-[color:var(--aqua)] transition hover:bg-[color:var(--aqua-tint-2)]"
          >
            Launch app
          </Link>
        </div>
      </Reveal>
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
        <Showcase />
        <Specs />
        <Trailer />
        <Comparison />
        <BringYourOwnBoard />
        <GetStarted />
        <ClosingCTA />
      </main>
    </div>
  );
}
