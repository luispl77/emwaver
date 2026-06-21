/*
 * EMWaver user script storage (Slice 6).
 *
 * The `emwaver` Postgres schema is the ONLY place EMWaver-owned tables live; we
 * never touch core.* tables. `emwaver.scripts` holds the .emw files a signed-in
 * user has authored — the editable, save/load/run counterpart to the read-only
 * built-in ENTRY_SCRIPTS that ship in the bundle. Saving is a Plus/Max paid
 * feature ("file storage"); reading built-ins and running locally stays free, so
 * this table only ever holds entitled users' work.
 *
 * Like emwaver.devices, the schema is owned here, so ensureScriptsSchema() is a
 * real, idempotent migrator: it CREATEs the schema + table IF NOT EXISTS and is
 * safe to call on every relevant request. We run it lazily (once per process)
 * before the first read/write so a fresh deploy self-provisions without a
 * separate migration step.
 */
import { randomUUID } from "node:crypto";
import { getPool } from "./core.ts";

export type ScriptRecord = {
  id: string;
  name: string;
  body: string;
  updatedAt: string;
};

/** Max stored script body — generous for a hand-authored .emw, bounded for safety. */
export const MAX_SCRIPT_BODY_BYTES = 256 * 1024;
/** Max stored script name length. */
export const MAX_SCRIPT_NAME_LEN = 120;

let schemaReady: Promise<void> | undefined;

/**
 * Create the emwaver.scripts table if it does not exist. Idempotent and cached
 * per process: the first caller runs the DDL, everyone else awaits the same
 * promise. A failed attempt is not cached, so a transient DB outage can retry.
 */
export function ensureScriptsSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      const pool = getPool();
      // owner_uid references core.users(id); ON DELETE CASCADE keeps storage
      // clean if a core user is ever removed. Names are unique per owner so the
      // picker can treat a name as a stable file handle for the same author.
      await pool.query(`
        CREATE SCHEMA IF NOT EXISTS emwaver;
        CREATE TABLE IF NOT EXISTS emwaver.scripts (
          id          uuid PRIMARY KEY,
          owner_uid   uuid NOT NULL REFERENCES core.users(id) ON DELETE CASCADE,
          name        text NOT NULL,
          body        text NOT NULL,
          updated_at  timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS scripts_owner_idx ON emwaver.scripts (owner_uid);
        CREATE UNIQUE INDEX IF NOT EXISTS scripts_owner_name_idx
          ON emwaver.scripts (owner_uid, name);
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
  id: string;
  name: string;
  body: string;
  updated_at: Date | string;
}): ScriptRecord {
  return {
    id: row.id,
    name: row.name,
    body: row.body,
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

/** All scripts owned by a user, most recently updated first. */
export async function listScripts(ownerUid: string): Promise<ScriptRecord[]> {
  await ensureScriptsSchema();
  const pool = getPool();
  const { rows } = await pool.query(
    `SELECT id, name, body, updated_at
       FROM emwaver.scripts
      WHERE owner_uid = $1
      ORDER BY updated_at DESC`,
    [ownerUid],
  );
  return rows.map(mapRow);
}

/** A single owned script, or null if it does not belong to the user. */
export async function getScript(ownerUid: string, id: string): Promise<ScriptRecord | null> {
  await ensureScriptsSchema();
  const pool = getPool();
  const { rows } = await pool.query(
    `SELECT id, name, body, updated_at
       FROM emwaver.scripts
      WHERE owner_uid = $1 AND id = $2`,
    [ownerUid, id],
  );
  return rows[0] ? mapRow(rows[0]) : null;
}

/**
 * Create a new script for an owner. Returns the stored row. Throws a tagged
 * error ("name in use") on a unique-name conflict so the endpoint can map it to
 * 409 rather than a generic 503.
 */
export async function createScript(
  ownerUid: string,
  name: string,
  body: string,
): Promise<ScriptRecord> {
  await ensureScriptsSchema();
  const pool = getPool();
  try {
    const { rows } = await pool.query(
      `INSERT INTO emwaver.scripts (id, owner_uid, name, body)
            VALUES ($1, $2, $3, $4)
         RETURNING id, name, body, updated_at`,
      [randomUUID(), ownerUid, name, body],
    );
    return mapRow(rows[0]);
  } catch (error) {
    if (isUniqueViolation(error)) throw new ScriptNameConflict(name);
    throw error;
  }
}

/**
 * Update an existing owned script (name and/or body). Returns the updated row,
 * or null if no such script belongs to the user. Throws ScriptNameConflict on a
 * rename into a name already used by another of the owner's scripts.
 */
export async function updateScript(
  ownerUid: string,
  id: string,
  patch: { name?: string; body?: string },
): Promise<ScriptRecord | null> {
  await ensureScriptsSchema();
  const pool = getPool();
  try {
    const { rows } = await pool.query(
      `UPDATE emwaver.scripts
          SET name = COALESCE($3, name),
              body = COALESCE($4, body),
              updated_at = now()
        WHERE owner_uid = $1 AND id = $2
      RETURNING id, name, body, updated_at`,
      [ownerUid, id, patch.name ?? null, patch.body ?? null],
    );
    return rows[0] ? mapRow(rows[0]) : null;
  } catch (error) {
    if (isUniqueViolation(error)) throw new ScriptNameConflict(patch.name ?? "");
    throw error;
  }
}

/** Delete an owned script. Returns true if a row was removed. */
export async function deleteScript(ownerUid: string, id: string): Promise<boolean> {
  await ensureScriptsSchema();
  const pool = getPool();
  const { rowCount } = await pool.query(
    `DELETE FROM emwaver.scripts WHERE owner_uid = $1 AND id = $2`,
    [ownerUid, id],
  );
  return (rowCount ?? 0) > 0;
}

export class ScriptNameConflict extends Error {
  constructor(name: string) {
    super(`a script named "${name}" already exists`);
    this.name = "ScriptNameConflict";
  }
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: string }).code === "23505");
}
