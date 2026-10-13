import Link from "next/link";
import { LAB_URL } from "@/lib/emwaver/lab";
import { SELLER_NAME } from "@/lib/emwaver/seller";

// No Pricing entry: the store went with the rest of the accounts/billing surface,
// and /pricing has no route — it was a 404 in the footer of every page.
const links = [
  { href: "/device", label: "Device" },
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "/support", label: "Support" },
  { href: "/docs", label: "Docs" },
];


export function SiteFooter() {
  return (
    <footer className="border-t border-[color:var(--line)] bg-[color:var(--glass)] px-5 py-8 backdrop-blur">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 text-sm text-[color:var(--ink-dim)] md:flex-row md:items-center md:justify-between">
        <div>
          <div className="font-semibold text-[color:var(--ink)]">EMWaver</div>
          <div className="mt-1 text-xs">
            Describe it, plug it in, flash it from your browser. By {SELLER_NAME}.
          </div>
        </div>
        <nav className="flex flex-wrap gap-4">
          <a
            href={LAB_URL}
                        className="font-semibold text-[color:var(--aqua)] transition hover:text-[color:var(--ink)]"
          >
            EMWaver Lab
          </a>
          {links.map((link) => (
            <Link key={link.href} href={link.href} className="transition hover:text-[color:var(--ink)]">
              {link.label}
            </Link>
          ))}
        </nav>
      </div>
    </footer>
  );
}
