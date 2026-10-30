# media.emwaver.ai

Public files that need a real CDN (Range requests, `video/mp4`), served by Cloudflare from the R2 bucket
**`emwaver-public`** (account `03c3eebbe4e198a451ba0e0d1fd574e5`), custom domain `media.emwaver.ai`.
Same pattern as Monte Lua's `media.montelua.ai` (mdl `videos/trailer/publish.mjs`). The static site's own
server answers 200 with `application/octet-stream` and no Range, which browsers won't play.

Upload (Global Key from `~/.config/continualmi/cloudflare/cloudflare.env`), one new prefix per cut, never overwrite:

    curl -X PUT -H "X-Auth-Email: $CLOUDFLARE_AUTH_EMAIL" -H "X-Auth-Key: $CLOUDFLARE_GLOBAL_KEY" \
      -H "Content-Type: video/mp4" -H "Cache-Control: public, max-age=31536000, immutable" \
      --data-binary @web/public/lab/emwaver-lab.mp4 \
      https://api.cloudflare.com/client/v4/accounts/03c3eebbe4e198a451ba0e0d1fd574e5/r2/buckets/emwaver-public/objects/lab/v2/emwaver-lab.mp4

Live: `lab/v1/emwaver-lab.mp4` and `lab/v1/emwaver-lab-poster.jpg` (2026-10-13), the 35 s film behind "Watch it build"; `lab/bg3/emwaver-bg.mp4` (2026-10-13), the muted background loop behind Home, 24 s, 720p, no audio, crf 32, 2.5 MB: clip 1318 0–9.2 s (wiring, plugging in; the drop on the keyboard cut), the typed prompt (rec_a 2–9 s at 1.4×), the agent building (rec_b 3–9 s at 1.5×), clip 1319 1–9 s (flashed board reading the card), each crossfaded and the end blended into the start so it loops. bg1 and bg2 were earlier cuts (uncut; clip 1318 only). `lab/bg3p/emwaver-bg-portrait.mp4` + `-poster.jpg` (2026-10-29, Luís 27782): the same loop cut 9:16 (720x1280, 23.8 s, 2.45 MB) for phones held upright, the action kept in the top half above the controls; built by `.vidwork/bg/pt/make.sh` (not in git); the page picks it by `(orientation: portrait)`.

Since 2026-10-30 (Luís 29677) Home plays the Blender film, lab/blender1/emwaver-blender-{16x9,9x16}-web.mp4 (scripts/media/blender/). Before that (Luís 28049) Home's background was `lab/film6/emwaver-home-{16x9,9x16}.mp4` (+ `-poster.jpg`; film3 = 2026-10-29 second cut, Luís 28174/28176: bigger caption, the real RFID app page, the Arduino · ESP32 · STM32 Build → Flash → Run → Test beat; film2 = first cut with UI; film4 = home-16x9 with the caption and app frame moved inside x 180–1740, since a 16:10 screen cut the caption; film5 = plug-in shot 5.5 s → 3.4 s, Luís 29372; film6 = the clip ends and holds on the Black Pill in view at 2.5 s, Luís 29385), the rendered film WITH its UI, variants home-* in `scripts/media/film/config.json` (UI kept inside what cover-cropping screens show). film1/ holds the first films and the text-free loops.
