/*
 * EMWaver user signal storage (Slice 8).
 *
 * The sibling of emwaver.scripts: where scripts hold hand-authored .emw source,
 * `emwaver.signals` holds the captured/loaded waveforms a signed-in user has
 * saved — the persistent counterpart to the in-memory buffer the worker runs.
 * Signals are binary, so the body is a `bytea` column (not base64 text): captures
 * come through bounded device-side windows, so a saved signal is small, but we
 * still cap it hard (MAX_SIGNAL_BODY_BYTES) so a runaway capture can't bloat a row.
 *
 * Saving is the same Plus/Max "file storage" feature that gates scripts; reading
 * built-ins and running locally stays free, so this table only ever holds entitled
 * users' work. A small `meta` jsonb column carries capture parameters (sample
 * rate, frequency, modulation, …) so the picker/plot can label a signal without
 * re-parsing its bytes.
 *
 * Like emwaver.scripts, the schema is owned here, so ensureSignalsSchema() is a
 * real, idempotent migrator: it CREATEs the schema + table IF NOT EXISTS and is
 * safe to call on every relevant request. We run it lazily (once per process)
 * before the first read/write so a fresh deploy self-provisions without a
 * separate migration step.
 */
import { randomUUID } from "node:crypto";
import { getPool } from "./core.ts";

/** Metadata about how a signal was captured. Free-form so the UI can evolve it
 *  without a migration; common keys: sampleRate, frequencyHz, modulation. */
export type SignalMeta = Record<string, unknown>;

/** A saved signal without its bytes — what listings return so a user's whole
 *  library never has to ship every waveform at once. */
export type SignalInfo = {
  id: string;
  name: string;
  meta: SignalMeta;
  byteLength: number;
  updatedAt: string;
};

/** A saved signal including its raw bytes. */
export type SignalRecord = SignalInfo & { body: Buffer };

/** Max stored signal body. Captures are bounded device-side; this is the ceiling
 *  so a single saved waveform can never bloat a row. */
export const MAX_SIGNAL_BODY_BYTES = 1024 * 1024;
/** Max stored signal name length. */
export const MAX_SIGNAL_NAME_LEN = 120;

let schemaReady: Promise<void> | undefined;

/**
 * Create the emwaver.signals table if it does not exist. Idempotent and cached
 * per process: the first caller runs the DDL, everyone else awaits the same
 * promise. A failed attempt is not cached, so a transient DB outage can retry.
 */
export function ensureSignalsSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      const pool = getPool();
      // owner_uid references core.users(id); ON DELETE CASCADE keeps storage
      // clean if a core user is ever removed. Names are unique per owner so the
      // picker can treat a name as a stable file handle for the same author.
      await pool.query(`
        CREATE SCHEMA IF NOT EXISTS emwaver;
        CREATE TABLE IF NOT EXISTS emwaver.signals (
          id          uuid PRIMARY KEY,
          owner_uid   uuid NOT NULL REFERENCES core.users(id) ON DELETE CASCADE,
          name        text NOT NULL,
          body        bytea NOT NULL,
          meta        jsonb NOT NULL DEFAULT '{}'::jsonb,
          updated_at  timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS signals_owner_idx ON emwaver.signals (owner_uid);
        CREATE UNIQUE INDEX IF NOT EXISTS signals_owner_name_idx
          ON emwaver.signals (owner_uid, name);
      `);
    })().catch((error) => {
      // Don't cache failures: let the next request retry the DDL.
      schemaReady = undefined;
      throw error;
    });
  }
  return schemaReady;
}

function parseMeta(value: unknown): SignalMeta {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as SignalMeta) : {};
}

function mapInfo(row: {
  id: string;
  name: string;
  meta: unknown;
  byte_length: number | string;
  updated_at: Date | string;
}): SignalInfo {
  return {
    id: row.id,
    name: row.name,
    meta: parseMeta(row.meta),
    byteLength: Number(row.byte_length),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

/** All signals owned by a user, most recently updated first. Metadata only — the
 *  bytes are fetched per-signal via getSignal so a library never ships in bulk. */
export async function listSignals(ownerUid: string): Promise<SignalInfo[]> {
  await ensureSignalsSchema();
  const pool = getPool();
  const { rows } = await pool.query(
    `SELECT id, name, meta, octet_length(body) AS byte_length, updated_at
       FROM emwaver.signals
      WHERE owner_uid = $1
      ORDER BY updated_at DESC`,
    [ownerUid],
  );
  return rows.map(mapInfo);
}

/** A single owned signal with its bytes, or null if it does not belong to the user. */
export async function getSignal(ownerUid: string, id: string): Promise<SignalRecord | null> {
  await ensureSignalsSchema();
  const pool = getPool();
  const { rows } = await pool.query(
    `SELECT id, name, body, meta, octet_length(body) AS byte_length, updated_at
       FROM emwaver.signals
      WHERE owner_uid = $1 AND id = $2`,
    [ownerUid, id],
  );
  const row = rows[0];
  if (!row) return null;
  return { ...mapInfo(row), body: row.body as Buffer };
}

/**
 * Create a new signal for an owner. Returns the stored row's metadata (not the
 * bytes — the caller already has them). Throws SignalNameConflict on a
 * unique-name conflict so the endpoint can map it to 409.
 */
export async function createSignal(
  ownerUid: string,
  name: string,
  body: Buffer,
  meta: SignalMeta = {},
): Promise<SignalInfo> {
  await ensureSignalsSchema();
  const pool = getPool();
  try {
    const { rows } = await pool.query(
      `INSERT INTO emwaver.signals (id, owner_uid, name, body, meta)
            VALUES ($1, $2, $3, $4, $5)
         RETURNING id, name, meta, octet_length(body) AS byte_length, updated_at`,
      [randomUUID(), ownerUid, name, body, JSON.stringify(meta)],
    );
    return mapInfo(rows[0]);
  } catch (error) {
    if (isUniqueViolation(error)) throw new SignalNameConflict(name);
    throw error;
  }
}

/**
 * Update an existing owned signal (name, bytes, and/or meta). Returns the updated
 * row's metadata, or null if no such signal belongs to the user. Throws
 * SignalNameConflict on a rename into a name already used by another of the
 * owner's signals.
 */
export async function updateSignal(
  ownerUid: string,
  id: string,
  patch: { name?: string; body?: Buffer; meta?: SignalMeta },
): Promise<SignalInfo | null> {
  await ensureSignalsSchema();
  const pool = getPool();
  try {
    const { rows } = await pool.query(
      `UPDATE emwaver.signals
          SET name = COALESCE($3, name),
              body = COALESCE($4, body),
              meta = COALESCE($5, meta),
              updated_at = now()
        WHERE owner_uid = $1 AND id = $2
      RETURNING id, name, meta, octet_length(body) AS byte_length, updated_at`,
      [
        ownerUid,
        id,
        patch.name ?? null,
        patch.body ?? null,
        patch.meta === undefined ? null : JSON.stringify(patch.meta),
      ],
    );
    return rows[0] ? mapInfo(rows[0]) : null;
  } catch (error) {
    if (isUniqueViolation(error)) throw new SignalNameConflict(patch.name ?? "");
    throw error;
  }
}

/** Delete an owned signal. Returns true if a row was removed. */
export async function deleteSignal(ownerUid: string, id: string): Promise<boolean> {
  await ensureSignalsSchema();
  const pool = getPool();
  const { rowCount } = await pool.query(
    `DELETE FROM emwaver.signals WHERE owner_uid = $1 AND id = $2`,
    [ownerUid, id],
  );
  return (rowCount ?? 0) > 0;
}

export class SignalNameConflict extends Error {
  constructor(name: string) {
    super(`a signal named "${name}" already exists`);
    this.name = "SignalNameConflict";
  }
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: string }).code === "23505");
}
