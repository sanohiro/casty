#!/bin/bash
# Short streaks may end before six frames. Compare the eager and two-hit
# policies on that same immutable visit without recapturing the game.
set -eu
lab=$1
out=$2
mkdir -p "$out"
for binary in "${@:3}";do
  v=$("$binary" -p 'process.versions.node.split(".")[0]')
  for mode in onRepeat copyData;do
    "$binary" scripts/v8/cdp-loop.mjs "$lab/visit" "$mode" field-board verify >> "$out/check$v.jsonl"
  done
  r=0
  for order in 'base copyData onRepeat' 'copyData onRepeat base' 'onRepeat base copyData' 'base onRepeat copyData' 'onRepeat copyData base' 'copyData base onRepeat';do
    r=$((r+1))
    for mode in $order;do
      "$binary" scripts/v8/cdp-loop.mjs "$lab/visit" "$mode" field-board "$r" >> "$out/loop$v.jsonl"
    done
  done
done
