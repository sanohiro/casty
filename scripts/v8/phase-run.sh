#!/bin/bash
# Generate inputs once under Node 24. Both runtimes read identical bytes.
set -eu
lab=$1
out=$2
mkdir -p "$out"
v=$(node -p 'process.versions.node.split(".")[0]')
node scripts/v8/continue-check.mjs "$lab/test" "$lab" phaseProbe phaseKeep phaseLate > "$out/check-phase$v.jsonl"
PAIR_CPU=1 SCENES=allRows,topOnly,after9,after14,after36,banner,center,low,split,bottom \
  node scripts/v8/front-worker.mjs "$lab/test" kit/base "$lab"/{evalDensity,phaseProbe,phaseKeep,phaseLate} > "$out/compare-phase$v.jsonl"
