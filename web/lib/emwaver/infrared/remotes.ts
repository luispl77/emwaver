"use client";

/*
 * Remotes — a "remote" is a named set of buttons persisted as JSON in the user's
 * Continual workspace under remotes/<name>.json (a sibling of the signals/ tree,
 * so the Signal Library never tries to decode a remote as a raw signal).
 *
 * A button carries EITHER an IRDB code (protocol + device/subdevice/function,
 * rendered on demand through /api/ir/render) OR a raw learned capture referenced
 * by its signals/*.raw workspace path. Shape:
 *   { name, buttons: [{ label, kind:"irdb"|"raw", protocol?, device?, subdevice?,
 *                       function?, rawFile?, frequencyHz? }] }
 */

import {
  deleteWorkspaceFile,
  fetchWorkspace,
  readWorkspaceText,
  writeWorkspaceFile,
  type SaveFileResult,
} from "@/lib/emwaver/clientFiles.ts";

export const REMOTES_DIR = "remotes";

export interface RemoteButton {
  label: string;
  kind: "irdb" | "raw";
  /** IRDB code (kind === "irdb"). */
  protocol?: string;
  device?: string;
  subdevice?: string;
  function?: string;
  /** Raw learned capture (kind === "raw"): workspace path of the .raw file. */
  rawFile?: string;
  /** Carrier to replay a raw button at (learned/decoded, defaults to 38 kHz). */
  frequencyHz?: number;
}

export interface Remote {
  name: string;
  buttons: RemoteButton[];
}

export interface RemoteRef {
  path: string;
  name: string;
}

/** Filesystem-safe stem from a display name. */
export function slugify(name: string): string {
  return (
    name
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .replace(/^_+|_+$/g, "") || "remote"
  );
}

function isButton(b: unknown): b is RemoteButton {
  return (
    !!b &&
    typeof b === "object" &&
    typeof (b as RemoteButton).label === "string" &&
    ((b as RemoteButton).kind === "irdb" || (b as RemoteButton).kind === "raw")
  );
}

/** List saved remotes, or null when the workspace is unavailable (signed out). */
export async function listRemotes(): Promise<RemoteRef[] | null> {
  const ws = await fetchWorkspace();
  if (!ws) return null;
  const prefix = `${REMOTES_DIR}/`;
  return ws.files
    .filter((f) => f.path.startsWith(prefix) && f.name.toLowerCase().endsWith(".json"))
    .map((f) => ({ path: f.path, name: f.name.replace(/\.json$/i, "") }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Read + parse one remote descriptor, or null if unreadable. */
export async function readRemote(path: string): Promise<Remote | null> {
  const text = await readWorkspaceText(path);
  if (text === null) return null;
  try {
    const obj = JSON.parse(text) as Partial<Remote>;
    const buttons = Array.isArray(obj.buttons) ? obj.buttons.filter(isButton) : [];
    const fallback = path.split("/").pop()?.replace(/\.json$/i, "") ?? "remote";
    return { name: typeof obj.name === "string" && obj.name ? obj.name : fallback, buttons };
  } catch {
    return null;
  }
}

/** Create-or-overwrite remotes/<slug>.json. Returns the saved path on success. */
export async function saveRemote(remote: Remote): Promise<{ ok: true; path: string } | { ok: false; error: string; upsell: boolean }> {
  const slug = slugify(remote.name);
  const path = `${REMOTES_DIR}/${slug}.json`;
  const payload = JSON.stringify({ name: remote.name, buttons: remote.buttons }, null, 2);
  const res: SaveFileResult = await writeWorkspaceFile(path, payload);
  if (!res.ok) return { ok: false, error: res.error, upsell: res.upsell };
  return { ok: true, path };
}

export async function removeRemote(path: string): Promise<boolean> {
  return deleteWorkspaceFile(path);
}
