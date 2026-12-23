#!/bin/bash
# Keep the two independent retention paths out of each other's measurements.
set -eu
lab=$1
v=$(node -p 'process.versions.node.split(".")[0]')
out=$lab/controls$v
mkdir -p "$out/base"
git archive b077496 lib package.json | tar -x -C "$out/base"
cp -R "$out/base" "$out/inline"
cp lib/kitty.js "$out/inline/lib/"
node scripts/v8/inline-ownership.mjs .
python3 -B scripts/v8/tty-test.py "$out/base" "$out/inline" --rounds 4 > "$out/tty.jsonl"
python3 -B scripts/v8/retention-run.py "$out" prepare
python3 -B scripts/v8/retention-run.py "$out" worker
if test "${WORKER_ONLY:-0}" = 1;then exit 0;fi
for set in "$out/frames" "$lab/corpus/normal"; do
  name=$(basename "$set")
  HZ=24 python3 -B scripts/v8/live.py "$set" 3 --replay --decode --parser --shm --eval-crops --timeline --parser-spans > "$out/$name.jsonl"
done
