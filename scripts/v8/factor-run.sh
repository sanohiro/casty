#!/bin/bash
# The x64 scripts are pinned, so changes on the partner branch cannot
# silently alter the ownership tests or process timing.
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
rev=6400d39b36e59f302749d8f4bf6e9e66e20a4eb8
git show "$rev:scripts/v8/release-check.mjs" > "$lab/check.mjs"
git show "$rev:scripts/v8/release-run.mjs" | sed 's/seed:burst \&\& index/seed:i!==-8 \&\& (burst || load==="rare") \&\& index/' > "$lab/time.mjs"
grep -Fq 'seed:i!==-8 && (burst || load==="rare") && index!==1' "$lab/time.mjs"
node --check "$lab/time.mjs"
sed "s/'release'/'combinedRelease'/g" "$lab/check.mjs" > "$lab/check-combined.mjs"
node "$lab/check-combined.mjs" "$lab" > "$out/factor-check$v.jsonl"
node scripts/v8/continue-check.mjs "$lab/test" "$lab" release combinedRelease > "$out/factor-queue$v.jsonl"
modes=(evalDensity release poolSeed combinedRelease)
for scene in allRows after14 topOnly;do
  for load in idle rare;do
    for round in 1 2 3 4;do
      for j in 0 1 2 3;do
        index=$(( (round-1+j)%4 ))
        node "$lab/time.mjs" "$lab" "${modes[index]}" "$scene" "$load" "$round" >> "$out/factor$v.jsonl"
      done
    done
  done
done
