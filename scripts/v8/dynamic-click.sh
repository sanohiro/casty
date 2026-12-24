#!/bin/bash
set -eu
lab=$1
out=$2
mkdir -p "$out"
for r in 1 2 3 4;do
  for node in "${@:3}";do
    modes=(base trial)
    if ((r%2==0));then modes=(trial base);fi
    for m in "${modes[@]}";do
      "$node" scripts/v8/dynamic-click.mjs "$lab" "$m" "$r" "${PROBE_TIMING:-fixed}" >> "$out/clicks.jsonl"
    done
  done
done
