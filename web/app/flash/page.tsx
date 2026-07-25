import { SiteHeader } from "@/components/emwaver/SiteHeader";
import { FlashClient } from "./FlashClient";

export const metadata = {
  title: "Flash an EMWaver board",
  description:
    "Recover or update EMWaver firmware over WebUSB, from Chrome on a desktop or an Android phone.",
};

/**
 * The recovery flasher.
 *
 * Why this is a web page and not a feature in the apps: the STM32F042G6 has
 * 32 KB of flash and the application fills most of it, so there is no room for
 * a bootloader that could take an update over the normal link. Updates go
 * through the chip's ROM DFU mode instead, which is destructive and needs raw
 * USB control transfers.
 *
 * WebUSB does exactly that, and Chrome ships it on desktop and on Android — so
 * one implementation replaces the macOS, Windows, Linux and Android flashers
 * that used to exist. iOS has no USB device access, so an iPhone cannot do this
 * step; the iOS app links here for the user to open somewhere else.
 */
export default function FlashPage() {
  return (
    <div className="min-h-screen bg-[color:var(--bg)]">
      <SiteHeader />

      <main className="mx-auto w-full max-w-3xl px-6 pb-24 pt-12">
        <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.28em] text-[color:var(--aqua)]">
          Recovery
        </div>

        <h1 className="mt-5 text-4xl font-semibold tracking-tight text-[color:var(--ink)]">
          Flash an EMWaver board
        </h1>

        <p className="mt-5 max-w-2xl text-lg leading-relaxed text-[color:var(--ink-soft)]">
          This writes firmware straight to the board through the STM32 ROM bootloader. Use it to
          update, or to bring back a board that will not start.
        </p>

        <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[color:var(--ink-soft)]">
          It runs in Chrome or Edge, on a desktop or on an Android phone. Nothing is uploaded — the
          firmware file is read in your browser and pushed over USB from there.
        </p>

        <FlashClient />
      </main>
    </div>
  );
}
