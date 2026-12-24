#!/bin/bash
# Serialize the three Workers and balance their end positions.
set -eu
lab=$1
input=$2
out=$3
mkdir -p "$out"
v=$(node -p 'process.versions.node.split(".")[0]')
for m in base four packed; do
  node scripts/v8/field-worker.mjs "$input" "$lab/$m.mjs" check > "$lab/check-$m"
  cmp "$lab/check-base" "$lab/check-$m"
  node --print-opt-code --print-opt-code-filter=expand scripts/v8/field-worker.mjs "$input" "$lab/$m.mjs" time > "$lab/code-$v-$m"
done
r=0
for order in 'base four packed' 'four packed base' 'packed base four' 'base packed four' 'packed four base' 'four base packed';do
  r=$((r+1))
  for m in $order;do
    node scripts/v8/field-worker.mjs "$input" "$lab/$m.mjs" time >> "$out/$m$v.jsonl"
  done
done
