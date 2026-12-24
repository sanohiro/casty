#!/bin/bash
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
for period in 1 5;do
  input=$lab/bands$period
  mkdir -p "$out/bands$period"
  for m in base four;do
    node scripts/v8/field-worker.mjs "$input" "$lab/$m.mjs" check > "$lab/test-$m"
    cmp "$lab/test-base" "$lab/test-$m"
  done
  node -e 'const a=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8").split("\n")[0]).pairs;
    if(a.length!==80 || a.some(([,n,p])=>p?.length!==1 || !p || p[0][2]!==128) ||
       new Set(a.map(x=>x[2][0][1])).size!==+process.argv[2])throw Error("Unexpected patch")' "$lab/test-base" "$period"
  for r in 1 2 3 4 5 6;do
    modes=(base four)
    if (( r%2==0 ));then modes=(four base);fi
    for m in "${modes[@]}"; do
      node scripts/v8/field-worker.mjs "$input" "$lab/$m.mjs" time >> "$out/bands$period/$m$v.jsonl"
    done
  done
done
