#!/bin/bash
set -eu
lab=$1
out=$2
mkdir -p "$out"
v=$(node -p 'process.versions.node.split(".")[0]')
for m in base packed four;do
  node scripts/v8/field-kernel.mjs "$lab/$m.mjs" check
done
for order in 'base four packed' 'four packed base' 'packed base four' 'base packed four' 'packed four base' 'four base packed';do
  for m in $order; do
    node scripts/v8/field-kernel.mjs "$lab/$m.mjs" time >> "$out/$m$v.jsonl"
  done
done
