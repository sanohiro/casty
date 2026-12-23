#!/bin/bash
# Generate a fixed local corpus once. Every variant must replay the same bytes.
set -eu
lab=$1
mkdir -p "$lab"
ffmpeg -loglevel error -f lavfi -i 'testsrc2=size=960x540:rate=24,noise=alls=22:allf=t+u:all_seed=881' -t 5 -pix_fmt yuv420p -c:v libvpx -deadline realtime -cpu-used 6 -b:v 9M "$lab/new.webm"
for scale in normal FHD RETINA LONG_MOTION; do
  env "$scale=1" node scripts/v8/scenes.mjs "$lab/$scale" "$lab/new.webm"
done
(cd "$lab"; shasum -a 256 */*/*.png > inputs.sha256)
