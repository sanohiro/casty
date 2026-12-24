#!/bin/bash
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
cp -R lib/. "$lab/sampleData/lib/"
python3 -B scripts/v8/cdp-build.py "$lab"
modes=(base sampleData)
for round in 1 2 3 4;do
  for j in 0 1;do
    index=$(( (round-1+j)%2 ))
    node scripts/v8/cdp-chrome.mjs "$lab" "${modes[index]}" "$round" >> "$out/paced$v.jsonl"
  done
done
