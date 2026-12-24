#!/bin/bash
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
input=$(mktemp -d "$lab/local.XXXXXX")
for dir in "$lab"/test/{window2,quarter2,topOnly} "$lab"/PANELS/panelSmall;do
  ln -s "$dir" "$input/${dir##*/}Local"
done
run() {
  LOCAL_ENCODE="$lab" python3 -B scripts/v8/live.py "$input" "$@" \
    --eval-crops --replay --shm --parser --decode --timeline --parser-spans
}
HZ=60 run 1 --lockstep --pixels > "$out/check-local$v.jsonl"
HZ=24 run 4 > "$out/replay$v.jsonl"
