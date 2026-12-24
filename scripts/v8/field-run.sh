#!/bin/bash
# Run the entire sequence without a clock between events, preserving order.
set -eu
root=$1
out=$2
mkdir -p "$out"
v=$(node -p 'process.versions.node.split(".")[0]')
for site in "${@:3}";do
  scene=field-$site
  node scripts/v8/cdp-loop.mjs "$root" streak "$scene" verify >>"$out/check$v.jsonl"
  for round in 1 2 3 4 5 6;do
    modes=(base streak)
    if (( round%2==0 ));then modes=(streak base);fi
    for mode in "${modes[@]}";do
      node scripts/v8/cdp-loop.mjs "$root" "$mode" "$scene" "$round" >>"$out/replay$v.jsonl"
    done
  done
done
