#!/bin/bash
# Keep correctness runs and instrumented copy counts away from replay timers.
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
node scripts/v8/allocation-count.mjs "$lab" evalDensity halfOutput poolIDAT poolSeed halfPool > "$out/count$v.jsonl"
run() {
  python3 -B scripts/v8/live.py "$lab/corpus/normal" "$@" --allocation --replay --timeline --shm --parser --decode --parser-spans
}
HZ=60 SCENES=film,feed,hud,pan run 1 --pixels --lockstep > "$out/check-replay$v.jsonl"
HZ=24 SCENES='' run 3 > "$out/broad$v.jsonl"
