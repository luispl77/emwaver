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

Live: `lab/v1/emwaver-lab.mp4` and `lab/v1/emwaver-lab-poster.jpg` (2026-10-13), the 35 s film behind "Watch it build"; `lab/bg2/emwaver-bg.mp4` (2026-10-13), the muted background loop behind Home: Luís's clip 1318 with 9.2–11.0 s (the drop on the keyboard) cut out and the end crossfaded into the start so it loops seamlessly, 14.6 s, 720p, no audio, crf 32, 1.7 MB (bg1 was the first, uncut), poster `lab/ui/bg-poster.jpg`.
