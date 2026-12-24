#!/bin/bash
# Synthetic inputs are re-used, and public captures are optional.
set -eu
lab=$1
corpus=$2
mix=$3
out=$4
mkdir -p "$out"
v=$(node -p 'process.versions.node.split(".")[0]')
for hz in 24 60; do
  for variant in base once twice short;do
    node scripts/v8/dynamic-history.mjs "$lab" "$corpus" "$mix" "$variant" "$hz" check >> "$out/check$v.jsonl"
  done
done
