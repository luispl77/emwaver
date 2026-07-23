import Link from "next/link";
import { SiteHeader } from "@/components/emwaver/SiteHeader";
import { CatalogImage } from "@/components/emwaver/CatalogImage";
import {
  getFeaturedDevice,
  getCarrierDevice,
  getLegacyBoards,
  getArchiveDevices,
  type HardwareDevice,
} from "@/lib/emwaver/hardwareCatalog";
import { BuilderClient } from "@/app/hardware/BuilderClient";

// Known-good local hero image for the Air (the catalog `image` resolves to a
// GitHub raw URL; the hero uses the bundled copy so it always renders).
const AIR_HERO = "/hardware-catalog/hardware/emwaver-v2/IMG_0068.jpg";

// Bundled bare-board carrier image — the Carrier is the DIY base board you
// populate yourself, so this is deliberately the unpopulated PCB.
const CARRIER_BASE = "/hardware-catalog/hardware/EMWAVER_DIY_V1";
const CARRIER_IMAGE = `${CARRIER_BASE}/IMG_0093.jpg`;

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
              href={`/device/${device.slug}`}
              className="inline-flex items-center justify-center rounded-xl bg-[color:var(--aqua)] px-6 py-3 text-sm font-semibold text-[color:var(--paper)] transition hover:opacity-90"
            >
              Build it yourself &rarr;
            </Link>
            <span
              aria-disabled="true"
              className="inline-flex cursor-not-allowed items-center justify-center rounded-xl border border-[color:var(--line)] bg-[color:var(--surface-3)] px-6 py-3 text-sm font-semibold text-[color:var(--ink-dim)] opacity-80"
            >
              Buy — coming soon
            </span>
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

function CarrierFeature({ device }: { device: HardwareDevice }) {
  return (
    <section className="border-t border-[color:var(--line)] pt-12 pb-14">
      <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.28em] text-[color:var(--sky)]">
        The DIY base board
      </div>
      <div className="mt-5 grid gap-8 lg:grid-cols-[1.02fr_0.98fr] lg:items-center">
        <div className="order-2 lg:order-1">
          <div className="flex items-baseline gap-3">
            <h2 className="text-4xl font-semibold tracking-tight text-[color:var(--ink)] md:text-5xl">
              {device.title}
            </h2>
            <span className="rounded-full border border-[color:var(--line)] bg-[color:var(--surface)] px-2.5 py-0.5 text-[11px] font-semibold text-[color:var(--ink-dim)]">
              DIY board
            </span>
          </div>
          <p className="max-w-xl pt-4 text-[15px] leading-7 text-[color:var(--ink-dim)]">
            The DIY base board for building your own EMWaver. It has an onboard IR
            receiver and IR transmit LEDs — add your own ESP32-S3 and CC1101 to run
            the same firmware as the Air.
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
              href={`/device/${device.slug}`}
              className="inline-flex items-center justify-center rounded-xl bg-[color:var(--aqua)] px-6 py-3 text-sm font-semibold text-[color:var(--paper)] transition hover:opacity-90"
            >
              Build it yourself &rarr;
            </Link>
            <span
              aria-disabled="true"
              className="inline-flex cursor-not-allowed items-center justify-center rounded-xl border border-[color:var(--line)] bg-[color:var(--surface-3)] px-6 py-3 text-sm font-semibold text-[color:var(--ink-dim)] opacity-80"
            >
              Buy — coming soon
            </span>
          </div>
        </div>
        <div className="order-1 lg:order-2">
          <div className="overflow-hidden rounded-2xl border border-[color:var(--line)] bg-[color:var(--image-well)] shadow-[0_40px_120px_var(--shadow-heavy)]">
            <div className="relative aspect-[4/3] w-full">
              <CatalogImage
                src={CARRIER_IMAGE}
                alt={`${device.title} — bare DIY base board`}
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
        href={`/device/${device.slug}`}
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
      </div>
    </div>
  );
}

export default function DevicePage() {
  const air = getFeaturedDevice();
  const carrier = getCarrierDevice();
  const legacy = getLegacyBoards();
  const archive = getArchiveDevices();

  return (
    <div className="min-h-dvh">
      <SiteHeader />

      <main className="mx-auto max-w-6xl px-5 py-10">
        {/* ─── EMWAVER AIR (the one) ─── */}
        {air && <AirHero device={air} />}

        {/* ─── EMWAVER CARRIER (DIY base board, bare board only) ─── */}
        {carrier && <CarrierFeature device={carrier} />}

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
