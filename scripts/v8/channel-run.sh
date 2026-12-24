#!/bin/bash
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
node "$lab/channel-review.mjs" "$lab" > "$out/review$v.jsonl"
PAIR_CPU=1 SCENES=wide2,wideLight2,ad2,window2,quarter2,edges2,footer2,allRows,topOnly \
  node scripts/v8/front-worker.mjs "$lab/test" kit/base "$lab"/{evalDensity,upHint,upChannel} > "$out/compare-channel$v.jsonl"
FRONT_FUNCTION=upBound python3 -B scripts/v8/front-code.py "$lab" upChannel
mv "$lab/code$v-upBound" "$out/channel$v"
