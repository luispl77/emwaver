/*
 * Server environment for emwaver.ai.
 *
 * There is one setting left. Accounts, billing, the database, Firebase, the
 * session secret and the agent backend all went with the pivot to native apps:
 * the site serves static pages and fronts the IR API, and holds no state.
 */

/**
 * The IrpTransmogrifier sidecar, which turns a protocol code into microsecond
 * pulses. Internal-network only; the browser and the phone apps never see it.
 *
 * Empty when unset, which the IR routes answer as a 503. IRDB browsing does not
 * go through the sidecar and keeps working regardless.
 */
export function getIrServiceUrl(): string {
  return (process.env.IR_SERVICE_URL ?? "").trim().replace(/\/$/, "");
}
