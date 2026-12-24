#!/bin/bash
# Compare identical pairs in fresh processes. Both local scenes produce
# crops, so no variant can save work by rejecting a broad update.
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
rev=6400d39b36e59f302749d8f4bf6e9e66e20a4eb8
git show "$rev:scripts/v8/release-run.mjs" | sed "s/scene==='topOnly'/scene!=='wide2'/" > "$lab/local-time.mjs"
grep -Fq "!!r.patch,scene!=='wide2'" "$lab/local-time.mjs"
python3 - "$lab" <<'PY'
from pathlib import Path
import sys,shutil
lab=Path(sys.argv[1])
work=lab/'preparedSync'
shutil.copytree(lab/'evalBulk',work,dirs_exist_ok=True)
path=work/'lib/continue.mjs'
s=path.read_text()
# Preserve both private compressed stores, geometry checks, and the
# asynchronous caller. Change only the inflate path.
path.write_text("import {inflateSync} from 'node:zlib';\n"+s[:s.index('  const readers=')]+'''
  const decode=buf=>inflateSync(buf,{maxOutputLength:size,chunkSize:size+1});
  return {w,h,size,base:decode(a),frame:decode(b)};
}
''')
PY
modes=(base preparedSync evalBulk evalDensity upChannel)
for mode in kit/base "$lab"/{preparedSync,evalBulk,evalDensity,upChannel};do
  PROFILE_BATCH=24 PROFILE_FRONT=1 SCENES=ad2,window2 PROFILE_WORKER="$(cd "$mode" && pwd)/lib/png-patch.js" \
    node scripts/v8/profile-scenes.mjs "$lab/test" "$out/prof$v-${mode##*/}" > "$out/profile$v-${mode##*/}.jsonl"
done
PAIR_CPU=1 SCENES=ad2,window2,wide2 node scripts/v8/front-worker.mjs "$lab/test" kit/base "$lab"/{preparedSync,evalBulk,evalDensity,upChannel} > "$out/compare-local$v.jsonl"
for scene in ad2 window2 wide2; do
  for round in 1 2 3 4 5; do
    for j in 0 1 2 3 4;do
      index=$(( (round-1+j)%5 ))
      node "$lab/local-time.mjs" "$lab" "${modes[index]}" "$scene" idle "$round" >> "$out/local$v.jsonl"
    done
  done
done
