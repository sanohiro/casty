#!/bin/bash
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
for mode in base copyData onRepeat;do
  for scene in changing same;do
    node scripts/v8/cdp-loop.mjs "$lab/normal" "$mode" "$scene" profile >> "$out/socket-prof$v.jsonl"
  done
done
modes=(base copyData onRepeat)
for scene in changing same burst switch tail;do
  for round in 1 2 3 4 5 6;do
    for j in 0 1 2;do
      index=$(( (round-1+j)%3 ))
      node scripts/v8/cdp-loop.mjs "$lab/normal" "${modes[index]}" "$scene" "$round" >> "$out/socket$v.jsonl"
    done
  done
done
