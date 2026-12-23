#!/bin/bash
# Keep the mandatory run independent of a display server and a browser.
# Extra fixtures use machine-local encoders. Do not pool them across CPUs.
set -eu
out=$1
shift
for binary in "$@"; do
  test -x "$binary" && [[ "$binary" = /* ]]
  test "$("$binary" -p process.arch)" = x64
done
test "$("$1" -p 'process.versions.node.split(".")[0]')" = 24
test "$("$2" -p 'process.versions.node.split(".")[0]')" = 26
INCLUDE_CONTROLS=1 bash scripts/v8/evaluation-portable.sh "$out" "$@"
python3 -B scripts/v8/evaluation-report.py "$out"/{portable,onset,compare,single}{24,26}.jsonl > "$out/summary.txt"
if cmp -s docs/v8/data/evaluation/m1/pair/inputs.sha256 "$out/inputs.sha256"; then
  echo 'Matching portable PNGs'
else
  echo 'Different portable PNGs. Report within-host changes separately.'
fi
if test "${WITH_REPLAY:-0}" != 1;then exit 0;fi
: "${KITTY_BIN:?Set KITTY_BIN for optional replay}"
: "${CASTY_TEST_HEADLESS_SHELL:?Set CASTY_TEST_HEADLESS_SHELL for optional replay}"
lab=$(mktemp -d)
trap 'rm -rf "$lab"' EXIT
mkdir "$lab/bin"
export PATH="$lab/bin:$PATH"
ln -s "$1" "$lab/bin/node"
bash scripts/v8/evaluation-scenes.sh "$lab/corpus"
cp "$lab/corpus/inputs.sha256" "$out/scenes.sha256"
for binary in "$@";do
  ln -sf "$binary" "$lab/bin/node"
  for group in replay extra pixels hybrid;do
    bash "scripts/v8/evaluation-$group.sh" "$lab"
  done
  cp "$lab/"*.jsonl "$out/"
done
