#!/bin/bash
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
run() {
  RESEED_TRIAL=predict SCENES=mixCut,mixFeed,mixNarrow,mixRead python3 -B scripts/v8/live.py "$lab/MIX_SCENES" "$@" \
    --factor --replay --shm --parser --decode --timeline --parser-spans
}
HZ=60 run 1 --lockstep --pixels > "$out/check-predict$v.jsonl"
HZ=24 run 3 > "$out/predict$v.jsonl"
