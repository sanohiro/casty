#!/bin/bash
# Size and reuse are separate hypotheses. Pair both with a fresh reference.
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
for name in bands1 bands5 bands23 run1;do
  input=$lab/$name
  if ! test -d "$input"; then continue; fi
  mkdir -p "$out/$name"
  for m in base near eight;do
    node scripts/v8/field-worker.mjs "$input" "$lab/$m.mjs" check > "$lab/test-$m"
    cmp "$lab/test-base" "$lab/test-$m"
  done
  for order in 'base near eight' 'near eight base' 'eight base near' 'base eight near' 'eight near base' 'near base eight';do
    for m in $order; do
      node scripts/v8/field-worker.mjs "$input" "$lab/$m.mjs" time >> "$out/$name/$m$v.jsonl"
    done
  done
done
