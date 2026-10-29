#!/bin/bash
# Runs on the render box after Blender: PNG frames -> mp4s, with the fades from config.json (in 0.4 s, out from 23.4 s).
#   bash encode.sh 16x9     -> out/emwaver-blender-16x9.mp4 (master, 1080p crf 16) + -web.mp4 (2/3 size, crf 26, Home)
set -e
A=$1
cd /opt/work/out
F="fade=t=in:st=0:d=0.4,fade=t=out:st=23.4:d=0.6"
ffmpeg -hide_banner -loglevel error -y -framerate 30 -i $A/%05d.png -vf "$F,format=yuv420p" \
  -c:v libx264 -preset slow -crf 16 -colorspace bt709 -color_primaries bt709 -color_trc bt709 -movflags +faststart emwaver-blender-$A.mp4
if [ "$A" = "16x9" ]; then S=1280:720; else S=720:1280; fi
ffmpeg -hide_banner -loglevel error -y -i emwaver-blender-$A.mp4 -vf "scale=$S:flags=lanczos,format=yuv420p" \
  -c:v libx264 -preset slow -crf 26 -colorspace bt709 -color_primaries bt709 -color_trc bt709 -an -movflags +faststart emwaver-blender-$A-web.mp4
ffmpeg -hide_banner -loglevel error -y -ss 20 -i emwaver-blender-$A.mp4 -frames:v 1 -q:v 3 emwaver-blender-$A-poster.jpg
ls -la emwaver-blender-$A*
