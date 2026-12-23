#!/usr/bin/env bash
# Run from the repository root once per Node version on the same inputs.
set -euo pipefail
d=$(cd "$1" && pwd)
v=$(node -p 'process.versions.node.split(".")[0]')
[[ $(node -p process.arch) == arm64 ]]
r="$d/arm-build"
dir="$d/arm-block"
export SCENES=
case "$2" in
  build)
    python3 scripts/v8/restart.py "$r"
    python3 scripts/v8/arm_block.py "$dir"
    ;;
  code)
    flags=(--no-concurrent-recompilation --print-opt-code)
    for mode in separateLoop lowBits matchMask uintIndex tableMask tableOnly slotReturn arrayReturn earlyReturn; do
      node "${flags[@]}" --print-opt-code-filter=scanSymbols --trace-deopt \
        scripts/v8/arm-capture.mjs "$d/sweep" "$r/$mode" > "$d/$mode-$v.asm"
    done
    for mode in dense little bias aligned double; do
      node "${flags[@]}" --print-opt-code-filter=addBlock \
        scripts/v8/block-density.mjs "$dir/$mode" > "$d/$mode-$v.asm"
    done
    for mode in tableMask slotReturn arrayReturn earlyReturn; do
      node --print-bytecode --print-bytecode-filter=scanSymbols \
        scripts/v8/arm-capture.mjs "$d/sweep" "$r/$mode" > "$d/ret-$mode-$v.bc"
    done
    for mode in scalar dense aligned double separateLoop tableMask uintIndex; do
      case "$mode" in
        scalar|dense|aligned|double) src=frames; scene=feed; scenes=feed,embedded,sprite; build=$dir; batch=8;;
        *) src=sweep; scene=sweepDown; scenes=sweepDown,sweepUp; build=$r; batch=4;;
      esac
      SCENES=$scene BATCH_FRAMES=8 node --trace-turbo-inlining --trace-deopt --print-opt-code --trace-opt \
        scripts/v8/roundtrip.mjs "$d/$src" "$build/$mode" > "$d/worker-code-$mode-$v.log"
      out="$d/asm-prof-$mode$v"
      SCENES=$scenes PROFILE_BATCH=$batch PROFILE_WORKER="$build/$mode/lib/png-patch.js" \
        node scripts/v8/profile-scenes.mjs "$d/$src" "$out" > "$out.jsonl"
    done
    for i in 1 2 3; do
      SCENES=sweepDown BATCH_FRAMES=8 node --trace-opt --trace-deopt --trace-file-names \
        scripts/v8/roundtrip.mjs "$d/sweep" "$r"/{tableMask,slotReturn,arrayReturn,earlyReturn} > "$d/ret$v-$i.log"
      python3 scripts/v8/jit-summary.py < "$d/ret$v-$i.log" > "$d/ret$v-$i.jsonl"
    done
    ;;
  time)
    node scripts/v8/check-arm-block.mjs "$dir" > "$d/block-check$v.jsonl"
    modes=("$dir"/{dense,little,bias,aligned,double})
    for i in 1 2 3; do
      node scripts/v8/block-density.mjs "${modes[@]}" > "$d/block-hot$v-$i.jsonl"
      node scripts/v8/compare-loop.mjs "$d/frames" "$dir/scalar" "${modes[@]}" > "$d/block-loop$v-$i.jsonl"
    done
    node scripts/v8/roundtrip.mjs "$d/frames" "$dir/scalar" "${modes[@]}" > "$d/block-worker$v.jsonl"
    for label in arm return; do
      if [[ $label == arm ]]; then
        modes=("$r"/{separateLoop,lowBits,matchMask,uintIndex,tableMask,tableOnly})
        flag=ARM_INDEX
      else
        modes=("$r"/{tableMask,slotReturn,arrayReturn,earlyReturn})
        flag=ARM_RETURN
      fi
      env "$flag=1" node scripts/v8/check-loop.mjs "$r" "$d/frames" "$d/holdout" "$d/sweep" > "$d/$label-index$v.jsonl"
      for n in 4 24; do
        SCENES=sweepDown,sweepUp,sweepHop BATCH_FRAMES=$n node scripts/v8/roundtrip.mjs "$d/sweep" "${modes[@]}" > "$d/$label-worker$v-$n.jsonl"
      done
    done
    ;;
  replay)
    args=(--replay --decode --parser --shm)
    export SCENES=embedded,platform,animation,gallery,sprite,ad,hud,feed
    HZ=60 python3 scripts/v8/live.py "$d/frames" 1 --arm-block --pixels --lockstep "${args[@]}" > "$d/block-pixel$v.jsonl"
    args+=(--count-images --timeline --parser-spans)
    HZ=24 python3 scripts/v8/live.py "$d/frames" 4 --arm-block "${args[@]}" | python3 scripts/v8/compact.py > "$d/block-replay$v.jsonl"
    export SCENES=sweepDown,sweepUp,sweepHop
    HZ=24 python3 scripts/v8/live.py "$d/sweep" 6 --arm-index "${args[@]}" | python3 scripts/v8/compact.py > "$d/arm-replay$v.jsonl"
    ;;
  *) exit 2;;
esac
