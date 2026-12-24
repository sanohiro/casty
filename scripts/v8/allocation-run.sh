#!/bin/bash
# Prepare the same portable inputs as evaluation-portable.sh before running.
set -eu
lab=$1
out=$2
mkdir -p "$out"
v=$(node -p 'process.versions.node.split(".")[0]')
modes=(evalDensity halfOutput poolIDAT poolSeed halfPool)
paths=(kit/base)
for mode in "${modes[@]}"; do paths+=("$lab/$mode"); done
node scripts/v8/continue-check.mjs "$lab/test" "$lab" "${modes[@]}" > "$out/check$v.jsonl"
PAIR_CPU=1 SCENES=allRows,topOnly,after9,after14,after36 node scripts/v8/front-worker.mjs "$lab/test" "${paths[@]}" > "$out/compare$v.jsonl"
for round in 1 2 3; do
  for load in idle busy; do
    for ((j=0;j<6;j++)); do
      index=$(( (2 * round - 2 + j) % 6 ))
      path=${paths[index]}
      node scripts/v8/evaluation-pressure.mjs "$lab/test" "$path" "$load" >> "$out/pressure$v-$round.jsonl"
    done
    if test "$load" = busy; then
      node scripts/v8/evaluation-pressure.mjs "$lab/test" io busy >> "$out/pressure$v-$round.jsonl"
    fi
  done
done
