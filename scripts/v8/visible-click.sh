#!/bin/bash
# Run from the archive root on macOS with Kitty and Chrome installed.
# Two separate baseline trees expose run-to-run variation.
set -eu
lab=$(mktemp -d)
trap 'rm -rf -- "$lab"' EXIT
for pair in base:b0774960215e2ded4a014acd49fe7033bfb70cd4 control:b0774960215e2ded4a014acd49fe7033bfb70cd4 trial:1715751523e1e2fac36c3181d51fcda4b2134169; do
  dir="$lab/${pair%:*}"
  mkdir "$dir"
  git archive "${pair#*:}" bin lib package.json | tar -x -C "$dir"
  ln -s "$PWD/node_modules" "$dir/node_modules"
done
r=0
for order in 'base control trial' 'trial control base' 'control trial base' 'base trial control' 'trial base control' 'control base trial'; do
  r=$((r+1))
  for m in $order; do
    node scripts/v8/visible-click.mjs "$lab" "$m" "$r" jitter
  done
done
