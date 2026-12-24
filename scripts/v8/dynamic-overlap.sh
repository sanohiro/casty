#!/bin/bash
set -eu
lab=$1
out=$2
mkdir -p "$out"
v=$(node -p 'process.versions.node.split(".")[0]')
for m in current ahead plain;do
  node scripts/v8/dynamic-overlap.mjs "$lab" "$m" check >> "$out/verify$v.jsonl"
done
r=0
for order in 'current ahead plain' 'ahead plain current' 'plain current ahead' 'current plain ahead' 'plain ahead current' 'ahead current plain';do
  r=$((r+1))
  for m in $order;do
    node scripts/v8/dynamic-overlap.mjs "$lab" "$m" "$r" >> "$out/trial$v.jsonl"
  done
done
