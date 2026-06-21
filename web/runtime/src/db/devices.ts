/*
 * EMWaver device registry (Slice 3).
 *
 * The `emwaver` Postgres schema is the ONLY place EMWaver-owned tables live; we
 * never touch core.* tables. `emwaver.devices` scopes each provisioned Air to its
 * owner (a core.users row) so the /air picker can list "my devices" with friendly
 * names. Pairing itself stays relay-ephemeral — this table is just the registry.
 *
 * Unlike the shared core schema (applied out-of-band), the emwaver schema is owned
 * here, so ensureDevicesSchema() is a real, idempotent migrator: it CREATEs the
 * schema + table IF NOT EXISTS and is safe to call on every relevant request. We
 * run it lazily (once per process) before the first read/write so a fresh deploy
 * self-provisions without a separate migration step.
 */
import { getPool } from "./core.ts";

export type DeviceRecord = {
  deviceId: string;
  name: string | null;
  createdAt: string;
  lastSeenAt: string | null;
};

let schemaReady: Promise<void> | undefined;

/**
 * Create the emwaver.devices table if it does not exist. Idempotent and cached
 * per process: the first caller runs the DDL, everyone else awaits the same
 * promise. A failed attempt is not cached, so a transient DB outage can retry.
 */
export function ensureDevicesSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      const pool = getPool();
      // owner_uid references core.users(id); the FK is declared so an orphaned
      // device can never outlive its owner. ON DELETE CASCADE keeps the registry
      // clean if a core user is ever removed.
      await pool.query(`
        CREATE SCHEMA IF NOT EXISTS emwaver;
        CREATE TABLE IF NOT EXISTS emwaver.devices (
          device_id    text NOT NULL,
          owner_uid    uuid NOT NULL REFERENCES core.users(id) ON DELETE CASCADE,
          name         text,
          created_at   timestamptz NOT NULL DEFAULT now(),
          last_seen_at timestamptz,
          PRIMARY KEY (owner_uid, device_id)
        );
        CREATE INDEX IF NOT EXISTS devices_owner_idx ON emwaver.devices (owner_uid);
      `);
    })().catch((error) => {
      // Don't cache failures: let the next request retry the DDL.
      schemaReady = undefined;
      throw error;
    });
  }
  return schemaReady;
}

function mapRow(row: {
  device_id: string;
  name: string | null;
  created_at: Date | string;
  last_seen_at: Date | string | null;
}): DeviceRecord {
  return {
    deviceId: row.device_id,
    name: row.name,
    createdAt: new Date(row.created_at).toISOString(),
    lastSeenAt: row.last_seen_at ? new Date(row.last_seen_at).toISOString() : null,
  };
}

/** All devices owned by a user, newest first. */
export async function listDevices(ownerUid: string): Promise<DeviceRecord[]> {
  await ensureDevicesSchema();
  const pool = getPool();
  const { rows } = await pool.query(
    `SELECT device_id, name, created_at, last_seen_at
       FROM emwaver.devices
      WHERE owner_uid = $1
      ORDER BY created_at DESC`,
    [ownerUid],
  );
  return rows.map(mapRow);
}

/**
 * Register (or rename) a device for an owner. On first sight we insert; a repeat
 * upserts the friendly name (when provided) and bumps last_seen_at. Returns the
 * resulting row.
 */
export async function upsertDevice(
  ownerUid: string,
  deviceId: string,
  name?: string | null,
): Promise<DeviceRecord> {
  await ensureDevicesSchema();
  const pool = getPool();
  // COALESCE on update so a bare re-register (no name) never clobbers an existing
  // friendly name; passing a name explicitly does overwrite it (rename path).
  const { rows } = await pool.query(
    `INSERT INTO emwaver.devices (device_id, owner_uid, name, last_seen_at)
          VALUES ($1, $2, $3, now())
     ON CONFLICT (owner_uid, device_id) DO UPDATE
            SET name = COALESCE($3, emwaver.devices.name),
                last_seen_at = now()
      RETURNING device_id, name, created_at, last_seen_at`,
    [deviceId, ownerUid, name ?? null],
  );
  return mapRow(rows[0]);
}
