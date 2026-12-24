#!/bin/bash
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
for mode in evalDensity rows;do
  PROFILE_BATCH=24 PROFILE_FRONT=1 SCENES=wide2,wideLight2,quarter2 PROFILE_WORKER="$lab/$mode/lib/png-patch.js" \
    node scripts/v8/profile-scenes.mjs "$lab/test" "$out/prof$v-$mode" > "$out/profile$v-$mode.jsonl"
done
PAIR_CPU=1 SCENES=wide2,wideLight2,ad2,window2,quarter2,edges2,footer2,wide0,allRows,after14,topOnly \
  node scripts/v8/front-worker.mjs "$lab/test" kit/base "$lab"/{evalDensity,columns,rows} > "$out/compare-up$v.jsonl"
FRONT_FUNCTION=upBound python3 -B scripts/v8/front-code.py "$lab" columns rows
mv "$lab/code$v-upBound" "$out/"
