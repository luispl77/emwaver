import Link from "next/link";
import { SiteHeader } from "@/components/emwaver/SiteHeader";
import { CatalogImage } from "@/components/emwaver/CatalogImage";
import {
  getFeaturedDevice,
  getLegacyBoards,
  getArchiveDevices,
  type HardwareDevice,
} from "@/lib/emwaver/hardwareCatalog";
import { BuilderClient } from "@/app/hardware/BuilderClient";

// Known-good local hero image for the Air (the catalog `image` resolves to a
// GitHub raw URL; the hero uses the bundled copy so it always renders).
const AIR_HERO = "/hardware-catalog/hardware/emwaver-v2/IMG_0068.jpg";

function formatDesignDate(value: string | null): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-US", { month: "short", year: "numeric" });
}

function AirHero({ device }: { device: HardwareDevice }) {
  const designDate = formatDesignDate(device.designDate);
  return (
    <section className="pb-14">
      <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.28em] text-[color:var(--aqua)]">
        The EMWaver device
      </div>
      <div className="mt-5 grid gap-8 lg:grid-cols-[1.02fr_0.98fr] lg:items-center">
        <div className="order-2 lg:order-1">
          <div className="flex items-baseline gap-3">
            <h1 className="text-4xl font-semibold tracking-tight text-[color:var(--ink)] md:text-5xl">
              {device.title}
            </h1>
            <span className="rounded-full border border-[color:var(--line)] bg-[color:var(--aqua-tint)] px-2.5 py-0.5 text-[11px] font-semibold text-[color:var(--aqua)]">
              Current
            </span>
          </div>
          <p className="max-w-xl pt-4 text-[15px] leading-7 text-[color:var(--ink-dim)]">
            {device.description}
          </p>
          {device.tags.length > 0 && (
            <div className="mt-5 flex flex-wrap gap-1.5">
              {device.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full border border-[color:var(--line)] bg-[color:var(--surface)] px-2.5 py-0.5 font-mono text-[11px] text-[color:var(--ink-dim)]"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <Link
              href={`/build/${device.slug}`}
              className="inline-flex items-center justify-center rounded-xl bg-[color:var(--aqua)] px-6 py-3 text-sm font-semibold text-[color:var(--paper)] transition hover:opacity-90"
            >
              Hardware &amp; build files
            </Link>
            {(device.publicHardwareUrl || device.githubUrl) && (
              <a
                href={(device.publicHardwareUrl || device.githubUrl) as string}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 rounded-xl border border-[color:var(--line)] bg-[color:var(--surface)] px-5 py-3 text-sm font-semibold text-[color:var(--ink)] transition hover:bg-[color:var(--surface-2)]"
              >
                <GithubIcon />
                Open hardware
              </a>
            )}
            {designDate && (
              <span className="font-mono text-[11px] tabular-nums text-[color:var(--ink-dim)]">
                designed {designDate}
              </span>
            )}
          </div>
        </div>
        <div className="order-1 lg:order-2">
          <div className="overflow-hidden rounded-2xl border border-[color:var(--line)] bg-[color:var(--image-well)] shadow-[0_40px_120px_var(--shadow-heavy)]">
            <div className="relative aspect-[4/3] w-full">
              <CatalogImage
                src={AIR_HERO}
                alt={device.title}
                className="h-full w-full object-cover"
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function DeviceCard({ device }: { device: HardwareDevice }) {
  const designDate = formatDesignDate(device.designDate);
  return (
    <div className="group relative overflow-hidden rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] transition hover:bg-[color:var(--surface-2)]">
      <Link
        href={`/build/${device.slug}`}
        aria-label={`Open ${device.title}`}
        className="absolute inset-0 z-10"
      />
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-[color:var(--image-well)]">
        <CatalogImage
          src={device.image}
          alt={device.title}
          className="h-full w-full object-cover transition group-hover:scale-[1.02]"
        />
      </div>
      <div className="relative z-10 pointer-events-none p-4">
        <div className="flex items-baseline justify-between gap-3">
          <div className="text-sm font-semibold text-[color:var(--ink)]">
            {device.title}
          </div>
          {designDate && (
            <div className="shrink-0 text-[11px] tabular-nums text-[color:var(--ink-dim)]">
              {designDate}
            </div>
          )}
        </div>
        <div className="line-clamp-2 pt-1 text-xs text-[color:var(--ink-dim)]">
          {device.description}
        </div>
        {device.tags.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {device.tags.slice(0, 4).map((tag) => (
              <span
                key={tag}
                className="rounded-full border border-[color:var(--line)] bg-[color:var(--surface)] px-2 py-0.5 text-[10px] text-[color:var(--ink-dim)]"
              >
                {tag}
              </span>
            ))}
          </div>
        )}
        {device.publicHardwareUrl && (
          <div className="pointer-events-auto relative z-20 mt-3 flex justify-end">
            <div className="flex flex-wrap justify-end gap-2">
              <a
                href={device.publicHardwareUrl}
                target="_blank"
                rel="noreferrer"
                aria-label={`Open ${device.title} hardware folder`}
                className="inline-flex items-center gap-2 rounded-full border border-[color:var(--line)] bg-[color:var(--surface)] px-3 py-1.5 text-[11px] font-semibold text-[color:var(--ink)] transition hover:bg-[color:var(--surface-2)]"
              >
                <GithubIcon />
                Hardware
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function GithubIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-3.5 w-3.5 fill-current"
    >
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.2-.02-2.17-3.2.7-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.04-.72.08-.71.08-.71 1.15.08 1.75 1.18 1.75 1.18 1.02 1.75 2.68 1.25 3.33.96.1-.74.4-1.25.72-1.54-2.55-.29-5.24-1.27-5.24-5.68 0-1.26.45-2.29 1.18-3.09-.12-.29-.51-1.46.11-3.05 0 0 .96-.31 3.15 1.18a10.9 10.9 0 0 1 5.74 0c2.18-1.49 3.14-1.18 3.14-1.18.62 1.59.23 2.76.11 3.05.73.8 1.18 1.83 1.18 3.09 0 4.42-2.69 5.39-5.26 5.67.41.35.78 1.04.78 2.1 0 1.52-.01 2.74-.01 3.12 0 .31.21.68.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
    </svg>
  );
}

export default function BuildPage() {
  const air = getFeaturedDevice();
  const legacy = getLegacyBoards();
  const archive = getArchiveDevices();

  return (
    <div className="min-h-dvh">
      <SiteHeader />

      <main className="mx-auto max-w-6xl px-5 py-10">
        {/* ─── EMWAVER AIR (the one) ─── */}
        {air && <AirHero device={air} />}

        {/* ─── OLDER EMWAVER DESIGNS (the eight, collapsed) ─── */}
        {legacy.length > 0 && (
          <section className="border-t border-[color:var(--line)] pt-8 pb-6">
            <details className="group">
              <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold text-[color:var(--ink-dim)] hover:text-[color:var(--ink)] [&::-webkit-details-marker]:hidden">
                <span className="transition group-open:rotate-90">&#9654;</span>
                Older EMWaver designs ({legacy.length})
              </summary>
              <p className="max-w-2xl pt-3 text-sm leading-7 text-[color:var(--ink-dim)]">
                Earlier EMWaver boards, kept for reference. The EMWaver Air supersedes
                them as the single supported device, but these designs stay open —
                browse a board for its schematic, fabrication files, and case.
              </p>

              <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {legacy.map((device) => (
                  <DeviceCard key={device.slug} device={device} />
                ))}
              </div>

              {/* Legacy STM32 board builder, nested under older designs */}
              <div className="mt-10 border-t border-[color:var(--line)] pt-8">
                <h3 className="text-lg font-semibold tracking-tight text-[color:var(--ink)]">
                  Legacy board builder (STM32)
                </h3>
                <p className="max-w-2xl pb-6 pt-2 text-sm text-[color:var(--ink-dim)]">
                  Configure and download fabrication files for the original
                  host-backed EMWaver STM32 board. Choose which sections to include,
                  preview the variant, and download matching BOM and Gerber files.
                </p>
                <BuilderClient />
              </div>
            </details>
          </section>
        )}

        {/* ─── PROTOTYPES & ARCHIVE (collapsed) ─── */}
        {archive.length > 0 && (
          <section className="border-t border-[color:var(--line)] pt-8 pb-12">
            <details className="group">
              <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold text-[color:var(--ink-dim)] hover:text-[color:var(--ink)] [&::-webkit-details-marker]:hidden">
                <span className="transition group-open:rotate-90">&#9654;</span>
                Prototypes &amp; early boards ({archive.length})
              </summary>
              <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {archive.map((device) => (
                  <DeviceCard key={device.slug} device={device} />
                ))}
              </div>
            </details>
          </section>
        )}
      </main>
    </div>
  );
}
