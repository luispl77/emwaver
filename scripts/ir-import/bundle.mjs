#!/usr/bin/env node
/*
 * Packs out/remotes.json into the asset tree the two apps ship.
 *
 * The whole database is 36 MB as one file, which is a lot to hold in memory on a
 * phone to answer "show me Samsung". So it is split: one index carrying just
 * what search needs — brand, label, key count — and 32 shards holding the codes,
 * loaded one at a time when a remote is opened.
 *
 * Remotes are sorted by brand before sharding, so a brand's remotes land in one
 * shard or two rather than scattered across all 32.
 *
 *   <assets>/ir/index.json
 *     {"version":1,"brands":["LG","SAMSUNG",…],"names":["POWER","VOL+",…],
 *      "protocols":["NEC","SONY20",…],
 *      "remotes":[{"b":<brandIdx|-1>,"l":"label","n":<keys>,"s":<shard>,"i":<idx>}]}
 *
 *   <assets>/ir/keys-<s>.json
 *     [[[<nameIdx>,"A05FA25D",<protoIdx>], …], …]       // outer array indexed by "i"
 *
 * Button names and protocol names are interned into the index rather than
 * repeated: 358,572 codes share 56,755 distinct names and 15 protocols, and
 * spelling them out every time costs 13.7 MB against 7.2 MB for the dictionary plus
 * triples. That is per platform, and it ships in both.
 *
 * Keys whose protocol cannot be rendered are dropped here rather than shipped
 * and greyed out, and a remote left with nothing is dropped with them. The set
 * of what renders is decided by IrProtocol.java and recorded in
 * docs/ir-protocols.md — keep this list in step with the switch in that file.
 *
 * Usage: node bundle.mjs
 */

import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../..");
const SOURCE = path.join(HERE, "out", "remotes.json");

const TARGETS = [
  path.join(REPO, "android/app/src/main/assets/ir"),
  path.join(REPO, "ios/EMWaver/Resources/ir"),
];

const SHARDS = 32;

/** Mirrors the switch in IrProtocol.java. */
function renderable(key) {
  switch (key.protocol) {
    case "NEC":
    case "NEC2":
    case "NECx1":
    case "NECx2":
    case "Medion":
    case "Pioneer":
    case "JVC":
    case "SONY15":
    case "SONY20":
    case "Sharp":
    case "Denon":
    case "Proton":
    case "Samsung36":
      return true;
    case "REC80":
      // Kaseikyo is 48 bits; the 32-bit ones are truncated captures.
      return key.code.length === 12;
    case "RC6":
      return key.code.length === 4;
    default:
      // RCC2026 is unidentified, and the RC5 entries are not RC5 frames.
      return false;
  }
}

const remotes = JSON.parse(await readFile(SOURCE, "utf8"));

const dropped = { keys: 0, remotes: 0, byProtocol: new Map() };
const names = new Map();
const protocols = new Map();
const intern = (map, value) => {
  let id = map.get(value);
  if (id === undefined) {
    id = map.size;
    map.set(value, id);
  }
  return id;
};

const kept = [];
for (const remote of remotes) {
  const keys = [];
  for (const key of remote.keys) {
    if (renderable(key)) {
      keys.push([intern(names, key.name), key.code, intern(protocols, key.protocol)]);
    } else {
      dropped.keys += 1;
      dropped.byProtocol.set(key.protocol, (dropped.byProtocol.get(key.protocol) ?? 0) + 1);
    }
  }
  if (keys.length === 0) {
    dropped.remotes += 1;
    continue;
  }
  kept.push({ brand: remote.brand, label: remote.label, keys });
}

// Brand first so a brand's remotes stay together, unbranded last.
kept.sort(
  (a, b) =>
    (a.brand ?? "￿").localeCompare(b.brand ?? "￿") ||
    a.label.localeCompare(b.label),
);

const brands = [...new Set(kept.map((r) => r.brand).filter(Boolean))].sort();
const brandIndex = new Map(brands.map((b, i) => [b, i]));

const perShard = Math.ceil(kept.length / SHARDS);
const shards = Array.from({ length: SHARDS }, () => []);
const index = [];

kept.forEach((remote, n) => {
  const s = Math.min(SHARDS - 1, Math.floor(n / perShard));
  const i = shards[s].length;
  shards[s].push(remote.keys);
  index.push({
    b: remote.brand ? brandIndex.get(remote.brand) : -1,
    l: remote.label,
    n: remote.keys.length,
    s,
    i,
  });
});

for (const dir of TARGETS) {
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, "index.json"),
    JSON.stringify({
      version: 1,
      brands,
      names: [...names.keys()],
      protocols: [...protocols.keys()],
      remotes: index,
    }),
  );
  for (let s = 0; s < SHARDS; s++) {
    await writeFile(path.join(dir, `keys-${s}.json`), JSON.stringify(shards[s]));
  }
}

const codes = kept.reduce((a, r) => a + r.keys.length, 0);
const top = [...dropped.byProtocol].sort((a, b) => b[1] - a[1]);
console.log(`bundle: ${kept.length} remotes, ${codes} codes, ${brands.length} brands`);
console.log(`  unbranded: ${index.filter((r) => r.b === -1).length}`);
console.log(`  dropped ${dropped.keys} unrenderable keys (${top.map(([p, n]) => `${p} ${n}`).join(", ")})`);
console.log(`  dropped ${dropped.remotes} remotes left with no renderable key`);
for (const dir of TARGETS) {
  console.log(`  -> ${path.relative(REPO, dir)}`);
}
