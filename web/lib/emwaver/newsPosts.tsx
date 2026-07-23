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
    date: "2026-07-23",
    summary:
      "EMWaver is back as a focused IR + Sub-GHz specialist: two hardcoded workspaces in the browser, no script engine.",
    Content: function WelcomeToEmwaverPost() {
      return (
        <>
          <h1>Welcome to EMWaver</h1>
          <p>
            EMWaver is a focused IR + Sub-GHz specialist. It does two things well, straight from
            your browser: capture and replay 433 MHz sub-GHz signals, and learn and replay infrared
            remotes.
          </p>

          <h2>Two workspaces</h2>
          <ul>
            <li>
              <strong>Sub-GHz</strong> — capture, replay, and transmit on 433 MHz with the CC1101
              radio, in both packet and raw modes.
            </li>
            <li>
              <strong>Infrared</strong> — learn, browse, and transmit IR remotes.
            </li>
          </ul>
          <p>
            There is no script engine and no AI agent. The workspaces are purpose-built and
            hardcoded — you don&apos;t write code to use them.
          </p>

          <h2>The hardware</h2>
          <p>
            It runs on the EMWaver Air — an ESP32-S3 with a CC1101 radio and IR receiver + LEDs — or
            on any ESP32-S3 you flash with the firmware. The device dials an outbound secure
            WebSocket to emwaver.ai, and the browser is the control UI.
          </p>

          <h2>Where this blog goes</h2>
          <p>
            We&apos;ll use News for release notes and short, practical posts about capturing and
            replaying signals with EMWaver.
          </p>
        </>
      );
    },
  },
];

export function getNewsPost(slug: string): NewsPost | null {
  return NEWS_POSTS.find((p) => p.slug === slug) ?? null;
}
