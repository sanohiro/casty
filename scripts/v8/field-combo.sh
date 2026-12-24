#!/bin/bash
# Balance the order of a fresh reference and the combined candidate.
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
for name in bands1 bands5 bands23 bands11 run1;do
  input=$lab/$name
  if ! test -d "$input"; then continue;fi
  mkdir -p "$out/$name"
  for m in base combo;do
    node scripts/v8/field-worker.mjs "$input" "$lab/$m.mjs" check > "$lab/test-$m"
    cmp "$lab/test-base" "$lab/test-$m"
  done
  for r in 1 2 3 4 5 6; do
    modes=(base combo)
    if ((r%2==0)); then modes=(combo base);fi
    for m in "${modes[@]}"; do
      node scripts/v8/field-worker.mjs "$input" "$lab/$m.mjs" time >> "$out/$name/$m$v.jsonl"
    done
  done
done
