#!/bin/bash
set -eu
lab=$1
out=$2
mkdir -p "$lab/visit" "$out"
python3 -B scripts/v8/cdp-build.py "$lab"
cp -R "$lab/streak" "$lab/low"
sed 's/n<262144/n<131072/' "$lab/streak/lib/cdp.js" > "$lab/low/lib/cdp.js"
BOARD_REPLAY=1 node scripts/v8/dynamic-board.mjs "$lab" > "$out/visit.json"
node scripts/v8/field-stat.mjs "$lab/visit" > "$out/frequency.jsonl"
for binary in "${@:3}";do
  v=$("$binary" -p 'process.versions.node.split(".")[0]')
  for mode in streak low;do
    "$binary" scripts/v8/cdp-loop.mjs "$lab/visit" "$mode" field-board verify >> "$out/check$v.jsonl"
  done
  r=0
  for order in 'base streak low' 'streak low base' 'low base streak' 'base low streak' 'low streak base' 'streak base low';do
    r=$((r+1))
    for mode in $order;do
      "$binary" scripts/v8/cdp-loop.mjs "$lab/visit" "$mode" field-board "$r" >> "$out/loop$v.jsonl"
    done
  done
done
