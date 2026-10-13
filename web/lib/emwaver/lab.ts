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
