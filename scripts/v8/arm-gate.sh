#!/usr/bin/env bash
set -euo pipefail
d=$(cd "$1" && pwd)
r="$d/arm-block"
v=$(node -p 'process.versions.node.split(".")[0]')
args=("$r"/{scalar,double,sixteenInt,wholeBlock,afterEight,afterBytes,rowFirst})
node scripts/v8/arm-paths.mjs "$d/frames" "$r/scalar" > "$d/arm-paths.jsonl"
for i in 1 2 3; do
  node scripts/v8/compare-loop.mjs "$d/frames" "${args[@]}" > "$d/gate-loop$v-$i.jsonl"
done
SCENES=feed,embedded,sprite,ad,hud node scripts/v8/roundtrip.mjs "$d/frames" "${args[@]}" > "$d/gate-worker$v.jsonl"
