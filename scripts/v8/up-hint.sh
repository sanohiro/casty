#!/bin/bash
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
node scripts/v8/up-check.mjs "$lab" > "$out/check$v.jsonl"
PAIR_CPU=1 SCENES=wide2,wideLight2,ad2,window2,quarter2,edges2,footer2,wide0,allRows,after14,topOnly \
  node scripts/v8/front-worker.mjs "$lab/test" kit/base "$lab"/{evalDensity,rows,upHint} > "$out/compare-hint$v.jsonl"
