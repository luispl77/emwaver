/*
 * IRDB access — the crowd-sourced infrared remote database (probonopd/irdb),
 * read live over the jsDelivr CDN. This is the data half of the Infrared
 * workspace: brands -> device types -> "<device>,<subdevice>.csv" code files,
 * each row a named button that maps to a protocol + device/subdevice/function
 * triple (which IrpTransmogrifier then renders into microsecond pulses).
 *
 * Two CDN surfaces are used:
 *   - the jsDelivr *metadata* API returns the whole repo tree in ONE JSON call
 *     (https://data.jsdelivr.com/v1/packages/gh/probonopd/irdb@master); we cache
 *     and index it so brand/type/file listing is served from memory.
 *   - the jsDelivr *raw* CDN serves each CSV
 *     (https://cdn.jsdelivr.net/gh/probonopd/irdb@master/codes/<Brand>/<Type>/<f>).
 *
 * Everything is cached in-process with a TTL: the tree index is large (~800 KB)
 * and rarely changes, and individual CSVs are small but re-fetched often as a
 * user browses. A single relay replica hosts this, so a plain Map cache is fine.
 * Uses the Node 22 global fetch — no dependencies.
 */

// jsDelivr pins @master; IRDB is append-mostly so a long TTL is safe.
const TREE_URL = "https://data.jsdelivr.com/v1/packages/gh/probonopd/irdb@master";
const RAW_BASE = "https://cdn.jsdelivr.net/gh/probonopd/irdb@master";

const TREE_TTL_MS = 6 * 60 * 60 * 1000; // 6 h
const CSV_TTL_MS = 6 * 60 * 60 * 1000; // 6 h
const CSV_CACHE_MAX = 500; // bound the CSV cache; evict oldest on overflow
const FETCH_TIMEOUT_MS = 15_000;

/** A single remote code file under codes/<brand>/<type>/. `file` is the raw
 *  basename (it embeds the comma), `device`/`subdevice` are parsed from it. */
export interface CodeFile {
  device: string;
  subdevice: string;
  file: string;
}

/** One parsed button row from a code CSV. */
export interface CodeRow {
  functionName: string;
  protocol: string;
  device: string;
  subdevice: string;
  function: string;
}

// brand (lowercased key) -> { name, types: type(lowercased key) -> { name, files } }
interface TypeNode {
  name: string;
  files: CodeFile[];
}
interface BrandNode {
  name: string;
  types: Map<string, TypeNode>;
}
interface TreeIndex {
  brands: string[]; // display names, sorted
  byBrand: Map<string, BrandNode>; // key: brand.toLowerCase()
}

interface JsDelivrNode {
  name: string;
  type: "directory" | "file";
  files?: JsDelivrNode[];
}

let treeCache: { at: number; index: TreeIndex } | null = null;
let treeInflight: Promise<TreeIndex> | null = null;

const csvCache = new Map<string, { at: number; rows: CodeRow[] }>();

async function fetchWithTimeout(url: string): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Parse "<device>,<subdevice>.csv" into its two numeric fields. Device is a
 *  number and never contains a comma, so split on the FIRST comma. */
function parseCodeFileName(fileName: string): CodeFile | null {
  if (!fileName.toLowerCase().endsWith(".csv")) return null;
  const base = fileName.slice(0, -".csv".length);
  const comma = base.indexOf(",");
  if (comma < 0) return null;
  return {
    device: base.slice(0, comma),
    subdevice: base.slice(comma + 1),
    file: fileName,
  };
}

/** Build the brand/type/file index from the jsDelivr tree JSON. */
function buildIndex(root: JsDelivrNode): TreeIndex {
  const codes = (root.files ?? []).find((n) => n.name === "codes" && n.type === "directory");
  const byBrand = new Map<string, BrandNode>();
  for (const brandDir of codes?.files ?? []) {
    if (brandDir.type !== "directory") continue;
    const types = new Map<string, TypeNode>();
    for (const typeDir of brandDir.files ?? []) {
      if (typeDir.type !== "directory") continue;
      const files: CodeFile[] = [];
      for (const f of typeDir.files ?? []) {
        if (f.type !== "file") continue;
        const parsed = parseCodeFileName(f.name);
        if (parsed) files.push(parsed);
      }
      if (files.length > 0) types.set(typeDir.name.toLowerCase(), { name: typeDir.name, files });
    }
    if (types.size > 0) byBrand.set(brandDir.name.toLowerCase(), { name: brandDir.name, types });
  }
  const brands = Array.from(byBrand.values())
    .map((b) => b.name)
    .sort((a, b) => a.localeCompare(b));
  return { brands, byBrand };
}

/** Fetch + cache the whole tree index. Concurrent callers share one in-flight
 *  fetch so a cold cache never triggers a stampede against the metadata API. */
async function getTree(): Promise<TreeIndex> {
  if (treeCache && Date.now() - treeCache.at < TREE_TTL_MS) return treeCache.index;
  if (treeInflight) return treeInflight;
  treeInflight = (async () => {
    try {
      const res = await fetchWithTimeout(TREE_URL);
      if (!res.ok) throw new Error(`irdb tree ${res.status}`);
      const json = (await res.json()) as JsDelivrNode;
      const index = buildIndex(json);
      treeCache = { at: Date.now(), index };
      return index;
    } finally {
      treeInflight = null;
    }
  })();
  return treeInflight;
}

export async function listBrands(): Promise<string[]> {
  return (await getTree()).brands;
}

export async function listDeviceTypes(brand: string): Promise<string[]> {
  const node = (await getTree()).byBrand.get(brand.toLowerCase());
  if (!node) return [];
  return Array.from(node.types.values())
    .map((t) => t.name)
    .sort((a, b) => a.localeCompare(b));
}

export async function listCodeFiles(brand: string, type: string): Promise<CodeFile[]> {
  const node = (await getTree()).byBrand.get(brand.toLowerCase());
  const typeNode = node?.types.get(type.toLowerCase());
  return typeNode ? typeNode.files.slice() : [];
}

/** Split one CSV line into fields, honoring double-quoted fields (a quoted
 *  field may itself contain commas; "" is an escaped quote). */
function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function parseCsv(text: string): CodeRow[] {
  const rows: CodeRow[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim()) continue;
    // Skip the header row.
    if (i === 0 && line.toLowerCase().startsWith("functionname")) continue;
    const cols = parseCsvLine(line);
    if (cols.length < 5) continue;
    rows.push({
      functionName: cols[0].trim(),
      protocol: cols[1].trim(),
      device: cols[2].trim(),
      subdevice: cols[3].trim(),
      function: cols[4].trim(),
    });
  }
  return rows;
}

/** URL-encode a repo path segment (brands/types carry spaces, e.g. "I-O Data",
 *  "Video Projector"), so the raw CDN resolves them. */
function enc(segment: string): string {
  return encodeURIComponent(segment);
}

/**
 * Fetch + parse the code CSV for one brand/type/device/subdevice. The file name
 * is resolved from the tree index (it embeds the comma), so callers pass the
 * device/subdevice pair rather than the raw file name.
 */
export async function fetchCodes(
  brand: string,
  type: string,
  device: string,
  subdevice: string,
): Promise<CodeRow[]> {
  const files = await listCodeFiles(brand, type);
  const match = files.find((f) => f.device === String(device) && f.subdevice === String(subdevice));
  if (!match) return [];

  const key = `${brand.toLowerCase()}/${type.toLowerCase()}/${match.file}`;
  const cached = csvCache.get(key);
  if (cached && Date.now() - cached.at < CSV_TTL_MS) return cached.rows;

  const node = (await getTree()).byBrand.get(brand.toLowerCase());
  const typeNode = node?.types.get(type.toLowerCase());
  const brandName = node?.name ?? brand;
  const typeName = typeNode?.name ?? type;

  const url = `${RAW_BASE}/codes/${enc(brandName)}/${enc(typeName)}/${enc(match.file)}`;
  const res = await fetchWithTimeout(url);
  if (!res.ok) throw new Error(`irdb csv ${res.status}`);
  const rows = parseCsv(await res.text());

  // Bound the cache: drop the oldest entry when full (insertion-ordered Map).
  if (csvCache.size >= CSV_CACHE_MAX) {
    const oldest = csvCache.keys().next().value;
    if (oldest !== undefined) csvCache.delete(oldest);
  }
  csvCache.set(key, { at: Date.now(), rows });
  return rows;
}
