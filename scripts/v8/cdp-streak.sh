#!/bin/bash
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
for scene in changing same burst switch tail blind;do
  node scripts/v8/cdp-loop.mjs "$lab/normal" streak "$scene" verify >> "$out/streak-check$v.jsonl"
done
modes=(base streak)
for round in 1 2 3 4;do
  for j in 0 1;do
    index=$(( (round-1+j)%2 ))
    node scripts/v8/cdp-chrome.mjs "$lab" "${modes[index]}" "$round" >> "$out/streak$v.jsonl"
  done
done
