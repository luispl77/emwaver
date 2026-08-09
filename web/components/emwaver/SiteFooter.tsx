import Link from "next/link";
import { societyRouteUrl } from "@/lib/emwaver/societySite";

// No Pricing entry: the store went with the rest of the accounts/billing surface,
// and /pricing has no route — it was a 404 in the footer of every page.
const links = [
  { href: "/device", label: "Device" },
  { href: "/privacy", label: "Privacy" },
  { href: "/support", label: "Support" },
  { href: "/docs", label: "Docs" },
];

// Contact is handled by the parent company on continualmi.com, not on emwaver.ai.
const externalLinks = [{ href: societyRouteUrl("/contact"), label: "Contact" }];

export function SiteFooter() {
  return (
    <footer className="border-t border-[color:var(--line)] bg-[color:var(--glass)] px-5 py-8 backdrop-blur">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 text-sm text-[color:var(--ink-dim)] md:flex-row md:items-center md:justify-between">
        <div>
          <div className="font-semibold text-[color:var(--ink)]">EMWaver</div>
          <div className="mt-1 text-xs">Infrared and sub-GHz, from your phone. A Continual MI product.</div>
        </div>
        <nav className="flex flex-wrap gap-4">
          {links.map((link) => (
            <Link key={link.href} href={link.href} className="transition hover:text-[color:var(--ink)]">
              {link.label}
            </Link>
          ))}
          {externalLinks.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="transition hover:text-[color:var(--ink)]"
            >
              {link.label}
            </a>
          ))}
        </nav>
      </div>
    </footer>
  );
}
