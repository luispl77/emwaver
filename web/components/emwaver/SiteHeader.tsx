"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { societyRouteUrl } from "@/lib/emwaver/societySite";
import { AccountControls } from "@/components/emwaver/AccountControls";

const nav = [
  { href: "/device", label: "Device" },
  { href: "/pricing", label: "Pricing" },
  { href: "/docs", label: "Documentation" },
  { href: "/videos", label: "Videos" },
  { href: societyRouteUrl("/society"), label: "Community" },
];

export function SiteHeader() {
  const pathname = usePathname() || "/";
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  function closeMobileMenu() {
    setMobileMenuOpen(false);
  }

  return (
    <>
      <header className="fixed inset-x-0 top-0 z-50 border-b border-[color:var(--line)] bg-[color:var(--glass)] backdrop-blur">
        <div className="flex w-full items-center justify-between gap-4 px-5 py-4">
          <div className="flex items-center gap-3">
            <a
              href="https://continualmi.com"
              className="h-9 w-9 overflow-hidden rounded-xl border border-[color:var(--line)] bg-[color:var(--surface)] p-1"
              aria-label="Continual MI"
            >
              <Image
                src="/continuous-logo.png"
                alt="Continual MI"
                width={36}
                height={36}
                className="h-full w-full object-contain"
              />
            </a>
            <Link href="/" className="flex items-center gap-3">
              <div className="leading-tight">
                <div className="text-[15px] font-semibold tracking-tight text-[color:var(--ink)]">
                  EMWaver
                </div>
                <div className="text-[12px] text-[color:var(--ink-dim)]">
                  A Continual MI platform
                </div>
              </div>
            </Link>
          </div>

          <div className="hidden items-center gap-3 md:flex">
            <nav className="flex items-center gap-2 text-[13px] text-[color:var(--ink-dim)]">
            {nav.map((item) => {
              const external = item.href.startsWith("http");
              const active =
                item.href === "/"
                  ? pathname === "/"
                  : pathname === item.href || pathname.startsWith(`${item.href}/`);
              const navClass =
                "rounded-lg px-3 py-2 transition " +
                (active
                  ? "bg-[color:var(--surface-2)] text-[color:var(--ink)]"
                  : "text-[color:var(--ink-dim)] hover:bg-[color:var(--surface)] hover:text-[color:var(--ink)]");

              return external ? (
                <a
                  key={item.href}
                  href={item.href}
                  target="_blank"
                  rel="noreferrer"
                  className={navClass}
                >
                  {item.label}
                </a>
              ) : (
                <Link key={item.href} href={item.href} className={navClass}>
                  {item.label}
                </Link>
              );
            })}
            </nav>
            <Link
              href="/air"
              className="inline-flex items-center justify-center rounded-lg bg-[color:var(--aqua)] px-4 py-2 text-[13px] font-semibold text-[color:var(--paper)] transition hover:opacity-90"
            >
              Launch app
            </Link>
            <AccountControls />
          </div>

          <div className="flex items-center gap-2 md:hidden">
            <AccountControls />
            <button
              type="button"
              className="inline-flex items-center justify-center rounded-xl border border-[color:var(--line)] bg-[color:var(--surface)] px-3 py-2 text-sm font-semibold text-[color:var(--ink)]"
              onClick={() => setMobileMenuOpen((value) => !value)}
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-site-nav"
            >
              Menu
            </button>
          </div>
        </div>
        {mobileMenuOpen ? (
          <nav
            id="mobile-site-nav"
            className="border-t border-[color:var(--line)] bg-[color:var(--glass-heavy)] px-5 py-3 md:hidden"
          >
            <div className="flex flex-col gap-2 text-sm text-[color:var(--ink)]">
              {nav.map((item) => {
                const external = item.href.startsWith("http");
                const active =
                  item.href === "/"
                    ? pathname === "/"
                    : pathname === item.href || pathname.startsWith(`${item.href}/`);
                const navClass =
                  "rounded-xl px-3 py-3 transition " +
                  (active
                    ? "bg-[color:var(--surface-2)] text-[color:var(--ink)]"
                    : "text-[color:var(--ink-dim)] hover:bg-[color:var(--surface)] hover:text-[color:var(--ink)]");

                return external ? (
                  <a
                    key={item.href}
                    href={item.href}
                    target="_blank"
                    rel="noreferrer"
                    className={navClass}
                    onClick={closeMobileMenu}
                  >
                    {item.label}
                  </a>
                ) : (
                  <Link key={item.href} href={item.href} className={navClass} onClick={closeMobileMenu}>
                    {item.label}
                  </Link>
                );
              })}
              <Link
                href="/air"
                onClick={closeMobileMenu}
                className="rounded-xl bg-[color:var(--aqua)] px-3 py-3 text-center font-semibold text-[color:var(--paper)]"
              >
                Launch app
              </Link>
            </div>
          </nav>
        ) : null}
      </header>
      <div className="h-[74px]" aria-hidden="true" />
    </>
  );
}
