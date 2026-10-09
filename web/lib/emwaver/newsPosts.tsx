import type React from "react";

export type NewsPost = {
  slug: string;
  title: string;
  date: string;
  summary: string;
  Content: () => React.JSX.Element;
};

export const NEWS_POSTS: NewsPost[] = [
  {
    slug: "welcome-to-emwaver",
    title: "Welcome to EMWaver",
    date: "2026-10-09",
    summary:
      "One pocket board, 433 MHz and infrared, on a USB-C plug that goes straight into your phone, plus native iOS and Android apps that never touch the network.",
    Content: function WelcomeToEmwaverPost() {
      return (
        <>
          <h1>Welcome to EMWaver</h1>
          <p>
            EMWaver is a small board that does two things well: <strong>433 MHz</strong> sub-GHz
            radio and <strong>infrared</strong>. It sits on a USB-C plug that goes straight into
            your phone. You don&apos;t need a cable, an adapter, a driver or an account.
          </p>

          <h2>One device</h2>
          <p>
            There is one board. It has an STM32 microcontroller, a TI CC1101 radio on the 433 MHz
            band, and an infrared receiver and emitter, all on one PCB. It merges two earlier
            prototypes. One handled sub-GHz radio, the other infrared. The second antenna went to
            make room. There are no GPIO headers, no Wi-Fi and no battery.
          </p>
          <p>
            It speaks class-compliant USB-MIDI. That is what makes it work on an iPhone. iOS
            recognises it through Core MIDI with no MFi chip and no pairing, and Android needs no
            driver.
          </p>

          <h2>Two apps, five screens</h2>
          <p>
            The iOS and Android apps are the product. Both have the same five screens:
          </p>
          <ul>
            <li>
              <strong>Home</strong>: the connection, the board, its firmware version and a
              terminal.
            </li>
            <li>
              <strong>Remotes</strong>: search the infrared catalogue bundled in the app, or learn
              a key from the remote in your hand.
            </li>
            <li>
              <strong>Sampler</strong>: capture a raw signal, look at its timing and send it back.
            </li>
            <li>
              <strong>Sub-GHz</strong>: tune the CC1101 and transmit on 433 MHz.
            </li>
            <li>
              <strong>Packet</strong>: send and receive fixed-length packets.
            </li>
          </ul>

          <h2>Nothing leaves your phone</h2>
          <p>
            Neither app makes a network call. The infrared catalogue ships inside the app, and
            encoding and decoding run on the phone. Your remotes and captures stay on the device.
            Firmware updates are the one thing that goes through emwaver.ai, with the{" "}
            <a href="/flash">web flasher</a>, and only when you choose to run one.
          </p>

          <h2>What happened to the old EMWaver</h2>
          <p>
            Earlier EMWaver boards had an ESP32, Wi-Fi, a browser control panel, a cloud relay and a
            scripting language. That breadth made them hard to finish and hard to carry, so it is
            all gone. This board is small on purpose.
          </p>

          <h2>When</h2>
          <p>
            It is not for sale yet. The board design is being finished, and it will be certified
            for the EU 433 MHz band before it ships. News will carry release notes and short,
            practical posts as that happens.
          </p>
        </>
      );
    },
  },
];

export function getNewsPost(slug: string): NewsPost | null {
  return NEWS_POSTS.find((p) => p.slug === slug) ?? null;
}
