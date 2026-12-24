#!/bin/bash
# Compare all three Workers in every order, including both sides of the cache limit.
set -eu
lab=$1
out=$2
v=$(node -p 'process.versions.node.split(".")[0]')
for period in 1 3 4 5; do
  input="$lab/bands$period"
  dest="$out/period$period"
  mkdir -p "$dest"
  for m in base four packed; do
    node scripts/v8/field-worker.mjs "$input" "$lab/$m.mjs" check > "$lab/check-$m"
    cmp "$lab/check-base" "$lab/check-$m"
  done
  node -e '
    const [line,hash]=require("node:fs").readFileSync(process.argv[1],"utf8").split("\n");
    const pairs=JSON.parse(line).pairs;
    const starts=new Set(pairs.map(([,n,p])=>p[0][1]));
    if(pairs.length!==80 || starts.size!==+process.argv[2] ||
       pairs.some(([,n,p])=>p.length!==1 || p[0][2]!==128)) throw Error("Unexpected patch");
    console.log(JSON.stringify({starts:[...starts],pairs:pairs.length,hash}));
  ' "$lab/check-base" "$period" > "$dest/check$v.json"
  for order in 'base four packed' 'four packed base' 'packed base four' 'base packed four' 'packed four base' 'four base packed'; do
    for m in $order; do
      node scripts/v8/field-worker.mjs "$input" "$lab/$m.mjs" time >> "$dest/$m$v.jsonl"
    done
  done
done
