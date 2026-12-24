#!/bin/bash
set -eu
lab=$1
out=$2
mkdir -p "$out"
v=$(node -p 'process.versions.node.split(".")[0]')
for m in trial runs guard;do
  node scripts/v8/dynamic-rle.mjs "$lab" "$m" check >> "$out/verify$v.jsonl"
done
r=0
for order in 'trial runs guard' 'runs guard trial' 'guard trial runs' 'trial guard runs' 'guard runs trial' 'runs trial guard';do
  r=$((r+1))
  for m in $order;do
    node scripts/v8/dynamic-rle.mjs "$lab" "$m" "$r" >> "$out/trial$v.jsonl"
  done
done
