#!/bin/bash
set -eu
lab=$1
out=$2
PANEL_TEST=1 node scripts/v8/scenes.mjs "$lab/PANEL_TEST" "$lab/corpus/new.webm"
(cd "$lab"; shasum -a 256 PANEL_TEST/*/*.png) > "$out/panels.sha256"
node scripts/v8/phase-audit.mjs "$lab/PANEL_TEST" > "$out/panels.jsonl"
FRAME_GAPS=1 node scripts/v8/phase-audit.mjs "$lab/PANEL_TEST" > "$out/panel-gaps.jsonl"
node scripts/v8/distance-audit.mjs "$lab" "$out"/{panels,panel-gaps}.jsonl > "$out/panel-distance.jsonl"
