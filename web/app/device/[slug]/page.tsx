import Link from "next/link";
import { notFound } from "next/navigation";
import { SiteHeader } from "@/components/emwaver/SiteHeader";
import { DeviceGallery } from "@/app/device/[slug]/DeviceGallery";
import {
  getHardwareCatalog,
  getHardwareDevice,
  FEATURED_BOARD_ID,
  CARRIER_BOARD_ID,
  type BuildAsset,
  type HardwareDevice,
} from "@/lib/emwaver/hardwareCatalog";

// Checkout isn't live yet — the Buy button is disabled. Until then this is the
// channel to be notified / arrange a unit. Wire a real checkout here later.
const NOTIFY_URL = "https://discord.gg/eHMfkp5Vjd";

// Build-it-yourself design files for the two current boards. These are copied
// into /public (the repo's hardware/ folder is outside the web build, and
// GitHub-raw URLs aren't reliable for the proprietary repo), so the public site
// serves them directly via plain download anchors — no checkout involved.
const DESIGN_FILES: Record<string, { label: string; href: string }[]> = {
  [FEATURED_BOARD_ID]: [
    { label: "Schematic (PDF)", href: "/hardware-design/emwaver-air/Schematic_EMWAVER_AIR_2026-03-26.pdf" },
    { label: "PCB (PDF)", href: "/hardware-design/emwaver-air/PCB_PCB_EMWAVER_AIR_2026-03-26.pdf" },
    { label: "Gerber (ZIP)", href: "/hardware-design/emwaver-air/Gerber_EMWAVER_AIR_PCB_EMWAVER_AIR_2026-03-26.zip" },
    { label: "BOM (CSV)", href: "/hardware-design/emwaver-air/BOM_EMWAVER_AIR_2026-03-26.csv" },
  ],
  [CARRIER_BOARD_ID]: [
    { label: "Schematic (PDF)", href: "/hardware-design/emwaver-carrier/Schematic_EMWAVER_CARRIER_2026-03-26.pdf" },
    { label: "PCB (PDF)", href: "/hardware-design/emwaver-carrier/PCB_PCB_EMWAVER_CARRIER_2026-03-26.pdf" },
    { label: "Gerber (ZIP)", href: "/hardware-design/emwaver-carrier/Gerber_EMWAVER_CARRIER_PCB_EMWAVER_CARRIER_2026-03-26.zip" },
    { label: "BOM (CSV)", href: "/hardware-design/emwaver-carrier/BOM_EMWAVER_CARRIER_2026-03-26.csv" },
  ],
};

export function generateStaticParams() {
  return getHardwareCatalog().map((device) => ({ slug: device.slug }));
}

function formatDesignDate(value: string | null): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-US", { month: "short", year: "numeric" });
}

function ExternalLink({
  href,
  label,
  download,
  disabled = false,
}: {
  href: string | null;
  label: string;
  download?: boolean;
  disabled?: boolean;
}) {
  const className =
    "rounded-xl border px-4 py-2.5 text-sm font-semibold transition";

  if (!href || disabled) {
    return (
      <span
        aria-disabled="true"
        className={`${className} cursor-not-allowed border-[color:var(--line)] bg-[color:var(--surface-3)] text-[color:var(--ink-dim)] opacity-70`}
      >
        {label}
      </span>
    );
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      download={download}
      className={`${className} border-[color:var(--line)] bg-[color:var(--surface)] text-[color:var(--ink)] hover:bg-[color:var(--surface-2)]`}
    >
      {label}
    </a>
  );
}

function BuildAssetButton({ asset }: { asset: BuildAsset }) {
  const isDownload = asset.mode === "download";
  return (
    <ExternalLink
      href={asset.href}
      label={
        asset.available
          ? `${isDownload ? "Download" : "Open"} ${asset.label}`
          : `${asset.label} coming soon`
      }
      download={isDownload && asset.available}
      disabled={!asset.available}
    />
  );
}

function DesignFileLink({ label, href }: { label: string; href: string }) {
  return (
    <a
      href={href}
      download
      className="rounded-xl border border-[color:var(--line)] bg-[color:var(--surface)] px-4 py-2.5 text-sm font-semibold text-[color:var(--ink)] transition hover:bg-[color:var(--surface-2)]"
    >
      Download {label}
    </a>
  );
}

function getMcuLabel(device: HardwareDevice): string | null {
  const tags = device.tags.map((tag) => tag.toLowerCase());
  const requires = device.requires.map((item) => item.toLowerCase());
  const description = device.description.toLowerCase();

  if (device.group === "esp32") {
    if (tags.includes("esp32-s3") || description.includes("esp32-s3")) return "ESP32-S3";
    if (tags.includes("esp32-s2") || description.includes("esp32-s2")) return "ESP32-S2";
    if (tags.includes("esp8266")) return "ESP8266";
    return "ESP32";
  }

  if (
    tags.includes("esp32-s3") ||
    requires.some((item) => item.includes("esp32-s3")) ||
    description.includes("esp32-s3")
  ) {
    return "ESP32-S3";
  }

  if (
    device.group === "stm32" ||
    tags.includes("stm32f042") ||
    description.includes("stm32f042") ||
    device.parent === "GPIO_WAVER"
  ) {
    return "STM32F042";
  }

  return null;
}

export default async function BuildDevicePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const device = getHardwareDevice(slug);
  if (!device) notFound();

  const hasAnyBuildAsset = device.buildAssets.some((asset) => asset.available);
  const mcuLabel = getMcuLabel(device);
  const designDate = formatDesignDate(device.designDate);

  const isFeatured = device.slug === FEATURED_BOARD_ID;
  // The Air and the Carrier (the DIY base board) are the two current boards. Both
  // show a "coming soon" block (checkout isn't wired — the note points to Discord
  // for sale notifications) plus a "Build it yourself" area with their open
  // design files, so anyone can build one now.
  const isCarrier = device.slug === CARRIER_BOARD_ID;
  const buyNote = (subject: string) => (
    <>
      Pricing and checkout aren&apos;t live yet.{" "}
      <a
        href={NOTIFY_URL}
        target="_blank"
        rel="noreferrer"
        className="text-[color:var(--sky)] underline decoration-[color:var(--link-underline)] hover:decoration-[color:var(--link-underline-hover)]"
      >
        Join the Discord
      </a>{" "}
      to be notified when the {subject} goes on sale.
    </>
  );
  const buy = isFeatured
    ? { title: "EMWaver Air", note: buyNote("Air") }
    : isCarrier
      ? { title: "EMWaver Carrier", note: buyNote("carrier") }
      : null;

  // Air + Carrier ship their full design so anyone can build one.
  const designFiles = DESIGN_FILES[device.slug] ?? null;

  const specs: { label: string; value: string }[] = [];
  if (mcuLabel) specs.push({ label: "MCU", value: mcuLabel });
  if (designDate) specs.push({ label: "Design date", value: designDate });

  return (
    <div className="min-h-dvh">
      <SiteHeader />

      <main className="mx-auto max-w-6xl px-5 py-10">
        <div className="pb-4">
          <Link
            href="/device"
            className="text-sm text-[color:var(--ink-dim)] hover:text-[color:var(--ink)]"
          >
            &larr; Back to Device
          </Link>
        </div>

        <div className="grid gap-8 lg:grid-cols-[1.1fr_0.9fr]">
          {/* Images */}
          <div className="space-y-4">
            <DeviceGallery
              images={device.images.length ? device.images : [device.image]}
              title={device.title}
            />
          </div>

          {/* Info */}
          <div className="space-y-6">
            <div>
              {device.experimental && (
                <span className="mb-2 inline-block rounded-full border border-[color:var(--line)] bg-[color:var(--copper-tint-2)] px-3 py-1 text-[11px] font-semibold text-[color:var(--copper)]">
                  Experimental
                </span>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="text-3xl font-semibold tracking-tight text-[color:var(--ink)] md:text-4xl">
                  {device.title}
                </h1>
              </div>
              <p className="max-w-lg pt-3 text-[15px] leading-7 text-[color:var(--ink-dim)]">
                {device.description}
              </p>
            </div>

            {buy && (
              <div className="rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-5">
                <div className="flex items-center justify-between gap-3">
                  <div className="text-sm font-semibold text-[color:var(--ink)]">
                    {buy.title}
                  </div>
                  <span className="rounded-full border border-[color:var(--line)] bg-[color:var(--surface)] px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.18em] text-[color:var(--ink-dim)]">
                    Coming soon
                  </span>
                </div>
                <button
                  type="button"
                  disabled
                  aria-disabled="true"
                  className="mt-4 w-full cursor-not-allowed rounded-xl border border-[color:var(--line)] bg-[color:var(--surface)] px-6 py-3 text-sm font-semibold text-[color:var(--ink-dim)] opacity-60"
                >
                  Checkout coming soon
                </button>
                <p className="mt-3 text-xs leading-6 text-[color:var(--ink-dim)]">
                  {buy.note}
                </p>
              </div>
            )}

            {designFiles && (
              <div className="rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-5">
                <div className="text-sm font-semibold text-[color:var(--ink)]">
                  Build it yourself
                </div>
                <p className="pt-2 text-sm leading-6 text-[color:var(--ink-dim)]">
                  The full design is open. Download the fabrication files and build
                  your own {device.title} — it runs the same firmware.
                </p>
                <div className="mt-4 flex flex-wrap gap-3">
                  {designFiles.map((file) => (
                    <DesignFileLink key={file.href} label={file.label} href={file.href} />
                  ))}
                </div>
              </div>
            )}

            {device.tags.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {device.tags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-full border border-[color:var(--line)] bg-[color:var(--surface)] px-3 py-1 text-xs text-[color:var(--ink-dim)]"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}

            {specs.length > 0 && (
              <dl className="divide-y divide-[color:var(--line)] border-y border-[color:var(--line)]">
                {specs.map((spec) => (
                  <div
                    key={spec.label}
                    className="flex items-baseline justify-between gap-4 py-3"
                  >
                    <dt className="text-sm text-[color:var(--ink-dim)]">
                      {spec.label}
                    </dt>
                    <dd className="text-sm font-medium text-[color:var(--ink)]">
                      {spec.value}
                    </dd>
                  </div>
                ))}
              </dl>
            )}

            {!isFeatured && !isCarrier && (
              <div>
                <div className="text-sm font-semibold text-[color:var(--ink)]">
                  Build files
                </div>
                <p className="pt-2 text-sm leading-6 text-[color:var(--ink-dim)]">
                  This is an open older design. Download its fabrication files —
                  schematic, PCB, BOM, and gerbers — to build a board yourself.
                </p>

                <div className="mt-4 flex flex-wrap gap-3">
                  {device.buildAssets.map((asset) => (
                    <BuildAssetButton key={asset.key} asset={asset} />
                  ))}
                </div>

                {!hasAnyBuildAsset && (
                  <p className="pt-4 text-xs text-[color:var(--ink-dim)]">
                    This device does not expose build resources yet.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

      </main>

    </div>
  );
}
