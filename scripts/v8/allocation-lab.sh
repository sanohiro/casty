#!/bin/bash
# Run at the repository root. Supply two absolute Node paths, 24 then 26.
set -eu
out=$1
shift
test "$#" = 2
mkdir -p "$out"
lab=$(mktemp -d)
trap 'rm -rf "$lab"' EXIT
git rev-parse HEAD > "$out/revision.txt"
for builder in continue_lab evaluation allocation phase; do
  python3 -B "scripts/v8/$builder.py" "$lab"
done
python3 -B scripts/v8/front-fixtures.py --portable "$lab/test"
python3 -B scripts/v8/continue-fixtures.py "$lab/test"
"$1" scripts/v8/phase-fixtures.mjs "$lab/test"
(cd "$lab/test"; shasum -a 256 */*.png) > "$out/inputs.sha256"
for binary in "$@"; do
  v=$("$binary" -p 'process.versions.node.split(".")[0]')
  mkdir "$lab/bin$v"
  ln -s "$binary" "$lab/bin$v/node"
  export PATH="$lab/bin$v:$PATH"
  node -e 'console.log(JSON.stringify({versions:process.versions,arch:process.arch,cpu:require("node:os").cpus()[0].model}))' > "$out/env$v.json"
  for mode in "$PWD/kit/base" "$lab/evalDensity" "$lab/poolSeed" "$lab/phaseLate"; do
    PROFILE_FRONT=1 SCENES=allRows,topOnly,after14 PROFILE_WORKER="$mode/lib/png-patch.js" node scripts/v8/profile-scenes.mjs "$lab/test" "$out/prof$v-${mode##*/}" > "$out/profile$v-${mode##*/}.jsonl"
  done
  bash scripts/v8/allocation-run.sh "$lab" "$out"
  node scripts/v8/allocation-count.mjs "$lab" evalDensity halfOutput poolIDAT poolSeed halfPool > "$out/count$v.jsonl"
  bash scripts/v8/phase-run.sh "$lab" "$out"
  FRONT_FUNCTION=input python3 -B scripts/v8/front-code.py "$lab" evalDensity poolSeed
  FRONT_FUNCTION=nearby python3 -B scripts/v8/front-code.py "$lab" phaseLate
  mv "$lab"/code"$v"-* "$out/"
done
