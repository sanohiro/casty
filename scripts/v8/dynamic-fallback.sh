#!/bin/bash
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
for name in bands11 bands5 bands1;do
  mkdir -p "$out/$name"
  for m in combo fallback;do
    node scripts/v8/field-worker.mjs "$lab/$name" "$lab/$m.mjs" check > "$lab/test-$m"
    cmp "$lab/test-combo" "$lab/test-$m"
  done
  for r in 1 2 3 4 5 6;do
    modes=(combo fallback)
    if ((r%2==0));then modes=(fallback combo);fi
    for m in "${modes[@]}";do
      node scripts/v8/field-worker.mjs "$lab/$name" "$lab/$m.mjs" time >> "$out/$name/$m$v.jsonl"
    done
  done
done
