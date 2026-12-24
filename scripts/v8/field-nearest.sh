#!/bin/bash
# Compare the last row with a search across the existing cache. Pair both with a fresh reference.
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
for name in bands11 bands5 bands1 run2;do
  input=$lab/$name
  if ! test -d "$input"; then continue; fi
  mkdir -p "$out/$name"
  for m in base combo nearest;do
    node scripts/v8/field-worker.mjs "$input" "$lab/$m.mjs" check > "$lab/test-$m"
    cmp "$lab/test-base" "$lab/test-$m"
  done
  for order in 'base combo nearest' 'combo nearest base' 'nearest base combo' 'base nearest combo' 'nearest combo base' 'combo base nearest';do
    for m in $order; do
      node scripts/v8/field-worker.mjs "$input" "$lab/$m.mjs" time >> "$out/$name/$m$v.jsonl"
    done
  done
done
