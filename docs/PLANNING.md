# EMWaver Planning

The durable working tracker for current EMWaver priorities. `SCHEDULE.md` is the
short-term execution tracker.

## Current Focus

- **Two apps, one behaviour.** iOS and Android are the product. They must stay
  behaviourally identical; a change to one is incomplete until the other
  matches.
- **Capability in firmware.** New radio features are new opcodes on the
  STM32F042, not byte-assembly helpers duplicated into two apps.
- **Held relaunch.** `emwaver.ai` stays held from public relaunch until the apps
  are ready. The site is public pages and the `/flash` WebUSB recovery tool —
  stateless, no accounts, and no API. The apps do not talk to it.
- **One board, one certification.** The shipping design merges the two
  prototypes into a single 433 MHz + IR board, certified in one programme.

## Active Work

| Priority | Area | Status | Notes |
| --- | --- | --- | --- |
| `P0` | iOS app — five screens | `active` | Home, Remotes, Sampler, Sub-GHz, Packet over Core MIDI. |
| `P0` | Android app — five screens | `active` | Same five screens over `android.media.midi`. Parity with iOS is the bar. |
| `P0` | `Timings` cross-platform conformance | `done` | Both copies pinned to `docs/timings-vectors.json`, counts included. Java is the reference. iOS runs on Linux via `ios/linux-tests/`. |
| `P1` | STM32F042 firmware | `active` | 32 KB flash / 6 KB RAM, both near full. Check the budget `make` prints after every build. |
| `P1` | Board bring-up | `active` | Merged 433 MHz + IR design; hardware archive under `hardware/`. |
| `P1` | Remote catalogue, bundled | `done` | 14,847 remotes / 358,572 codes shipped in both apps; 15 encoders on-device. The IR API and its Java sidecar are deleted — the apps make no network calls at all. |

## Next Up

1. Finish screen parity between the two apps.
2. Firmware opcode coverage for the five screens, inside the flash/RAM budget.
3. Keep `emwaver.ai` accurate to the shipped product before relaunch — the
   public pages still describe the retired browser + relay architecture.

## Blockers / Risks

- Flash and RAM on the STM32F042 are both close to full; new opcodes compete for
  the same budget.
- The two apps are separate codebases in different languages, so parity is
  maintained by discipline and shared fixtures rather than by shared code.
- Public site copy predates the 2026-07-25 pivot and would misdescribe the
  product if the site were relaunched as-is.

## Notes

- Keep this file concise and current.
- User-facing docs should point to https://emwaver.ai/docs/.
