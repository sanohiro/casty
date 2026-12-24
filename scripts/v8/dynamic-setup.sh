#!/bin/bash
# No other research branch changes should enter either process.
set -eu
lab=$1
for m in base trial; do
  rev=b0774960215e2ded4a014acd49fe7033bfb70cd4
  if test "$m" = trial;then rev=1715751523e1e2fac36c3181d51fcda4b2134169;fi
  mkdir "$lab/$m"
  git archive "$rev" bin lib package.json | tar -x -C "$lab/$m"
  ln -s "$PWD/node_modules" "$lab/$m/node_modules"
done
node scripts/v8/field-bands.mjs "$lab"
cp "$lab/base/lib/png-patch.js" "$lab/base.mjs"
python3 -B scripts/v8/field-prefix.py "$lab"
