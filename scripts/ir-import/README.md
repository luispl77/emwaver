# IR code import

Builds the offline remote database that the iOS and Android apps ship with, out
of the user-contributed remotes at `ircodefinder.wasiliysoft.ru`.

## Why this source

It stores codes in their **native protocol form** — command name, the raw frame
as hex, and the protocol name:

```
VOL+   A05FA25D   NEC
```

That is the frame the firmware shifts out directly. Nothing has to be
reconstructed through an IRP engine the way IRDB's protocol/device/subdevice/
function triples do, and the code can be shown to the user exactly as stored.

It is also far larger than IRDB: **35,390 remote labels** against IRDB's 3,242
files, and the site's own brand vocabulary runs to **5,012 brands** against
IRDB's 647.

## What is and is not reachable

The site has two halves, and only one of them is public:

- `/page/rcbyuser/` — user uploads. **The codes are in the HTML.** This is what
  this tool reads.
- `/catalog/<BRAND>/<id>` — the curated, brand-and-model-organised catalogue.
  **Carries no codes at all** — the pages list compatible models and then say the
  codes are viewable in the IrCode Finder app. Those come from `/api_v6`, which
  `robots.txt` disallows. The catalogue is not importable from the web.

The brand-indexed sitemap is still useful even though the catalogue is not: it
gives a 5,012-name brand vocabulary, which is what the `pack` stage matches the
free-text upload labels against to categorise them.

`robots.txt` also disallows `/page/rcbyuser/search.php`, the enumeration endpoint
the `labels` stage needs. Importing anyway was Luís's call (2026-08-10); it is
recorded here so nobody has to rediscover the question. The tool runs at a low
fixed rate, identifies itself in the `User-Agent`, and caches everything so a
re-run costs the site nothing.

## Stages

Each stage is resumable and cached on disk, so the slow network pass runs once
and everything downstream re-runs for free.

| stage | what it does |
| --- | --- |
| `labels` | enumerate remote labels — the site has no index, so this sweeps single characters (Latin and Cyrillic) and unions the results |
| `brands` | pull the brand vocabulary out of the site's sitemap index |
| `remotes` | label → the uploads under it, with key counts |
| `codes` | upload → its rows, for uploads worth keeping |
| `pack` | normalise, drop junk, dedupe, categorise, emit `out/remotes.json` |

`bundle.mjs` is the last step and runs separately, turning `out/remotes.json`
into the asset tree the two apps ship — see **The app bundle** below.

```bash
node scrape.mjs all --min-keys 5      # everything, in order
node scrape.mjs remotes               # or one stage at a time
node scrape.mjs remotes --sample 400  # representative pilot
node scrape.mjs pack                  # free to re-run; no network
```

Flags: `--min-keys N` (default 5), `--concurrency N` (default 3), `--delay MS`
(default 200), `--sample N` (even stride through the list — use this for pilots),
`--limit N` (slice off the front; on a sorted list that is an alphabetical
sample, so prefer `--sample`).

## Output

`out/remotes.json` — one entry per de-duplicated remote:

```json
{
  "id": "…", "label": "4IFE SV-401", "brand": "4IFE",
  "keys": [{ "name": "VOL+", "code": "A05FA25D", "protocol": "NEC" }]
}
```

`data/` and `out/` are gitignored. The scrape is reproducible; the multi-megabyte
result is not something to keep in git history.

## Full run, 2026-08-10

| | |
| --- | --- |
| labels swept | 35,390 (66 requests) |
| uploads found | 59,301, of which 38,382 have 5+ keys |
| distinct uploads fetched | 26,176 — the same upload is listed under many labels |
| **packed** to `out/remotes.json` | **14,922 remotes, 362,546 codes** |
| merged as duplicate code sets | 9,823 (38% of uploads) |
| dropped as junk or too small | 1,431 |
| brand identified | 6,876 / 14,922 (46%) |
| **distinct protocols** | **17** |
| keys per remote | median 15, mean 24, max 594; 5,900 remotes have 20+ |
| size | 36 MB as JSON, **3.0 MB gzipped** |

This is the scrape's output, not what ships. `bundle.mjs` drops the keys no
encoder handles and the remotes left empty, so the apps carry **14,847 remotes
and 358,572 codes** — see below. Quoting the larger pair as the shipped figure
is the easy mistake here, and it was in this table until 2026-08-10.

Protocol mix: NEC 289,705, REC80 16,224, NECx2 15,164, NEC2 6,659, NECx1 5,704,
RC6 5,073, SONY20 4,900, SONY15 4,499, Pioneer 3,891, JVC 2,639.

**17 protocols is the number that matters.** IRDB spreads the same job over 72
protocol names and needs 33 of them for 95% coverage; here NEC alone is 80% of
all codes and the whole vocabulary is 17. That is a renderer we can finish.

3 MB gzipped is already bundle-sized. A packed encoding — intern the 56,755
distinct button names, frame as a uint32, protocol as an enum — takes it well
below that, but it is not the blocker it looked like before the run.

Two things the run taught the tool, both fixed here: the `codes` stage must
dedupe by upload id (38k eligible rows are 26k distinct uploads, and two workers
handed the same id truncate each other's cache file — it corrupted 42), and
`pack` must skip an unreadable cache file rather than throw away an hour of
fetching.

## The app bundle

```bash
node bundle.mjs
```

Writes `android/app/src/main/assets/ir/` and `ios/EMWaver/Resources/ir/`. Those
are generated but **committed**, because `out/remotes.json` is not and a clean
clone has to build without a two-hour scrape of somebody else's site.

```
index.json     {"version":1,
                "brands":[…], "names":[…], "protocols":[…],
                "remotes":[{"b":<brandIdx|-1>,"l":"label","n":<keys>,"s":<shard>,"i":<idx>}]}
keys-<s>.json  [[[<nameIdx>,"A05FA25D",<protoIdx>], …], …]
```

Three decisions worth keeping:

- **Sharded, not one file.** 36 MB in memory to answer "show me Samsung" is not
  a phone-shaped design. The index is what search runs on; a shard is read only
  when a remote is opened. Remotes are sorted by brand before sharding so a
  brand lands in one shard rather than scattered across all 32.
- **Names and protocols are interned.** 358,572 codes share 56,755 distinct
  button names and 15 protocols; spelling them out costs 13.7 MB against 8.1 MB.
  Per platform, and it ships in both.
- **Unrenderable keys are dropped here, not greyed out in the app.** 3,974 keys
  and the 75 remotes left with nothing. `renderable()` mirrors the switch in
  `IrProtocol.java` — change them together, or the bundle ships codes that
  throw.

Output: **14,847 remotes, 358,572 codes, 1,228 brands**, 8,041 unbranded.

## Known gaps

- Categorisation only reaches **46%** of remotes — the ones whose label contains
  a name from the site's brand vocabulary. The other 8,041 are free text in the
  uploader's own language (`Obývák samsung`, `evdeki samsung tv`) and need fuzzy
  matching or a manual pass. (A 400-label pilot suggested 63%; the pilot happened
  to oversample labels carrying brand names, which is worth remembering before
  trusting the next pilot.)
- Labels are not device types. There is no TV/AC/soundbar field anywhere in this
  source; if the apps want one it has to be inferred from button names.
- Some uploads are mislabelled at source — an upload titled "samsung tv" carrying
  `20DF…` codes is an LG remote. Dedupe catches the copies, not the wrong name.
