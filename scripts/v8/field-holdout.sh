#!/bin/bash
# Fresh visits with an identical reference to check small changes.
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
mkdir -p "$out"
cp "$lab/base.mjs" "$lab/unchanged.mjs"
for m in base combo;do
  node scripts/v8/field-worker.mjs "$lab/run2" "$lab/$m.mjs" check > "$lab/test-$m"
  cmp "$lab/test-base" "$lab/test-$m"
done
for order in 'base combo unchanged' 'combo unchanged base' 'unchanged base combo' 'base unchanged combo' 'unchanged combo base' 'combo base unchanged';do
  for m in $order; do
    node scripts/v8/field-worker.mjs "$lab/run2" "$lab/$m.mjs" latency >> "$out/$m$v.jsonl"
  done
done
