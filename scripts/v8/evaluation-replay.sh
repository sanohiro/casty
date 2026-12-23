#!/bin/bash
set -eu
lab=$1
v=$(node -p 'process.versions.node.split(".")[0]')
run() {
  local name=$1 corpus=$2 scenes=$3 mode=$4 rounds=$5
  shift 5
  env "$corpus=1" SCENES="$scenes" HZ=24 python3 -B scripts/v8/live.py "$lab/corpus/$corpus" "$rounds" \
    --replay --timeline --parser-spans --shm --parser --decode "$mode" "$@" > "$lab/$name$v.jsonl"
}
run broad normal '' --evaluation 3
run costs normal film,hud --eval-cost 3
run long LONG_MOTION longMovie,longCycle --evaluation 3 --long-motion
for size in FHD RETINA;do
  run "$size" "$size" film,mini --eval-large 3
done
