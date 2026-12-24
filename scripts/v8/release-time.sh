#!/bin/bash
# Six permutations balance position and direction. Run sequentially.
set -eu
lab=$1
out=$2
shift 2
round=0
for order in 'base evalDensity release' 'release evalDensity base' 'evalDensity release base' \
             'base release evalDensity' 'release base evalDensity' 'evalDensity base release'; do
  round=$((round+1))
  for node in "$@"; do
    v=$("$node" -p 'process.versions.node.split(".")[0]')
    for scene in allRows after14 topOnly; do
      for load in idle busy; do
        for method in $order; do
          "$node" scripts/v8/release-run.mjs "$lab" "$method" "$scene" "$load" "$round" >> "$out/time$v.jsonl"
        done
      done
      "$node" scripts/v8/release-run.mjs "$lab" io "$scene" busy "$round" >> "$out/time$v.jsonl"
    done
  done
done
