import Link from "next/link";

export default function SubGhzTutorial() {
  return (
    <>
      <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[color:var(--sky)]">
        Tutorial
      </div>
      <h1>Capture &amp; replay a 433 MHz signal</h1>
      <p>
        The EMWaver Air&apos;s CC1101 radio can record an on-off-keyed (OOK) signal — a
        keyfob, a remote socket, a doorbell — inspect the waveform, and retransmit it. This
        all runs in the browser with your Air paired.
      </p>

      <div className="rounded-xl border border-[color:var(--line)] bg-[color:var(--copper-tint)] px-4 py-3 text-sm leading-6 text-[color:var(--ink-dim)]">
        Only capture and transmit signals you&apos;re authorized to. Radio rules and ISM-band
        limits vary by country — stay within them.
      </div>

      <h2>What you need</h2>
      <ul>
        <li>An EMWaver Air, powered on and paired in the browser (it shows <em>connected</em>).</li>
        <li>A 433 MHz OOK source to capture — e.g. a remote socket or simple keyfob.</li>
      </ul>

      <h2>Steps</h2>
      <ol>
        <li>
          <strong>Open the radio script.</strong> Run <code>cc1101.emw</code> on emwaver.ai.
          The script renders its controls and a live signal plot.
        </li>
        <li>
          <strong>Initialize the radio.</strong> Hit <em>Initialize</em> to bring up the
          CC1101 at 433.92 MHz in OOK mode. (This reads the radio&apos;s registers, so it
          takes a moment over the relay.)
        </li>
        <li>
          <strong>Record.</strong> Press <em>Record</em>, then trigger your remote close to
          the Air. You&apos;ll see the burst drawn on the plot; the on-board white LED follows
          the radio&apos;s data line, so activity is visible on the board too.
        </li>
        <li>
          <strong>Stop &amp; inspect.</strong> Stop the capture and zoom the waveform to check
          you caught the full packet. The samples are buffered host-side, not on the device.
        </li>
        <li>
          <strong>Retransmit.</strong> Press <em>Retransmit</em> to clock the capture back out
          through the radio. The Air owns the microsecond timing locally, so the replay is
          faithful even over the network.
        </li>
        <li>
          <strong>Save the session</strong> to come back to the capture later.
        </li>
      </ol>

      <h2>How it works</h2>
      <p>
        Capture streams the radio&apos;s GDO0 data line to the browser in bounded windows;
        replay streams it back to a device-side ring buffer that an RMT/DMA-clocked loop
        plays out. You never load a whole signal into device RAM, and network jitter never
        sits in the timing path.
      </p>

      <p>
        If you need to recover or reflash the board first, see{" "}
        <Link href="/docs/tutorials/flashing">Flash or recover over Web Serial</Link>.
      </p>
    </>
  );
}
