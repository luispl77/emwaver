#!/bin/bash
# Upload a Blender cut to media.emwaver.ai (R2 emwaver-public), one new prefix per cut, never overwrite.
#   bash scripts/media/blender/publish.sh blender1     (from the repo root; files from .vidwork/blender/)
#   bash scripts/media/blender/publish.sh blender-tesla1 emwaver-tesla .vidwork/blender-tesla/final
set -e
P=${1:?prefix, e.g. blender1}
N=${2:-emwaver-blender}
D=${3:-.vidwork/blender}
source ~/.config/continualmi/cloudflare/cloudflare.env
B=https://api.cloudflare.com/client/v4/accounts/03c3eebbe4e198a451ba0e0d1fd574e5/r2/buckets/emwaver-public/objects/lab/$P
for f in $N-16x9-web.mp4 $N-9x16-web.mp4 $N-16x9-poster.jpg $N-9x16-poster.jpg; do
  case $f in *.mp4) T=video/mp4;; *) T=image/jpeg;; esac
  curl -sf -X PUT -H "X-Auth-Email: $CLOUDFLARE_AUTH_EMAIL" -H "X-Auth-Key: $CLOUDFLARE_GLOBAL_KEY" \
    -H "Content-Type: $T" -H "Cache-Control: public, max-age=31536000, immutable" \
    --data-binary @$D/$f "$B/$f" > /dev/null && echo "https://media.emwaver.ai/lab/$P/$f"
done
