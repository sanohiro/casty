#!/bin/bash
# Use the local synthetic clip. Keep both profiles and all PNGs private.
set -eu
lab=$1
out=$2
for set in CROPS PANELS MIX_SCENES HOLD_PHASES; do
  env "$set=1" node scripts/v8/scenes.mjs "$lab/$set" "$lab/corpus/new.webm"
done
(cd "$lab"; shasum -a 256 {CROPS,PANELS,MIX_SCENES,HOLD_PHASES}/*/*.png) > "$out/extra.sha256"
node scripts/v8/phase-audit.mjs "$lab"/{test,corpus/normal,CROPS,PANELS,MIX_SCENES,HOLD_PHASES} > "$out/audit.jsonl"
