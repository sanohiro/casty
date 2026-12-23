#!/bin/bash
set -eu
lab=$1
v=$(node -p 'process.versions.node.split(".")[0]')
check() {
  env "$2=1" SCENES="$3" HZ=60 python3 -B scripts/v8/live.py "$lab/corpus/$2" 1 \
    --replay --timeline --shm --parser --decode --pixels --lockstep "$4" > "$lab/check-$1$v.jsonl"
}
check rgb normal film,hud --eval-rgb
check main normal film,hud,ad --evaluation
check crop normal ad,ads --eval-crops
check high FHD film,mini --eval-large
check retina RETINA film,mini --eval-large
