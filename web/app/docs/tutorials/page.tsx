import Link from "next/link";

const TUTORIALS = [
  {
    href: "/docs/tutorials/flashing",
    title: "Flash or recover over Web Serial",
    desc: "Reflash or recover the board from a Chromium browser over USB — no drivers, no toolchain.",
  },
  {
    href: "/docs/tutorials/433-mhz",
    title: "Capture & replay a 433 MHz signal",
    desc: "Use the on-board CC1101 radio to record an OOK signal, inspect the waveform, and retransmit it.",
  },
];

export default function TutorialsIndex() {
  return (
    <>
      <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[color:var(--sky)]">
        Tutorials
      </div>
      <h1>Hands-on walkthroughs</h1>
      <p>
        Short, practical guides. Day-to-day work happens in the phone apps — these cover
        firmware recovery, which runs from a desktop browser, and a worked example of
        capturing and replaying a signal.
      </p>

      <div className="mt-6 overflow-hidden rounded-2xl border border-[color:var(--line)]">
        {TUTORIALS.map((t, i) => (
          <Link
            key={t.href}
            href={t.href}
            className={`group flex items-center justify-between gap-4 px-5 py-4 no-underline transition hover:bg-[color:var(--surface-2)]${
              i > 0 ? " border-t border-[color:var(--line)]" : ""
            }`}
          >
            <div>
              <div className="text-base font-semibold text-[color:var(--ink)]">{t.title}</div>
              <div className="mt-0.5 text-sm text-[color:var(--ink-dim)]">{t.desc}</div>
            </div>
            <span className="shrink-0 text-sm font-medium text-[color:var(--ink-dim)] transition group-hover:translate-x-0.5 group-hover:text-[color:var(--ink)]">
              →
            </span>
          </Link>
        ))}
      </div>
    </>
  );
}
