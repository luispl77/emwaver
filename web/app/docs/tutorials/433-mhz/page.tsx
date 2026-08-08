import Link from "next/link";

export default function SubGhzTutorial() {
  return (
    <>
      <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[color:var(--sky)]">
        Tutorial
      </div>
      <h1>Capture &amp; replay a 433 MHz signal</h1>
      <p>
        The board&apos;s CC1101 radio can record an on-off-keyed (OOK) signal — a keyfob, a
        remote socket, a doorbell — inspect the waveform, and retransmit it. This all runs
        in the app, on your phone.
      </p>

      <div className="rounded-xl border border-[color:var(--line)] bg-[color:var(--copper-tint)] px-4 py-3 text-sm leading-6 text-[color:var(--ink-dim)]">
        Only capture and transmit signals you&apos;re authorized to. Radio rules and ISM-band
        limits vary by country — stay within them.
      </div>

      <h2>What you need</h2>
      <ul>
        <li>The board plugged into your phone (the Home screen shows it connected).</li>
        <li>A 433 MHz OOK source to capture — e.g. a remote socket or simple keyfob.</li>
      </ul>

      <h2>Steps</h2>
      <ol>
        <li>
          <strong>Open the Sub-GHz screen</strong> in the app. It shows the radio controls
          and a live signal plot.
        </li>
        <li>
          <strong>Initialize the radio.</strong> Hit <em>Initialize</em> to bring up the
          CC1101 at 433.92 MHz in OOK mode. The register maths runs on the board, not in
          the app.
        </li>
        <li>
          <strong>Record.</strong> Press <em>Record</em>, then trigger your remote close to
          the board. You&apos;ll see the burst drawn on the plot.
        </li>
        <li>
          <strong>Stop &amp; inspect.</strong> Stop the capture and zoom the waveform to check
          you caught the full packet. The samples are buffered on the phone, not on the board.
        </li>
        <li>
          <strong>Retransmit.</strong> Press <em>Retransmit</em> to clock the capture back
          out through the radio. The board owns the microsecond timing, so the replay is
          faithful.
        </li>
        <li>
          <strong>Save the capture</strong> to come back to it later. It stays on your phone.
        </li>
      </ol>

      <h2>How it works</h2>
      <p>
        Capture streams the radio&apos;s data line to the app in bounded windows; replay
        streams it back to a ring buffer on the board that a timer-clocked loop plays out.
        You never load a whole signal into the board&apos;s RAM, and the app never sits in
        the microsecond timing path.
      </p>

      <p>
        If you need to recover or reflash the board first, see{" "}
        <Link href="/docs/tutorials/flashing">Flash or recover over WebUSB</Link>.
      </p>
    </>
  );
}
