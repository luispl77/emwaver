#!/bin/bash
# Runs on the render box after Blender: PNG frames -> mp4s with a fade in (0.4 s) and out (0.6 s from FADEOUT).
#   bash encode.sh 16x9                         -> Blink: out/emwaver-blender-16x9.mp4 (master crf 16) + -web.mp4 + -poster.jpg
#   bash encode.sh 16x9 33.4 emwaver-rfid 31    -> RFID: out/emwaver-rfid-16x9*.mp4, poster at 31 s
set -e
A=$1; FO=${2:-23.4}; N=${3:-emwaver-blender}; PS=${4:-20}
cd /opt/work/out
F="fade=t=in:st=0:d=0.4,fade=t=out:st=$FO:d=0.6"
ffmpeg -hide_banner -loglevel error -y -framerate 30 -i $A/%05d.png -vf "$F,format=yuv420p" \
  -c:v libx264 -preset slow -crf 16 -colorspace bt709 -color_primaries bt709 -color_trc bt709 -movflags +faststart $N-$A.mp4
if [ "$A" = "16x9" ]; then S=1280:720; else S=720:1280; fi
ffmpeg -hide_banner -loglevel error -y -i $N-$A.mp4 -vf "scale=$S:flags=lanczos,format=yuv420p" \
  -c:v libx264 -preset slow -crf 26 -colorspace bt709 -color_primaries bt709 -color_trc bt709 -an -movflags +faststart $N-$A-web.mp4
ffmpeg -hide_banner -loglevel error -y -ss $PS -i $N-$A.mp4 -frames:v 1 -q:v 3 $N-$A-poster.jpg
ls -la $N-$A*
