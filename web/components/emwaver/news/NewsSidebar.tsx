import Link from "next/link";

export function NewsSidebar() {
  return (
    <div className="rounded-2xl border border-[color:var(--line)] bg-[color:var(--glass)] p-4 backdrop-blur">
      <div className="mb-3 text-xs font-semibold tracking-wide text-[color:var(--ink)]">
        EMWaver
      </div>

      <div className="space-y-1">
        <Link
          href="/news"
          className="block rounded-xl px-3 py-2 text-sm font-semibold text-[color:var(--ink)] transition hover:bg-[color:var(--surface)]"
        >
          News
        </Link>
        <Link
          href="/docs"
          className="block rounded-xl px-3 py-2 text-sm text-[color:var(--ink-dim)] transition hover:bg-[color:var(--surface)] hover:text-[color:var(--ink)]"
        >
          Documentation
        </Link>
        <Link
          href="/support"
          className="block rounded-xl px-3 py-2 text-sm text-[color:var(--ink-dim)] transition hover:bg-[color:var(--surface)] hover:text-[color:var(--ink)]"
        >
          Support
        </Link>
      </div>
    </div>
  );
}
