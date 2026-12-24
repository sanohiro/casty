#!/bin/bash
# Limit each terminal lifetime to one balanced block. The long run showed
# order-dependent stalls, so do not splice data between the two schedules.
set -eu
lab=$1
out=$lab/short
mkdir "$out"
for name in video trial runs;do ln -s "$lab/play/$name" "$out/$name";done
for r in 1 2 3 4 0;do
  python3 - "$lab" "$r" <<'PY'
import sys,json
from pathlib import Path
lab=Path(sys.argv[1])
jobs=json.loads((lab/'play/jobs.json').read_text())
(lab/'short/jobs.json').write_text(json.dumps([job for job in jobs if job[2]==sys.argv[2]]))
PY
  bash scripts/v8/dynamic-kitty.sh "$out"
  if test -s "$out/errors.jsonl";then cat "$out/errors.jsonl";exit 1;fi
done
