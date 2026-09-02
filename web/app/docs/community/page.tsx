import Link from "next/link";
import { SUPPORT_EMAIL } from "@/lib/emwaver/seller";

export default function DocsCommunityPage() {
  return (
    <>
      <h1>Help &amp; Feedback</h1>
      <p>
        If you need help with EMWaver, want to report an issue, or want to share what you are
        building, email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
      </p>

      <h2>What to write about</h2>
      <ul>
        <li>Setup and board connection issues.</li>
        <li>Questions about the Remotes, Sampler, Sub-GHz, and Packet screens.</li>
        <li>Help with firmware updates through the web flasher.</li>
        <li>Bug reports, feature ideas, and workflow feedback.</li>
      </ul>

      <h2>Before you write</h2>
      <p>
        It helps to include your phone, the app version, and what you were doing when something broke.
        If your question is about capturing or replaying a signal, the{" "}
        <Link href="/docs/tutorials">tutorials</Link> and the{" "}
        <Link href="/docs/hardware">hardware reference</Link> are the best places to check first.
      </p>
    </>
  );
}
