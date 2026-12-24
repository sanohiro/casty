#!/bin/bash
# Repeat with a fixed header and a 25% boundary alongside two controls.
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
input=$(mktemp -d "$lab/pair.XXXXXX")
for dir in "$lab"/FADE_TEST/{fadeLimit,fadeOver,fadeHalf,fadeInset} "$lab"/corpus/normal/{film,hud};do
  ln -s "$dir" "$input/"
done
HZ=24 RESEED_TRIAL=paired python3 -B scripts/v8/live.py "$input" 4 --factor --replay --shm --parser --decode --timeline --parser-spans > "$out/paired$v.jsonl"
