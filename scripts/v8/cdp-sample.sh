#!/bin/bash
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
modes=(base sampleData)
for scene in changing same burst switch tail blind;do
  node scripts/v8/cdp-loop.mjs "$lab/normal" sampleData "$scene" verify >> "$out/verify$v.jsonl"
  for round in 1 2 3 4 5 6;do
    for j in 0 1;do
      index=$(( (round-1+j)%2 ))
      node scripts/v8/cdp-loop.mjs "$lab/normal" "${modes[index]}" "$scene" "$round" >> "$out/sample$v.jsonl"
    done
  done
done
