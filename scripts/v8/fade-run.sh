#!/bin/bash
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
run() {
  RESEED_TRIAL=fade python3 -B scripts/v8/live.py "$lab/FADE_TEST" "$@" \
    --factor --replay --shm --parser --decode --timeline --parser-spans
}
HZ=60 run 1 --lockstep --pixels > "$out/check-fade$v.jsonl"
HZ=24 run 4 > "$out/fade$v.jsonl"
