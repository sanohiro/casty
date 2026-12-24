#!/bin/bash
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
modes=(base hist match)
for scene in ad2 window2 quarter2 topOnly; do
  for round in 1 2 3 4 5 6; do
    for j in 0 1 2;do
      index=$(( (round-1+j)%3 ))
      node "$lab/local-time.mjs" "$lab" "${modes[index]}" "$scene" idle "$round" >> "$out/encode$v.jsonl"
    done
  done
done
