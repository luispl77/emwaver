import Link from "next/link";

export function NewsMobileNav() {
  return (
    <details className="rounded-2xl border border-[color:var(--line)] bg-[color:var(--glass)] p-3 backdrop-blur">
      <summary className="cursor-pointer list-none text-sm font-semibold text-[color:var(--ink)]">
        EMWaver
        <span className="pl-2 text-xs font-semibold text-[color:var(--ink-dim)]">
          (tap for posts)
        </span>
      </summary>

      <div className="mt-3 grid gap-1">
        <Link
          href="/news"
          className="rounded-xl px-3 py-2 text-sm text-[color:var(--ink-dim)] hover:bg-[color:var(--surface)] hover:text-[color:var(--ink)]"
        >
          News
        </Link>
        <Link
          href="/docs"
          className="rounded-xl px-3 py-2 text-sm text-[color:var(--ink-dim)] hover:bg-[color:var(--surface)] hover:text-[color:var(--ink)]"
        >
          Documentation
        </Link>
        <Link
          href="/support"
          className="rounded-xl px-3 py-2 text-sm text-[color:var(--ink-dim)] hover:bg-[color:var(--surface)] hover:text-[color:var(--ink)]"
        >
          Support
        </Link>
      </div>
    </details>
  );
}
