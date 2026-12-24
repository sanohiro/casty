#!/bin/bash
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
mkdir -p "$out"
for m in base trial; do
  worker=$lab/$m/lib/png-patch.js
  node scripts/v8/field-worker.mjs "$lab/dynamic" "$worker" check > "$lab/$m-check"
  cmp "$lab/base-check" "$lab/$m-check"
  node --print-opt-code --print-opt-code-filter=expand scripts/v8/field-worker.mjs "$lab/dynamic" "$worker" time > "$lab/code-$v-$m"
done
for r in 1 2 3 4 5 6;do
  modes=(base trial)
  if ((r%2==0));then modes=(trial base);fi
  for m in "${modes[@]}";do
    node scripts/v8/field-worker.mjs "$lab/dynamic" "$lab/$m/lib/png-patch.js" latency >> "$out/$m$v.jsonl"
  done
done
