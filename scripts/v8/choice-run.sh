#!/bin/bash
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
node "$lab/choice.mjs" "$lab" > "$out/choice$v.jsonl"
PAIR_CPU=1 SCENES=wide2,wideLight2,ad2,quarter2,window2,topOnly \
  node scripts/v8/front-worker.mjs "$lab/test" kit/base "$lab"/{upChannel,vote,retryColor} > "$out/compare-choice$v.jsonl"
