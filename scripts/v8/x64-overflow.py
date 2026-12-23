"""Change the range of high-lane intermediates in a real Worker."""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

from arm_block import install

kit = Path(__file__).resolve().parents[2] / 'kit'
out = Path(sys.argv[1]).resolve()
out.mkdir()
node = sys.argv[2] if len(sys.argv) > 2 else 'node'
env = dict(os.environ, SCENES='cadenceFull', BATCH_FRAMES='24')
high = '0x10000 + (z & ~mask) + (x & ~mask) - (y & ~mask)'
wrap = '(((0x10000 + (z & ~mask)) | 0) + (x & ~mask) | 0) - (y & ~mask) | 0'
shift = '(0x100 + ((z >>> 8) & mask) + ((x >>> 8) & mask) - ((y >>> 8) & mask)) << 8'
with TemporaryDirectory() as tmp:
    lab = Path(tmp)
    shutil.copy(kit / 'package.json', lab)
    modes = ['four', 'signed', 'wrap', 'shift']
    records = {}
    for mode in modes:
        dest = lab / mode
        shutil.copytree(kit / 'base', dest)
        install(dest, 'fourInt')
        path = dest / 'lib/png-patch.js'
        src = path.read_text()
        assert src.count(high) == 5
        if mode == 'signed':
            assert src.count('getUint32') == 15
            src = src.replace('getUint32', 'getInt32')
        if mode in ('wrap', 'shift'):
            src = src.replace(high, wrap if mode == 'wrap' else shift)
        path.write_text(src)
        if '--cold' in sys.argv:
            continue
        log = subprocess.check_output([node, '--trace-deopt-verbose', '--print-opt-code',
            '--print-opt-code-filter=addBlock', 'roundtrip.mjs', 'cadence', 'base', dest],
            cwd=kit, env=env, text=True)
        deopts = re.findall(r'bailout .*?reason: ([^)]+).*?JSFunction addBlock .*?<Code (\w+)>.*?bytecode offset (\d+)', log)
        sizes = re.findall(r'Instructions \(size = (\d+)', log)
        records[mode] = dict(deopts=deopts, sizes=sizes)
    if '--cold' in sys.argv:
        with (out / 'cold.jsonl').open('w') as log:
            flags = ['--no-maglev'] if '--no-maglev' in sys.argv else []
            subprocess.run([node, *flags, Path(__file__).with_name('x64-cold.mjs'), kit/'base',
                            *(lab/m for m in modes)], stdout=log, check=True)
        sys.exit(0)
    (out / 'trace.json').write_text(json.dumps(records, indent=2) + '\n')
    with (out / 'times.jsonl').open('w') as log:
        subprocess.run([node, 'roundtrip.mjs', 'cadence', 'base', *(lab/m for m in modes)],
            cwd=kit, env=dict(env, SCENES='cadenceFull,cadenceStill'), stdout=log, check=True)
