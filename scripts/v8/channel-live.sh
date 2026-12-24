#!/bin/bash
# Include a local control and an unrelated textured scene in each rotation.
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
input=$(mktemp -d "$lab/colors.XXXXXX")
for dir in "$lab"/CHANNEL_TEST/{fadeGreen,fadeBlue} "$lab"/FADE_TEST/fadeLimit "$lab"/corpus/normal/hud;do
  ln -s "$dir" "$input/"
done
run() {
  RESEED_TRIAL=channels python3 -B scripts/v8/live.py "$input" "$@" \
    --factor --replay --shm --parser --decode --timeline --parser-spans
}
HZ=60 run 1 --lockstep --pixels > "$out/check-colors$v.jsonl"
HZ=24 run 4 > "$out/colors$v.jsonl"
