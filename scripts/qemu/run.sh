#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "${BCON_DIR:-$root/../bcon}"
if [[ -f work/qemu/env ]]; then source work/qemu/env; fi
if [[ ! -f work/qemu/apps.qcow2 ]]; then
    echo "Prepare bcon first with tests/automation/qemu/test --only casty" >&2
    exit 1
fi
cargo build --locked --release --target-dir target
export PYTHONPATH="$PWD/tests/automation/qemu"
exec python3 -Bu "$root/scripts/qemu/bcon.py" "$@"
