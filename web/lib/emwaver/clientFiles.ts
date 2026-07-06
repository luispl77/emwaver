"use client";

/*
 * Client for the per-user workspace file API (/api/files on the relay origin) —
 * the successor to the script/signal helpers in clientAuth.ts. One directory
 * tree per user holds every file type: scripts/*.emw, signals/*.raw|.txt, and
 * anything else. Listing returns metadata only; bodies are fetched per file and
 * cross the wire as base64 (the endpoints speak JSON).
 *
 * Every helper returns null / ok:false rather than throwing so the UI can treat
 * "signed out", "no relay", and "storage down" uniformly. A 402 means the free
 * quota is full — the caller renders an upsell, not an error.
 */

export type WorkspaceFile = {
  /** Workspace-relative POSIX path, e.g. "scripts/blink.emw". */
  path: string;
  /** Final path segment. */
  name: string;
  size: number;
  mtime: string;
};

export type WorkspaceQuota = {
  usedBytes: number;
  maxBytes: number;
  fileCount: number;
  maxFiles: number;
};

export type Workspace = { files: WorkspaceFile[]; quota: WorkspaceQuota };

/** Distinguishes a quota refusal (402) from any other save failure. */
export type SaveFileResult =
  | { ok: true; file: WorkspaceFile }
  | { ok: false; upsell: boolean; error: string };

function parseFile(raw: unknown): WorkspaceFile | null {
  if (!raw || typeof raw !== "object") return null;
  const f = raw as Partial<WorkspaceFile>;
  if (typeof f.path !== "string" || !f.path) return null;
  return {
    path: f.path,
    name: typeof f.name === "string" && f.name ? f.name : f.path.split("/").pop() ?? f.path,
    size: typeof f.size === "number" ? f.size : 0,
    mtime: typeof f.mtime === "string" ? f.mtime : "",
  };
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function fileUrl(path: string): string {
  return "/api/files/" + path.split("/").map(encodeURIComponent).join("/");
}

/**
 * The signed-in user's workspace listing + quota. Returns null when storage is
 * unavailable (signed out, no relay, or auth disabled) so the UI can show only
 * the built-ins. An empty files array means "signed in, empty workspace".
 */
export async function fetchWorkspace(): Promise<Workspace | null> {
  try {
    const response = await fetch("/api/files", { cache: "no-store" });
    if (!response.ok) return null;
    const json = (await response.json()) as { files?: unknown; quota?: Partial<WorkspaceQuota> };
    if (!Array.isArray(json.files)) return null;
    return {
      files: json.files.map(parseFile).filter((f): f is WorkspaceFile => f !== null),
      quota: {
        usedBytes: json.quota?.usedBytes ?? 0,
        maxBytes: json.quota?.maxBytes ?? 0,
        fileCount: json.quota?.fileCount ?? 0,
        maxFiles: json.quota?.maxFiles ?? 0,
      },
    };
  } catch {
    return null;
  }
}

/** One file's raw bytes, or null if unavailable / not found. */
export async function readWorkspaceBytes(path: string): Promise<Uint8Array | null> {
  try {
    const response = await fetch(fileUrl(path), { cache: "no-store" });
    if (!response.ok) return null;
    const json = (await response.json()) as { file?: { body?: unknown } };
    const body = json.file?.body;
    return typeof body === "string" ? fromBase64(body) : null;
  } catch {
    return null;
  }
}

/** One file decoded as UTF-8 text, or null if unavailable / not found. */
export async function readWorkspaceText(path: string): Promise<string | null> {
  const bytes = await readWorkspaceBytes(path);
  return bytes === null ? null : new TextDecoder().decode(bytes);
}

/** Create-or-overwrite a workspace file. A 402 (free quota full) comes back as
 *  { ok:false, upsell:true } so the caller renders an upsell, not an error. */
export async function writeWorkspaceFile(path: string, body: Uint8Array | string): Promise<SaveFileResult> {
  const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
  try {
    const response = await fetch(fileUrl(path), {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body: toBase64(bytes) }),
    });
    const json = (await response.json().catch(() => null)) as
      | { file?: unknown; error?: string; upsell?: boolean }
      | null;
    if (response.status === 402) {
      return { ok: false, upsell: true, error: json?.error || "Your workspace is full — upgrade for more space." };
    }
    if (response.status === 401) {
      return { ok: false, upsell: false, error: "Sign in to save files to your workspace." };
    }
    if (!response.ok) {
      return { ok: false, upsell: false, error: json?.error || "Could not save the file." };
    }
    const file = parseFile(json?.file);
    if (!file) return { ok: false, upsell: false, error: "Save response was missing the file." };
    return { ok: true, file };
  } catch {
    return { ok: false, upsell: false, error: "Could not reach file storage." };
  }
}

/** Delete a workspace file. Returns true on success. */
export async function deleteWorkspaceFile(path: string): Promise<boolean> {
  try {
    const response = await fetch(fileUrl(path), { method: "DELETE" });
    return response.ok;
  } catch {
    return false;
  }
}

/** Rename/move a workspace file. Same result shape as writes (409 = name taken). */
export async function renameWorkspaceFile(from: string, to: string): Promise<SaveFileResult> {
  try {
    const response = await fetch("/api/files/rename", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ from, to }),
    });
    const json = (await response.json().catch(() => null)) as
      | { file?: unknown; error?: string; upsell?: boolean }
      | null;
    if (!response.ok) {
      return { ok: false, upsell: response.status === 402, error: json?.error || "Could not rename the file." };
    }
    const file = parseFile(json?.file);
    if (!file) return { ok: false, upsell: false, error: "Rename response was missing the file." };
    return { ok: true, file };
  } catch {
    return { ok: false, upsell: false, error: "Could not reach file storage." };
  }
}
