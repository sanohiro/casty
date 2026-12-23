#!/usr/bin/env bash
set -euo pipefail
d=$(cd "$1" && pwd)
v=$(node -p 'process.versions.node.split(".")[0]')
export SCENES=embedded,platform,animation,gallery,sprite,ad,hud,feed
args=(scripts/v8/live.py "$d/frames")
opts=(--arm-wide --shm --replay --decode --parser)
HZ=60 python3 "${args[@]}" 1 "${opts[@]}" --pixels --lockstep > "$d/wide-pixel$v.jsonl"
HZ=24 python3 "${args[@]}" 4 "${opts[@]}" --count-images --timeline --parser-spans > "$d/wide-replay$v.raw"
python3 scripts/v8/compact.py < "$d/wide-replay$v.raw" > "$d/wide-replay$v.jsonl"
