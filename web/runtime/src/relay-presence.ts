/*
 * Relay presence snapshot (Slice 3).
 *
 * The /api/devices endpoint needs to report which device ids currently have a
 * live `/device` socket so the picker can show online/offline dots. The relay
 * keeps that truth in its in-memory pairing map; rather than couple the HTTP
 * handler to the relay's internals (or risk an import cycle relay <-> http), the
 * relay registers a snapshot provider here and the endpoint reads it.
 *
 * If no relay is running in-process (e.g. a bench harness that mounts the HTTP
 * routes without startRelay), the provider stays null and presence reports empty
 * — devices simply render offline, which is the correct degraded behavior.
 */

/** Returns the set of device ids that currently have a live device socket. */
export type PresenceProvider = () => Set<string>;

let provider: PresenceProvider | null = null;

export function setPresenceProvider(next: PresenceProvider | null): void {
  provider = next;
}

/** Snapshot of online device ids; empty when no relay is registered. */
export function onlineDeviceIds(): Set<string> {
  return provider ? provider() : new Set<string>();
}

export function isDeviceOnline(deviceId: string): boolean {
  return provider ? provider().has(deviceId) : false;
}
