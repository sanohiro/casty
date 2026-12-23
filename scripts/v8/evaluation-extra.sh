#!/bin/bash
# Each family has its own control. Record failures separately so one
# unavailable transport does not suppress independent experiments.
set -eu
lab=$1
v=$(node -p 'process.versions.node.split(".")[0]')
run() {
  local name=$1 corpus=$2 scenes=$3 mode=$4 rounds=$5
  shift 5
  env "$corpus=1" SCENES="$scenes" HZ=24 python3 -B scripts/v8/live.py "$lab/corpus/$corpus" "$rounds" \
    --replay --timeline --parser-spans --parser --decode "$mode" "$@" > "$lab/$name$v.jsonl"
}
node scripts/v8/evaluation-oracle.mjs "$lab/corpus/normal" > "$lab/oracle$v.jsonl"
run rgb normal film,hud,embedded,pan --eval-rgb 3 --shm
run file normal film,hud --eval-rgb 3
run planned normal ad,film,hud --crop-plan 3 --shm
python3 -B scripts/v8/live.py "$lab/corpus/new.webm" 2 --eval-chrome > "$lab/chrome$v.jsonl"
