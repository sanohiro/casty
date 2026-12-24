#!/bin/bash
# Run from the checkout root with two absolute Node executable paths.
set -euo pipefail
unset NODE_OPTIONS UV_THREADPOOL_SIZE
out=$1
shift
test "$#" = 2
test "$("$1" -p process.versions.node)" = 24.1.0
test "$("$2" -p process.versions.node)" = 26.15.1
mkdir "$out"
lab=$(mktemp -d)
trap 'rm -r "$lab"' EXIT
git show b077496:lib/png-patch.js | cmp - kit/base/lib/png-patch.js
git rev-parse 414f99d^{commit} > "$out/revision.txt"
git diff --exit-code 414f99d -- kit scripts/v8 ':!scripts/v8/release-*'
python3 -B scripts/v8/front-fixtures.py --portable "$lab/test"
python3 -B scripts/v8/continue-fixtures.py "$lab/test"
(cd "$lab/test" && shasum -a 256 */*.png) > "$out/inputs.sha256"
cmp "$out/inputs.sha256" docs/v8/data/evaluation/m1/pair/inputs.sha256
python3 -B scripts/v8/continue_lab.py "$lab"
python3 -B scripts/v8/evaluation.py "$lab"
python3 -B scripts/v8/release-build.py "$lab"
for node in "$@"; do
  v=$("$node" -p 'process.versions.node.split(".")[0]')
  "$node" -e 'const os=require("node:os");console.log(JSON.stringify({versions:process.versions,arch:process.arch,os:os.platform(),release:os.release(),cpu:os.cpus()[0].model,threads:os.cpus().length}))' > "$out/env$v.json"
  "$node" scripts/v8/continue-check.mjs "$lab/test" "$lab" evalDensity release > "$out/queue$v.jsonl"
  "$node" scripts/v8/release-check.mjs "$lab" > "$out/check$v.jsonl"
  for method in base evalDensity release; do
    path="$lab/$method"
    if test "$method" = base; then path="$PWD/kit/base"; fi
    PROFILE_FRONT=1 SCENES=allRows,after14,topOnly PROFILE_WORKER="$path/lib/png-patch.js" \
      "$node" scripts/v8/profile-scenes.mjs "$lab/test" "$out/prof$v-$method" > "$out/profile$v-$method.jsonl"
    for scene in allRows after14 topOnly; do
      "$node" --expose-gc scripts/v8/release-run.mjs "$lab" "$method" "$scene" burst 1 >> "$out/burst$v.jsonl"
      for round in 1 2 3; do
        "$node" --expose-gc scripts/v8/release-run.mjs "$lab" "$method" "$scene" diag "$round" >> "$out/diag$v.jsonl"
      done
    done
  done
done
bash scripts/v8/release-time.sh "$lab" "$out" "$@"
python3 -B scripts/v8/release-report.py "$out" > "$out/summary.txt"
