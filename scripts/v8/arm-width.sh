#!/usr/bin/env bash
# Use the same input tree as arm-lab.sh. Run build first.
set -euo pipefail
d=$(cd "$1" && pwd)
r="$d/arm-block"
v=$(node -p 'process.versions.node.split(".")[0]')
case "$2" in
  more) modes=(double triple four eight fourInt doubleInt); lengths=(512);;
  tails) modes=(triple four fourInt eightInt sixteenInt thirtyTwoInt); lengths=(512 504 509 129);;
  steps) modes=(double eightInt sixteenInt thirtyTwoInt mediumInt largeInt stairInt); lengths=(512 504 509 129);;
  *) exit 2;;
esac
node scripts/v8/check-arm-block.mjs "$r" "${modes[@]}" > "$d/$2-check$v.jsonl"
for len in "${lengths[@]}";do
  export BLOCK_LENGTH=$len
  args=()
  for mode in "${modes[@]}";do
    args+=("$r/$mode")
    node --no-concurrent-recompilation --print-opt-code --print-opt-code-filter=addBlock \
      scripts/v8/block-density.mjs "$r/$mode" > "$d/tail-$mode-$len-$v.asm"
  done
  label="$2$v-$len"
  if [[ $2 == more ]];then label="more-hot$v";fi
  for i in 1 2 3; do
    node scripts/v8/block-density.mjs "${args[@]}" > "$d/$label-$i.jsonl"
  done
done
if [[ $2 == steps ]]; then
  unset BLOCK_LENGTH
  for i in 1 2 3; do
    node scripts/v8/compare-loop.mjs "$d/frames" "$r/scalar" "${args[@]}" > "$d/steps-loop$v-$i.jsonl"
  done
  SCENES=feed,embedded,sprite node scripts/v8/roundtrip.mjs "$d/frames" "$r/scalar" "${args[@]}" > "$d/steps-worker$v.jsonl"
fi
