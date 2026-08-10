#!/usr/bin/env node
/*
 * IR code import — builds a local, offline remote database for the iOS and
 * Android apps out of the user-contributed remotes at ircodefinder.wasiliysoft.ru.
 *
 * Why this source: it stores codes in their *native* protocol form — a command
 * name, the raw frame as hex, and the protocol name ("kanan | 20DF609F | NEC").
 * That is the frame the firmware shifts out directly, so nothing has to be
 * reconstructed through an IRP engine the way IRDB's protocol/device/subdevice/
 * function triples do, and the code can be shown to the user exactly as stored.
 *
 * Stages, each resumable and each cached on disk so the slow network pass runs
 * once and everything downstream can be re-run for free:
 *
 *   labels   enumerate remote labels (the site has no index; search is the only
 *            way in, so we sweep single characters and union the results)
 *   brands   pull the site's own brand vocabulary from its sitemap index — 5000+
 *            names, which is what lets us categorise labels that carry no brand
 *            field of their own
 *   remotes  label -> the uploads under it, with their key counts
 *   codes    upload -> its rows, for uploads worth keeping
 *   pack     normalise, drop junk, dedupe, categorise, emit the bundle
 *
 * Usage:
 *   node scrape.mjs labels
 *   node scrape.mjs brands
 *   node scrape.mjs remotes
 *   node scrape.mjs codes --min-keys 5
 *   node scrape.mjs pack
 *   node scrape.mjs all --min-keys 5
 *
 * Flags: --min-keys N (default 5)  --concurrency N (default 3)
 *        --delay MS (default 200)  --limit N (cap items per stage, for pilots)
 *
 * On being a good citizen: this runs at a deliberately low fixed rate against a
 * small hobby site, identifies itself honestly in the User-Agent, and caches
 * everything so a re-run costs the site nothing. Note that the site's robots.txt
 * disallows /page/rcbyuser/search.php (the enumeration endpoint this stage needs)
 * and /api_v6; the decision to import anyway is Luís's, recorded here so nobody
 * has to rediscover it. The curated /catalog/ tree is *not* scrapeable at all —
 * those pages carry no codes, only model-compatibility lists.
 */

import { mkdir, readFile, writeFile, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(HERE, "data");
const CODES = path.join(DATA, "codes");
const OUT = path.join(HERE, "out");

const ORIGIN = "https://ircodefinder.wasiliysoft.ru";
const BASE = `${ORIGIN}/page/rcbyuser`;
const UA = "EMWaver-IR-Import/1.0 (+https://emwaver.ai)";

/** A single search returning near this many hits is probably truncated by a
 *  server-side LIMIT, so we subdivide it into two-character queries. Measured
 *  single-character counts run a=9965 e=9367 o=8671 i=8184 n=7435 s=5703 —
 *  spread out, so those are real counts. This sits just under a plausible
 *  LIMIT 10000, which would show up as an exactly-round result. */
const CAP_SUSPECT = 9990;

const LATIN = "abcdefghijklmnopqrstuvwxyz0123456789".split("");
const CYRILLIC = "абвгдежзийклмнопрстуфхцчшщыэюя".split("");

// ---------------------------------------------------------------- args

const argv = process.argv.slice(2);
const stage = argv[0] ?? "all";
const flag = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? fallback : Number(argv[i + 1]);
};
const MIN_KEYS = flag("min-keys", 5);
const CONCURRENCY = flag("concurrency", 3);
const DELAY_MS = flag("delay", 200);
const LIMIT = flag("limit", Infinity);
const SAMPLE = flag("sample", 0);

/** Take an even stride through a list. `--limit` slices off the front, which on
 *  a sorted list is an alphabetical sample and lies about the whole; `--sample`
 *  is what a pilot should use. */
function narrow(items) {
  if (SAMPLE > 0 && SAMPLE < items.length) {
    const step = items.length / SAMPLE;
    return Array.from({ length: SAMPLE }, (_, i) => items[Math.floor(i * step)]);
  }
  return items.slice(0, LIMIT);
}

// ---------------------------------------------------------------- fetching

let requests = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Fetch with retry/backoff. Returns null when the page is genuinely gone, so
 *  one dead remote never takes the run down with it. */
async function get(url, attempt = 0) {
  requests += 1;
  await sleep(DELAY_MS);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, "Accept-Language": "en,ru" },
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } catch (err) {
    if (attempt >= 3) {
      console.warn(`  ! giving up on ${url}: ${err.message}`);
      return null;
    }
    await sleep(1000 * 2 ** attempt);
    return get(url, attempt + 1);
  }
}

/** Run `worker` over `items` with a fixed number of runners. */
async function pool(items, worker) {
  const queue = [...items];
  const total = queue.length;
  let done = 0;
  const runners = Array.from({ length: CONCURRENCY }, async () => {
    while (queue.length) {
      const item = queue.shift();
      await worker(item);
      done += 1;
      if (done % 100 === 0 || done === total) {
        process.stdout.write(`\r  ${done}/${total} (${requests} requests)   `);
      }
    }
  });
  await Promise.all(runners);
  process.stdout.write("\n");
}

const readJson = async (file, fallback) =>
  existsSync(file) ? JSON.parse(await readFile(file, "utf8")) : fallback;
const writeJson = (file, value) =>
  writeFile(file, JSON.stringify(value, null, file.includes("/codes/") ? 0 : 2));

// ---------------------------------------------------------------- parsing

/** Entity-unescape only. Table cells are plain HTML text, and a command called
 *  "vol%" is not percent-encoding — running decodeURIComponent over it throws. */
const unescapeHtml = (s) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");

/** Labels come out of hrefs, so they *are* percent-encoded — but they are user
 *  text, and a stray "%" in one is not our problem to die over. */
const decodeLabel = (s) => {
  try {
    return unescapeHtml(decodeURIComponent(s.replace(/\+/g, " ")));
  } catch {
    return unescapeHtml(s.replace(/\+/g, " "));
  }
};

/** search.php -> the raw (still URL-encoded) label of every matching remote. */
const parseLabels = (html) =>
  [...html.matchAll(/rcList\.php\?dl=([^"]*)"/g)].map((m) => m[1]);

/** rcList.php -> one entry per upload under a label, with its key count. The
 *  detail link and the "N keys" text alternate, so they are read as a pair. */
function parseRemotes(html, label) {
  const ids = [...html.matchAll(/rcDetail\.php\?id=([0-9a-f-]{36})/g)].map((m) => m[1]);
  const keys = [...html.matchAll(/(\d+)\s*keys/g)].map((m) => Number(m[1]));
  return ids.map((id, i) => ({ id, label, keys: keys[i] ?? 0 }));
}

/** rcDetail.php -> the code rows plus the upload's own metadata. */
function parseCodes(html) {
  const body = html.slice(html.indexOf('<tbody id="irKeys">'));
  const rows = [...body.matchAll(/<tr><td>(.*?)<\/td><td>(.*?)<\/td><td>(.*?)<\/td><\/tr>/g)].map(
    (m) => ({
      name: unescapeHtml(m[1]).trim(),
      code: unescapeHtml(m[2]).trim().toUpperCase(),
      protocol: unescapeHtml(m[3]).trim(),
    }),
  );
  const timestamp = html.match(/timestamp:\s*([\d-]+ [\d:]+)/)?.[1] ?? null;
  return { timestamp, rows };
}

// ---------------------------------------------------------------- stages

async function stageLabels() {
  console.log("labels: sweeping the search index");
  const found = new Set();
  const queries = [...LATIN, ...CYRILLIC];
  const oversized = [];

  await pool(queries, async (q) => {
    const html = await get(`${BASE}/search.php?q=${encodeURIComponent(q)}`);
    if (!html) return;
    const labels = parseLabels(html);
    if (labels.length >= CAP_SUSPECT) oversized.push(q);
    for (const l of labels) found.add(l);
  });

  // A truncated query hides everything past the server's limit, so split it.
  if (oversized.length) {
    console.log(`  ${oversized.length} queries looked truncated; subdividing`);
    const pairs = oversized.flatMap((q) => [...LATIN, ...CYRILLIC].map((c) => q + c));
    await pool(pairs, async (q) => {
      const html = await get(`${BASE}/search.php?q=${encodeURIComponent(q)}`);
      if (html) for (const l of parseLabels(html)) found.add(l);
    });
  }

  const labels = [...found].sort();
  await writeJson(path.join(DATA, "labels.json"), labels);
  console.log(`labels: ${labels.length} unique`);
}

async function stageBrands() {
  console.log("brands: reading the site's sitemap index");
  const xml = await get(`${ORIGIN}/sitemap.xml`);
  if (!xml) throw new Error("could not read sitemap.xml");
  const brands = [...xml.matchAll(/<loc>[^<]*\/sitemap\/([^<]+)<\/loc>/g)]
    .map((m) => decodeURIComponent(m[1].replace(/\+/g, " ")).trim())
    .filter(Boolean)
    .sort();
  await writeJson(path.join(DATA, "brands.json"), brands);
  console.log(`brands: ${brands.length}`);
}

async function stageRemotes() {
  const labels = await readJson(path.join(DATA, "labels.json"), null);
  if (!labels) throw new Error("run `labels` first");
  const known = await readJson(path.join(DATA, "remotes.json"), []);
  const seenLabels = new Set(known.map((r) => r.label));
  const todo = narrow(labels.filter((l) => !seenLabels.has(l)));
  console.log(`remotes: ${todo.length} labels to fetch (${known.length} uploads known)`);

  const found = [...known];
  await pool(todo, async (label) => {
    const html = await get(`${BASE}/rcList.php?dl=${label}`);
    if (html) found.push(...parseRemotes(html, label));
  });

  await writeJson(path.join(DATA, "remotes.json"), found);
  const usable = found.filter((r) => r.keys >= MIN_KEYS).length;
  console.log(`remotes: ${found.length} uploads, ${usable} with >=${MIN_KEYS} keys`);
}

async function stageCodes() {
  const remotes = await readJson(path.join(DATA, "remotes.json"), null);
  if (!remotes) throw new Error("run `remotes` first");
  await mkdir(CODES, { recursive: true });
  const cached = new Set((await readdir(CODES)).map((f) => f.replace(/\.json$/, "")));
  // The same upload is listed under several labels — 38k eligible rows are only
  // 26k distinct uploads — so this must dedupe by id. Two workers handed the
  // same id write the same cache file at once and truncate each other.
  const unique = new Map();
  for (const r of remotes) {
    if (r.keys >= MIN_KEYS && !cached.has(r.id) && !unique.has(r.id)) unique.set(r.id, r);
  }
  const todo = narrow([...unique.values()]);
  console.log(`codes: ${todo.length} uploads to fetch (${cached.size} cached)`);

  await pool(todo, async (r) => {
    const html = await get(`${BASE}/rcDetail.php?id=${r.id}&label=${r.label}`);
    if (!html) return;
    const { timestamp, rows } = parseCodes(html);
    await writeJson(path.join(CODES, `${r.id}.json`), {
      id: r.id,
      label: decodeLabel(r.label),
      timestamp,
      rows,
    });
  });
}

// ---------------------------------------------------------------- packing

/** A frame we can actually transmit: 4-16 hex digits, and a protocol name. */
const isUsableCode = (code) => /^[0-9A-F]{4,16}$/.test(code);

/** Junk labels people type while testing. */
const JUNK_LABEL = /^(test|тест|asd+|qwe+|123+|aaa+|new remote|untitled|\d+)$/i;

/** Match a free-text label against the site's own brand vocabulary. Longest
 *  match wins so "SAMSUNG" beats "SAM" on "samsung tv". */
function categorise(label, brandsByLength) {
  const haystack = ` ${label.toUpperCase().replace(/[^A-Z0-9А-Я]+/g, " ")} `;
  for (const brand of brandsByLength) {
    if (haystack.includes(` ${brand} `)) return brand;
  }
  return null;
}

async function stagePack() {
  const brands = await readJson(path.join(DATA, "brands.json"), []);
  // Two characters is noise ("ZX", "AB" match half the labels by accident).
  const brandsByLength = brands
    .filter((b) => b.length >= 3)
    .sort((a, b) => b.length - a.length);

  const files = existsSync(CODES) ? await readdir(CODES) : [];
  const seen = new Map(); // fingerprint -> packed remote
  const stats = {
    files: files.length,
    dropped: 0,
    merged: 0,
    rows: 0,
    unreadable: 0,
    protocols: new Map(),
  };

  for (const file of files) {
    let raw;
    try {
      raw = JSON.parse(await readFile(path.join(CODES, file), "utf8"));
    } catch {
      // One damaged cache file must not throw away an hour of fetching. Delete
      // it and it comes back on the next `codes` run.
      stats.unreadable += 1;
      continue;
    }
    const rows = raw.rows.filter((r) => isUsableCode(r.code) && r.name && r.protocol);
    if (rows.length < MIN_KEYS || JUNK_LABEL.test(raw.label.trim())) {
      stats.dropped += 1;
      continue;
    }
    stats.rows += rows.length;

    // Two uploads of the same physical remote have the same code set; keep the
    // one with more buttons rather than shipping both.
    const fingerprint = rows
      .map((r) => `${r.protocol}:${r.code}`)
      .sort()
      .join(",");
    const existing = seen.get(fingerprint);
    if (existing) {
      stats.merged += 1;
      if (rows.length <= existing.keys.length) continue;
    }
    seen.set(fingerprint, {
      id: raw.id,
      label: raw.label.trim(),
      brand: categorise(raw.label, brandsByLength),
      keys: rows,
    });
  }

  const remotes = [...seen.values()].sort((a, b) =>
    (a.brand ?? "￿").localeCompare(b.brand ?? "￿") || a.label.localeCompare(b.label),
  );
  await mkdir(OUT, { recursive: true });
  await writeJson(path.join(OUT, "remotes.json"), remotes);

  // Count what actually ships, not what was read — `stats.rows` includes the
  // duplicate uploads that get merged away, and reporting it overstates by ~2x.
  let shipped = 0;
  for (const r of remotes) {
    shipped += r.keys.length;
    for (const k of r.keys) {
      stats.protocols.set(k.protocol, (stats.protocols.get(k.protocol) ?? 0) + 1);
    }
  }

  const named = remotes.filter((r) => r.brand).length;
  const top = [...stats.protocols].sort((a, b) => b[1] - a[1]).slice(0, 10);
  console.log(`pack: ${remotes.length} remotes, ${shipped} codes (${stats.rows} read before dedupe)`);
  console.log(`  dropped ${stats.dropped} (junk/too small), merged ${stats.merged} duplicates`);
  if (stats.unreadable) {
    console.log(`  ${stats.unreadable} unreadable cache files skipped — delete them and re-run \`codes\``);
  }
  console.log(`  brand identified: ${named}/${remotes.length}`);
  console.log(`  protocols: ${top.map(([p, n]) => `${p}(${n})`).join(" ")}`);
  console.log(`  -> ${path.join(OUT, "remotes.json")}`);
}

// ---------------------------------------------------------------- main

await mkdir(DATA, { recursive: true });
const stages = {
  labels: stageLabels,
  brands: stageBrands,
  remotes: stageRemotes,
  codes: stageCodes,
  pack: stagePack,
};

if (stage === "all") {
  for (const fn of [stageBrands, stageLabels, stageRemotes, stageCodes, stagePack]) await fn();
} else if (stages[stage]) {
  await stages[stage]();
} else {
  console.error(`unknown stage "${stage}" — expected one of: ${Object.keys(stages).join(", ")}, all`);
  process.exit(1);
}
console.log(`done (${requests} requests)`);
