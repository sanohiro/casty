#!/bin/bash
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
node scripts/v8/continue-check.mjs "$lab/test" "$lab" bytePhase edgePhase > "$out/check-edge$v.jsonl"
PAIR_CPU=1 SCENES=allRows,topOnly,after9,after14,after36,banner,center,low,split,bottom \
  node scripts/v8/front-worker.mjs "$lab/test" kit/base "$lab"/{evalDensity,phaseLate,bytePhase,edgePhase} > "$out/compare-edge$v.jsonl"
run() {
  python3 -B scripts/v8/live.py "$lab/MIX_SCENES" "$@" --phase-trial --replay --timeline --shm --parser --decode --parser-spans
}
HZ=60 SCENES=mixFeed,mixWide,mixNarrow run 1 --pixels --lockstep > "$out/check-mix$v.jsonl"
HZ=24 SCENES='' run 3 > "$out/mix$v.jsonl"
