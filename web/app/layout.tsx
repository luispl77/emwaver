import type { Metadata } from "next";
import { IBM_Plex_Mono, Space_Grotesk } from "next/font/google";
import { SiteFooter } from "@/components/emwaver/SiteFooter";
import "./globals.css";

const displaySans = Space_Grotesk({
  variable: "--font-display",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const mono = IBM_Plex_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: {
    default: "EMWaver Lab · Describe it, plug it in, flash it from your browser",
    template: "%s · EMWaver",
  },
  description:
    "EMWaver Lab is a web bench where you describe the electronics you want, plug in an STM32, Arduino or ESP32 board, and an AI agent writes the firmware and the app, then flashes the board from your browser. Early access. The EMWaver device — 433 MHz and infrared, on a USB-C plug — is coming soon.",
  openGraph: {
    type: "website",
    url: "https://emwaver.ai",
    siteName: "EMWaver",
    title: "EMWaver Lab · Describe it, plug it in, flash it from your browser",
    description:
      "Describe the electronics you want and plug in an STM32, Arduino or ESP32 board. An AI agent writes the firmware and the app, and flashes the board from your browser. Early access.",
  },
  twitter: {
    card: "summary",
    title: "EMWaver Lab · Describe it, plug it in, flash it from your browser",
    description:
      "Describe the electronics you want and plug in an STM32, Arduino or ESP32 board. An AI agent writes the firmware and the app, and flashes the board from your browser.",
  },
  // Version query: the icon changed from the Continual mark at the same paths,
  // and browsers cache favicons well past a normal reload.
  icons: {
    icon: [
      { url: "/favicon.ico?v=2" },
      { url: "/app-icon.png?v=2", type: "image/png" },
    ],
    apple: "/app-icon.png?v=2",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`${displaySans.variable} ${mono.variable} emwaver-shell relative isolate min-h-screen antialiased`}>
        <div className="global-bg pointer-events-none fixed inset-0 z-0">
          <img
            src="/2015_upscale.jpg"
            alt=""
            className="global-bg-image h-full w-full object-cover"
            style={{ opacity: "var(--bg-image-opacity)" }}
          />
          <div className="global-bg-overlay absolute inset-0" style={{ background: "var(--bg-overlay-gradient)" }} />
        </div>

        <div className="relative z-10">
          {children}
          <SiteFooter />
        </div>
      </body>
    </html>
  );
}
