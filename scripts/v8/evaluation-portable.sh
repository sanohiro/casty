#!/bin/bash
# Run from the checkout root with two absolute Node binary paths. The
# output directory contains measurements only. Keep generated PNGs local.
set -eu
out=$1
shift
test "$#" = 2
mkdir "$out"
lab=$(mktemp -d)
trap 'rm -rf "$lab"' EXIT
python3 -B scripts/v8/continue_lab.py "$lab"
python3 -B scripts/v8/evaluation.py "$lab"
python3 -B scripts/v8/front-fixtures.py --portable "$lab/test"
python3 -B scripts/v8/continue-fixtures.py "$lab/test"
(cd "$lab/test" && shasum -a 256 */*.png) > "$out/inputs.sha256"
git rev-parse HEAD > "$out/revision.txt"
for binary in "$@"; do
  v=$("$binary" -p 'process.versions.node.split(".")[0]')
  mkdir "$lab/bin$v"
  ln -s "$binary" "$lab/bin$v/node"
  export PATH="$lab/bin$v:$PATH"
  node -e 'const os=require("node:os");console.log(JSON.stringify({versions:process.versions,arch:process.arch,os:os.platform(),release:os.release(),cpu:os.cpus()[0].model,threads:os.cpus().length}))' > "$out/env$v.json"
  for mode in base evalDensity; do
    worker="$lab/$mode/lib/png-patch.js"
    if test "$mode" = base;then worker="$PWD/kit/base/lib/png-patch.js";fi
    PROFILE_FRONT=1 SCENES=allRows,after14,topOnly PROFILE_WORKER="$worker" node scripts/v8/profile-scenes.mjs "$lab/test" "$out/prof$v-$mode" > "$out/profile$v-$mode.jsonl"
  done
  node scripts/v8/continue-check.mjs "$lab/test" "$lab" evalBulk evalDensity evalLate evalProbe evalLarge evalLazy > "$out/check$v.jsonl"
  export PAIR_CPU=1
  SCENES=allRows,topOnly node scripts/v8/front-worker.mjs "$lab/test" kit/base "$lab"/{tight,stream,step,bulk} > "$out/portable$v.jsonl"
  SCENES=after4,after7,after9,after14,after36 node scripts/v8/front-worker.mjs "$lab/test" kit/base "$lab"/{refine,density} > "$out/onset$v.jsonl"
  SCENES=allRows,topOnly,after9,after14,after36 node scripts/v8/front-worker.mjs "$lab/test" kit/base "$lab"/{evalBulk,evalDensity,evalLate} > "$out/compare$v.jsonl"
  UV_THREADPOOL_SIZE=1 SCENES=allRows,topOnly,after14 node scripts/v8/front-worker.mjs "$lab/test" kit/base "$lab"/{evalBulk,evalDensity,evalLate} > "$out/single$v.jsonl"
  for load in idle busy;do
    for path in kit/base "$lab"/{evalBulk,evalDensity};do
      node scripts/v8/evaluation-pressure.mjs "$lab/test" "$path" "$load" >> "$out/pressure$v.jsonl"
    done
  done
  node scripts/v8/evaluation-pressure.mjs "$lab/test" io busy >> "$out/pressure$v.jsonl"
  for path in kit/base "$lab"/{evalBulk,evalDensity};do
    node scripts/v8/evaluation-reset.mjs "$lab/test" "$path" >> "$out/reset$v.jsonl"
  done
  if test "${INCLUDE_CONTROLS:-0}" = 1; then
    WORKER_ONLY=1 bash scripts/v8/evaluation-controls.sh "$lab"
    cp "$lab/controls$v/"*.jsonl "$out/"
    mv "$out/tty.jsonl" "$out/tty$v.jsonl"
  fi
  if [[ $(node -p process.arch) =~ ^(arm64|x64)$ ]]; then
    ln -s allRows "$lab/test/pan"
    # Preserve the portable timings if a platform has no disassembler.
    if ! python3 -B scripts/v8/front-code.py "$lab" density evalDensity; then
      echo "Incomplete generated code for Node $v" > "$lab/code$v/incomplete.txt"
    fi
    unlink "$lab/test/pan"
    mv "$lab/code$v" "$out/"
  fi
done
