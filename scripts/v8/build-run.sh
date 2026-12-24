#!/bin/bash
# Keep CPU, Node, V8 and inputs fixed. Other build settings may differ.
set -eu
lab=$1
out=$2
nodes=("$3" "$4")
mkdir "$out"
rev=6400d39b36e59f302749d8f4bf6e9e66e20a4eb8
git show "$rev:scripts/v8/release-run.mjs" > "$lab/build-time.mjs"
for i in 0 1; do
  "${nodes[i]}" -p 'JSON.stringify({arch:process.arch,versions:process.versions,shared:process.config.variables.node_shared_zlib})' > "$out/build$i.json"
done
modes=(base evalDensity combinedRelease)
for scene in allRows topOnly after14; do
  for round in 1 2 3 4 5 6; do
    # Rotate over six combinations so each occupies every position once.
    for j in 0 1 2 3 4 5; do
      index=$(( (round-1+j)%6 ))
      i=$((index%2))
      "${nodes[i]}" "$lab/build-time.mjs" "$lab" "${modes[index/2]}" "$scene" idle "$round" >> "$out/build$i.jsonl"
    done
  done
done
