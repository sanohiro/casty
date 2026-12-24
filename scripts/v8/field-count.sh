#!/bin/bash
set -eu
lab=$1
out=$2
mkdir -p "$out"
for name in bands1 bands5 bands23 bands11 run1 run2 run3 run4;do
  if ! test -d "$lab/$name";then continue;fi
  node scripts/v8/field-worker.mjs "$lab/$name" "$lab/counted.mjs" audit |
    grep '^{"requests"' > "$out/$name.json"
done
