#!/bin/bash
# Check the combination separately. A prefix rejection has no decoded RGB
# to reuse, so never request a second decode to turn that result into RGB.
set -eu
lab=$1
v=$(node -p 'process.versions.node.split(".")[0]')
run() {
  python3 -B scripts/v8/live.py "$lab/corpus/normal" "$@" --eval-hybrid --replay \
    --shm --parser --decode --timeline --parser-spans
}
SCENES=film,hud HZ=60 run 1 --lockstep --pixels > "$lab/check-hybrid$v.jsonl"
SCENES=film,hud,pan HZ=24 run 3 > "$lab/hybrid$v.jsonl"
