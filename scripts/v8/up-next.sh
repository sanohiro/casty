#!/bin/bash
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
PAIR_CPU=1 SCENES=wide2,wideLight2,quarter2,window2 \
  node scripts/v8/front-worker.mjs "$lab/test" kit/base "$lab"/{columns,nextColumn,rows} > "$out/compare-next$v.jsonl"
FRONT_FUNCTION=upBound python3 -B scripts/v8/front-code.py "$lab" nextColumn
mv "$lab/code$v-upBound" "$out/next$v"
