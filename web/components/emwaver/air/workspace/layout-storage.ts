import type { SerializedDockview } from "dockview";

/**
 * Per-browser persistence for the /air dockable workspace layout. Mirrors the
 * existing localStorage helpers in AirControlPanel (SSR guard + try/catch). The
 * stored blob is versioned so a layout saved against an older panel set is
 * discarded (and the default rebuilt) rather than restoring something broken.
 *
 * Account-synced layouts are a later slice; this stays browser-local for now.
 */
const STORAGE_KEY = "emwaver.air.layout";

// Bump when the panel set or default layout changes in a way that should
// invalidate previously-saved arrangements.
export const LAYOUT_VERSION = 2;

interface StoredLayout {
  version: number;
  layout: SerializedDockview;
}

export function loadLayout(): SerializedDockview | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredLayout;
    if (!parsed || parsed.version !== LAYOUT_VERSION || !parsed.layout) return null;
    return parsed.layout;
  } catch {
    return null;
  }
}

export function saveLayout(layout: SerializedDockview): void {
  if (typeof window === "undefined") return;
  try {
    const blob: StoredLayout = { version: LAYOUT_VERSION, layout };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(blob));
  } catch {
    /* ignore */
  }
}

export function clearLayout(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}
