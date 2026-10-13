import { SUPPORT_EMAIL } from "@/lib/emwaver/seller";

// EMWaver Lab is emwaver.ai's front door (Luís, 2026-10-13): the host routes "/" (and
// /api, /app, /ui, /login) to the Lab's own process (docs/lab.md), every other path to
// this static site. So "/" here is never this export's index: link to it with a plain
// <a>, never next/link, which would render the static page client-side instead.
// Early access, sign-in by invitation: "Request access" mails the address in seller.ts.
export const LAB_URL = "/";
export const LAB_ACCESS_MAILTO = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(
  "EMWaver Lab access",
)}`;

// The Lab subscription as the public pages state it. The charge itself is the Stripe price that
// scripts/stripe/setup-lab.mjs creates (lookup key emwaver-lab-monthly); change both together.
// Sold through Stripe Managed Payments: Link (Stripe) is the merchant of record and handles VAT.
export const LAB_PLAN = {
  name: "EMWaver Lab",
  priceEur: 20,
  priceLabel: "€20 / month",
  vat: "VAT included where it applies",
} as const;
