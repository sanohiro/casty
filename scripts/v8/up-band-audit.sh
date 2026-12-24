#!/bin/bash
# Use the same two generators as the live test. Count stops separately
# from search attempts, including a negative control with fixed headers.
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
python3 -B - "$lab" <<'PY'
from pathlib import Path
import sys,shutil
sys.path.insert(0,'scripts/v8')
from up_band import build
work=Path(sys.argv[1])/'upBand'
(work/'lib').mkdir(parents=True,exist_ok=True)
shutil.copy('kit/base/lib/png-patch.js',work/'lib')
(work/'package.json').write_text('{"type":"module"}')
build(work,'upBand')
PY
PROOF_BAND=1 node scripts/v8/up-audit.mjs "$lab" "$out"/{audit,panels,up/fade}.jsonl > "$out/up/band$v.jsonl"
