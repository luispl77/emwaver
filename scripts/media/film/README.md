# EMWaver film: rendered, not screen-captured

A short film built from two real camera clips and the real chat of the Black Pill RFID session.
It is cut the way Monte Lua's trailer is cut (mdl `videos/trailer/`). `scene.html` exposes
`seek(t)`, and everything visible is a pure function of `t`, with no CSS transitions or
animations. `render.mjs` sets the clock to frame n/30, screenshots it as JPEG q100, and pipes
the frames to ffmpeg. The camera footage reaches the page as pre-extracted JPEG frames swapped
into `<img>`s and decoded before each screenshot, so headless Chromium never seeks a `<video>`.

Luís asked for it on 2026-10-29: show only plugging the board in. Hold on that frame and tell
the rest with graphics, then show the board with the card reader.

## The cut

| beat | film | bg loop |
| --- | --- | --- |
| plug-in clip | 1318, `plug.in`..`plug.out` at `plug.speed`×, caption "Plug in your board." | same, no caption |
| hold | still at `plug.holdAt`, slow push (`film.holdPush`) toward `plug.holdFocus`, darkened. Over it: the home composer types the prompt, the board chip appears, Build is pressed, then the EMWaver SI column shows the wiring table, "done, wired", firmware, flash progress, ready line, scan, and the magic-card write | `bg.hold` s with the push, no UI |
| card clip | 1319, `card.in`..`card.out`. 16:9 is pillarboxed over a blurred fill of itself, with the result line beside it. 9:16 is native | 16:9 is cropped to a band (`card.bandFocus`), 9:16 is native |
| end card | logo, "What do you want to build?", emwaver.ai | none: the last `bg.loopBlend` s crossfade into the start, so it loops |

All of the text is in `config.json` → `story` and comes from `.vidwork/film/rfid-history.json`
(the agent's real history). Edit the copy there and nowhere else.

## Run it (from the repo root)

    node scripts/media/film/render.mjs prep                         # clips -> .vidwork/film/frames/ (seconds)
    node scripts/media/film/render.mjs stills film-16x9 3 8 14 20   # look before rendering
    node scripts/media/film/render.mjs render film-16x9             # 150-frame chunks, stops at --budget 100 s, re-run resumes
    node scripts/media/film/render.mjs final film-16x9              # concat -> .vidwork/film/emwaver-film-16x9.mp4 + -sheet.jpg
    node scripts/media/film/render.mjs clean film-16x9              # drop old chunks after any scene/config edit

The variants are `film-16x9`, `film-9x16`, `bg-16x9` and `bg-9x16`. All of them unattended (about 8 min, detached):

    for v in film-16x9 film-9x16 bg-16x9 bg-9x16; do node scripts/media/film/render.mjs clean $v; done
    nohup ../infra/watch/heavy.sh node scripts/media/film/render.mjs all > .vidwork/film/render.log 2>&1 &

The film renders at about 10 fps on this box, so about 1050 frames take about 2 minutes, plus 15 s for the final encode.

## A new plug-in clip

1. In `config.json` → `plug`, set:
   - `src`: the path to the clip.
   - `in` and `out`: the seconds of the clip to use.
   - `speed`: the clip is sped up by this much (currently 1.45×, so 7.9 s of camera time becomes 5.5 s).
   - `holdAt`: the source second of the frozen frame. Pick a sharp one. `.vidwork/film/probe/sharp2.py` ranks the frames of a folder by the Laplacian variance of a region.
   - `holdFocus`: the [x, y] point of the frame, as fractions, that the push moves toward.
   - `portraitTrack`: [source second, x fraction] keys. These pan the 9:16 crop to follow the action.
2. Run `prep`, then `stills` at a few times, then `clean` and render each variant.
   The timeline follows the clip lengths by itself. The hold and the chat are timed from the
   hold's start (`story.composer` and `story.chat[].at` are seconds into the hold).

A new card clip works the same way through `card.*`. `card.focus` is the point the 9:16 / pillarbox
frames, and `card.bandFocus` is the band the landscape loop crops.

## Files

- `config.json`: sources, in/out points, timings, all the copy, and the output variants.
- `scene.html`: the render surface. It uses the Lab's own tokens, fonts and logo
  (`lab/ui/fonts`, `lab/ui/logo.png`) and copies the `.panel`, `.bchip`, `.btn.primary` and
  flat-chat CSS from `lab/ui/index.html`, so it looks like the page. It stays flat: agent text
  sits on the glass as plain text.
- `render.mjs`: prep, stills, chunked render, final encode, and contact sheet. It serves only
  this folder, `lab/ui/` and the work folder.

Outputs and scratch files go in `.vidwork/film/` (not in git): `frames/`, `seg/`, `stills/`, and the mp4s with their `-sheet.jpg`.
