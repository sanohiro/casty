#!/bin/bash
# Preserve an independent copy of the reference in the candidate layout.
# A/A variation helps interpret small deltas on a paced, idle-heavy path.
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
mkdir -p "$lab/unchanged"
cp -R lib "$lab/unchanged/"
cp package.json "$lab/unchanged/"
if ! test -d "$lab/unchanged/node_modules";then ln -s "$PWD/node_modules" "$lab/unchanged/";fi
modes=(base unchanged streak)
for round in 1 2 3 4 5 6;do
  for j in 0 1 2;do
    index=$(( (round-1+j)%3 ))
    node scripts/v8/cdp-chrome.mjs "$lab" "${modes[index]}" "$round" >> "$out/order$v.jsonl"
  done
done
