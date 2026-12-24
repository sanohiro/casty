#!/bin/bash
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
run() {
  RESEED_TRIAL=copy SCENES=film,hud,pause,feed python3 -B scripts/v8/live.py "$lab/corpus/normal" "$@" \
    --factor --replay --shm --parser --decode --timeline --parser-spans
}
HZ=60 run 1 --lockstep --pixels > "$out/check-reseed$v.jsonl"
HZ=24 run 3 > "$out/reseed$v.jsonl"
