# Colouring remote keys

One spec, two implementations. The Remotes screen colours a key from its name so
a 40-button remote reads at a glance instead of as a wall of identical
rectangles. Android and iOS must agree, so the table lives here rather than
twice in code.

## What this replaces

The old Buttons screen had **manual** colouring: a dialog with a red checkbox and
a green checkbox, stored per key as `Remote.Key.color`, applied by
`ButtonAdapter` (`git show cb168308^:android/app/src/main/java/com/emwaver/emwaverandroidapp/ui/buttons/ButtonAdapter.java`).
Two colours, chosen by hand, one key at a time. Automatic colouring by name is a
new thing, not a restoration — worth knowing before someone goes looking in
history for a keyword table that was never there.

**An explicit `Remote.Key.color` still wins.** If a user has coloured a key, that
is a decision and the automatic rule does not overrule it.

## Why by name

Button names repeat heavily across the database: 358,572 codes share 56,606
distinct names, and the top 200 names alone cover 58% of all codes. The groups
below account for roughly 35%, so a third of a typical remote gets meaningful
colour with no per-key work.

| group | share of all codes |
| --- | ---: |
| digits | 13.9% |
| navigation | 5.9% |
| teletext colour keys | 3.5% |
| volume | 3.2% |
| transport | 3.1% |
| power | 2.9% |
| mute | 2.0% |
| channel | 0.6% |

## The rule

Normalise the name — trim, collapse inner whitespace, uppercase — then take the
**first** matching row. Order matters: `POWER OFF` must hit power before
anything else claims `OFF`.

| token | matches (uppercased, exact unless noted) |
| --- | --- |
| `power` | `POWER`, `PWR`, `ON`, `OFF`, `ON/OFF`, `POWER ON`, `POWER OFF`, `STANDBY`, `ВКЛ`, `ВЫКЛ`, `ВКЛ ВЫКЛ` |
| `teletextRed` | `RED`, `КРАСНЫЙ` |
| `teletextGreen` | `GREEN`, `ЗЕЛЁНЫЙ`, `ЗЕЛЕНЫЙ` |
| `teletextYellow` | `YELLOW`, `ЖЁЛТЫЙ`, `ЖЕЛТЫЙ` |
| `teletextBlue` | `BLUE`, `СИНИЙ` |
| `mute` | `MUTE`, `МУТЕ`, `БЕЗ ЗВУКА` |
| `record` | `REC`, `RECORD`, `ЗАПИСЬ` |
| `volume` | prefix `VOL`, prefix `VOLUME`, prefix `ГРОМКОСТЬ` |
| `channel` | prefix `CH`, prefix `CHANNEL`, prefix `PR+`/`PR-`, prefix `КАНАЛ` |
| `confirm` | `OK`, `ENTER`, `SELECT`, `ВВОД` |
| `navigation` | `UP`, `DOWN`, `LEFT`, `RIGHT`, `ВВЕРХ`, `ВНИЗ`, `ВЛЕВО`, `ВПРАВО` |
| `transport` | `PLAY`, `PAUSE`, `STOP`, `PLAY/PAUSE`, `FF`, `REW`, `NEXT`, `PREV` |
| `digit` | a name that is entirely digits |
| `neutral` | everything else |

`CH` as a prefix would also swallow `CHAPTER`; match `CH` exactly and `CH+`,
`CH-`, `CH UP`, `CH DOWN` explicitly rather than by bare prefix.

## Colours

Tokens, not hex — each platform resolves them against its own theme so both stay
readable in dark mode.

| token | intent |
| --- | --- |
| `power` | destructive/red — the one key you do not want to hit by accident |
| `record` | destructive/red |
| `mute` | warning/amber |
| `volume` | accent |
| `channel` | accent, lighter |
| `confirm` | positive/green |
| `teletextRed`/`Green`/`Yellow`/`Blue` | literally those colours |
| `digit`, `navigation`, `transport`, `neutral` | surface, with normal label text |

The teletext keys are the one case where the colour is not a choice: a key named
`GREEN` is the green button on the physical remote, and painting it anything else
is wrong.

## Cyrillic is not optional

**7,039 of the 56,606 distinct names are Cyrillic** — this database is largely
Russian-language in origin. A table matching only English leaves a large share of
remotes entirely grey while looking finished on the ones we happen to test. The
Cyrillic entries above are the common cases, not a complete set; add to them when
a remote shows up uncoloured.

There are also 138 CJK names and a long tail of Turkish, Czech, Portuguese and
Malay. `neutral` is a perfectly good answer for those — the rule is that colour
is a bonus on top of a readable label, never a substitute for one.
