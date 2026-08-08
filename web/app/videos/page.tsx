import { SiteHeader } from "@/components/emwaver/SiteHeader";

const VIDEOS = [
  {
    title: "EMWaver Platform Capabilities",
    eyebrow: "Platform walkthrough",
    summary: "A walkthrough of the software platform and real hardware control flows.",
    href: "https://youtu.be/Tyr9nzmqRUs",
    embedUrl: "https://www.youtube-nocookie.com/embed/Tyr9nzmqRUs?rel=0",
  },
  {
    title: "EMWaver Trailer",
    eyebrow: "Launch intro",
    summary: "The launch trailer. Shows an earlier board — the product is now one STM32 board driven from the phone apps.",
    href: "https://www.youtube.com/watch?v=6acoNgBqpe0",
    embedUrl: "https://www.youtube-nocookie.com/embed/6acoNgBqpe0?rel=0",
  },
] as const;

export const metadata = {
  title: "Videos — EMWaver",
  description: "The EMWaver launch trailer and a platform walkthrough.",
};

export default function VideosPage() {
  return (
    <div className="min-h-dvh">
      <SiteHeader />

      <main className="mx-auto max-w-4xl px-5 py-16">
        <section className="max-w-2xl">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.28em] text-[color:var(--aqua)]">
            Videos
          </div>
          <h1 className="mt-4 text-4xl font-semibold tracking-tight text-[color:var(--ink)] md:text-5xl">
            EMWaver on video
          </h1>
          <p className="mt-4 text-[15px] leading-7 text-[color:var(--ink-dim)]">
            The launch trailer and a platform walkthrough. Both were filmed against an
            earlier board and an earlier architecture — they are kept as a record, not as
            current documentation.
          </p>
        </section>

        <section className="mt-12 grid gap-12">
          {VIDEOS.map((video) => (
            <article key={video.title}>
              <div className="overflow-hidden rounded-2xl border border-[color:var(--line)] bg-black shadow-[0_24px_70px_var(--shadow)]">
                <div className="aspect-video">
                  <iframe
                    src={video.embedUrl}
                    title={video.title}
                    className="h-full w-full"
                    credentialless=""
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    referrerPolicy="strict-origin-when-cross-origin"
                    allowFullScreen
                  />
                </div>
              </div>
              <div className="mt-4 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-mono text-[11px] uppercase tracking-[0.22em] text-[color:var(--aqua)]">
                    {video.eyebrow}
                  </div>
                  <h2 className="mt-1.5 text-xl font-semibold tracking-tight text-[color:var(--ink)]">
                    {video.title}
                  </h2>
                  <p className="mt-1.5 max-w-2xl text-sm leading-7 text-[color:var(--ink-dim)]">
                    {video.summary}
                  </p>
                </div>
                <a
                  href={video.href}
                  target="_blank"
                  rel="noreferrer"
                  className="shrink-0 rounded-xl border border-[color:var(--line)] bg-[color:var(--surface)] px-4 py-2 text-sm font-semibold text-[color:var(--ink)] transition hover:bg-[color:var(--surface-2)]"
                >
                  Open on YouTube
                </a>
              </div>
            </article>
          ))}
        </section>
      </main>
    </div>
  );
}
