#!/usr/bin/env bash
# Repeat once with each version in PATH. Keep timing and tracing separate.
set -euo pipefail
d=$(cd "$1" && pwd)
v=$(node -p 'process.versions.node.split(".")[0]')
r="$d/cells"
unset SCENES CHECK_RGB INFLATE_BOUND
case "$2" in
  build) python3 scripts/v8/band_proof.py "$r";;
  time)
    for group in band cells;do
      mkdir -p "$d/$group"
      args=("$r"/{scalar,double,proof,guard})
      if [[ $group == cells ]];then args=("$r"/{scalar,double,cells,byte,pair});fi
      node scripts/v8/compare-loop.mjs "$d/frames" "${args[@]}" > "$d/$group/loop$v.jsonl"
      BATCH_FRAMES=24 node scripts/v8/roundtrip.mjs "$d/frames" "${args[@]}" > "$d/$group/worker$v.jsonl"
    done
    ;;
  replay)
    node scripts/v8/check-band.mjs "$r" > "$r/check$v.jsonl"
    args=(--replay --decode --parser --shm --cell-proof)
    export SCENES=embedded,platform,animation,gallery,sprite,ad,hud,feed
    HZ=60 python3 scripts/v8/live.py "$d/frames" 1 --pixels --lockstep "${args[@]}" > "$r/pixel$v.jsonl"
    HZ=24 python3 scripts/v8/live.py "$d/frames" 4 --count-images --timeline --parser-spans "${args[@]}" | python3 scripts/v8/compact.py > "$r/replay$v.jsonl"
    ;;
  code)
    node scripts/v8/cell-hot.mjs "$d/frames" "$r"/{cells,walk,short} > "$r/hot$v.jsonl"
    for mode in cells walk short;do
      node --no-concurrent-recompilation --print-opt-code --print-opt-code-filter=tooLarge --trace-deopt \
        scripts/v8/cell-hot.mjs "$d/frames" "$r/$mode" > "$r/$mode-$v.asm"
    done
    ;;
  partial)
    SCENES=embedded,platform,animation,gallery,sprite,ad,hud,feed,ads,article,film,scroll,pan,pause \
      node scripts/v8/partial-proof.mjs "$d/frames" "$r" > "$r/partial$v.jsonl"
    SCENES=bottomvideo,mini,reader,spectrum,texture,ticker,topvideo \
      node scripts/v8/partial-proof.mjs "$d/holdout" "$r" >> "$r/partial$v.jsonl"
    python3 scripts/v8/partial-report.py "$r/partial$v.jsonl"
    ;;
  adaptive)
    SCENES=embedded,platform,animation,gallery,sprite,ad,hud,feed,ads,article,film,scroll,pan,pause \
      node scripts/v8/adaptive-proof.mjs "$d/frames" "$r" > "$r/adaptive$v.jsonl"
    SCENES=bottomvideo,mini,reader,spectrum,texture,ticker,topvideo \
      node scripts/v8/adaptive-proof.mjs "$d/holdout" "$r" >> "$r/adaptive$v.jsonl"
    python3 scripts/v8/adaptive-report.py "$r/adaptive$v.jsonl"
    ;;
  worker)
    python3 scripts/v8/partial_worker.py "$d/pw"
    modes=("$d"/pw/{scalar,bound,fixed,adaptive})
    BATCH_FRAMES=24 node scripts/v8/roundtrip.mjs "$d/frames" "${modes[@]}" > "$r/actual$v.jsonl"
    BATCH_FRAMES=24 SCENES=bottomvideo,mini,reader,spectrum,texture,ticker,topvideo \
      node scripts/v8/roundtrip.mjs "$d/holdout" "${modes[@]}" >> "$r/actual$v.jsonl"
    ;;
  train)
    for mode in cells walk short;do
      for train in hit mixed;do
        TRAIN=$train node --no-concurrent-recompilation --print-bytecode --print-bytecode-filter=tooLarge \
          --trace-opt --trace-deopt scripts/v8/cell-hot.mjs "$d/frames" "$r/$mode" > "$r/$mode-$train$v.log"
      done
    done
    ;;
  paced)
    export SCENES=embedded,gallery,feed,film,pan,pause,ad,sprite
    args=(--replay --decode --parser --shm --prefix-area)
    HZ=60 python3 scripts/v8/live.py "$d/frames" 1 --pixels --lockstep "${args[@]}" > "$r/area-pixel$v.jsonl"
    HZ=24 python3 scripts/v8/live.py "$d/frames" 4 --count-images --timeline --parser-spans "${args[@]}" | python3 scripts/v8/compact.py --prefix-area > "$r/area-paced$v.jsonl"
    ;;
  carry)
    export SCENES=embedded,gallery,feed,film,pan,pause,ad,sprite
    args=(--replay --decode --parser --shm --carry-area)
    HZ=60 python3 scripts/v8/live.py "$d/frames" 1 --pixels --lockstep "${args[@]}" > "$r/carry-pixel$v.jsonl"
    HZ=24 python3 scripts/v8/live.py "$d/frames" 4 --count-images --timeline --parser-spans "${args[@]}" | python3 scripts/v8/compact.py --prefix-area > "$r/carry-paced$v.jsonl"
    ;;
  reset)
    export SCENES=gallery,pan,pause
    args=(--replay --decode --parser --shm --reset-area)
    HZ=60 python3 scripts/v8/live.py "$d/frames" 1 --pixels --lockstep "${args[@]}" > "$r/reset-pixel$v.jsonl"
    HZ=24 python3 scripts/v8/live.py "$d/frames" 4 --count-images --timeline --parser-spans "${args[@]}" | python3 scripts/v8/compact.py --prefix-area > "$r/reset-paced$v.jsonl"
    ;;
  report) python3 scripts/v8/arm-report.py "$r" "$r/asm" --cell-proof;;
  *) exit 2;;
esac
