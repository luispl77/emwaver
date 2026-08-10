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
| `pack` | normalise, drop junk, dedupe, categorise, emit the bundle |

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

## Measured on a 400-label pilot (2026-08-10)

- 635 uploads, **65% with 5+ keys** — the usable fraction is much higher than a
  brand-name search suggests. Searching "samsung" gives a median of 1 key because
  popular brand names attract one-off test uploads; an even sample across all
  labels does not look like that.
- After packing: 310 remotes, 13,484 codes, 87 duplicate uploads merged (21%),
  13 dropped as junk.
- Brand identified for **63%** of remotes from the sitemap vocabulary.
- Protocol mix: NEC 8929, NECx2 1287, REC80 849, NECx1 486, RC6 475,
  Samsung36 406, Pioneer 342, SONY15 222, NEC2 189, SONY20 164.
- Throughput ~12 req/s at the default rate.

Extrapolating to all 35,390 labels: order **27,000 remotes and ~1.2M codes**.
That is ~86 MB as pretty JSON, so the app bundle needs a packed encoding — intern
the button names (they repeat heavily), store the frame as an integer and the
protocol as an enum — which should land in single-digit megabytes.

## Known gaps

- Categorisation only covers the 63% of labels that contain a recognisable brand
  name. The rest are free text in the uploader's own language (`Obývák samsung`,
  `evdeki samsung tv`) and need either fuzzy matching or a manual pass.
- Labels are not device types. There is no TV/AC/soundbar field anywhere in this
  source; if the apps want one it has to be inferred from button names.
- Some uploads are mislabelled at source — an upload titled "samsung tv" carrying
  `20DF…` codes is an LG remote. Dedupe catches the copies, not the wrong name.
