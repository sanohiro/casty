#!/bin/bash
set -eu
nodes=("$3" "$4")
for mode in decode encode copy;do
  for round in 1 2 3 4 5 6;do
    for j in 0 1;do
      i=$(( (round+j)%2 ))
      "${nodes[i]}" scripts/v8/codec-build.mjs "$1/test" "$mode" "$round" >> "$2/codec$i.jsonl"
    done
  done
done
