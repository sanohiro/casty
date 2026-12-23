"""Compare two equivalent byte accumulators in isolated and Worker calls."""
from pathlib import Path
from tempfile import TemporaryDirectory
import os
import re
import shutil
import subprocess
import sys

from arm_block import install

root = Path(__file__).resolve().parents[2]
kit = root / 'kit'
out = Path(sys.argv[1]).resolve()
out.mkdir()
node = sys.argv[2] if len(sys.argv) > 2 else 'node'
scenes = 'cadenceStill,cadenceSlow,cadenceHalf,cadenceFull'


def run(*args, **env):
    return subprocess.check_output([node, *args], text=True, cwd=kit,
                                   env={**os.environ, **env})


def listing(text, name):
    blocks = [b for b in text.split('--- Optimized code ---')
              if 'name = ' + name + '\n' in b and 'kind = TURBOFAN_JS' in b]
    if not blocks:
        raise ValueError(name)
    lines = blocks[-1].split('Source positions:')[0].splitlines()
    result = [next(line for line in lines if line.startswith('Instructions (size'))]
    for line in lines:
        match = re.match(r'^0x[\da-f]+\s+([\da-f]+)\s+[\da-f]+\s+(.+)', line)
        if match:
            op = match[2].split(';;')[0].split('(addr')[0].strip()
            result.append(match[1] + '  ' + re.sub(r'0x[\da-f]{9,}', '<address>', op))
    assert len(result) > 10
    (out / (name + '.txt')).write_text('\n'.join(result) + '\n')


with TemporaryDirectory() as tmp:
    lab = Path(tmp)
    # Keep the kit immutable. Use the same function bodies in both tests.
    variants = {'aligned': 'aligned', 'carry': 'aligned', 'four': 'fourInt', 'carryFour': 'fourInt'}
    demo = (kit / 'arm-demo.mjs').read_text()
    code = demo[:demo.index('function packedBE')]
    for name, mode in variants.items():
        dest = lab / name
        shutil.copytree(kit / 'base', dest)
        install(dest, mode)
        path = dest / 'lib/png-patch.js'
        src = path.read_text()
        if name.startswith('carry'):
            # total + 0x10100 = biased high sum + biased low sum.
            # Mask the high sum before combining to discard lane carries.
            src, count = re.subn(
                r'const hi = 0x10000 .*?;\n    sum.setUint32\((.*?), \(lo & mask\) \| \(hi & ~mask\), true\);',
                r'const total = (x + z - y + 0x10100) | 0;\n    sum.setUint32(\1, ((total - lo) & ~mask) | (lo & mask), true);', src)
            assert count == (1 if mode == 'aligned' else 5)
        src = src.replace('addBlock(', name + '(')
        path.write_text(src)
        code += src[src.index('function ' + name + '('):src.index('function compare(base')]
    harness = demo[demo.index('const n='):]
    harness = re.sub(r'const variants=.*?;', 'const variants=[' + ','.join(variants) + '];', harness)
    harness = harness.replace('fn(a,b,c,n,!!(j&1))', 'fn(b,a,c,0,0,n)')
    assert 'fn(a,b' not in harness
    script = lab / 'bench.mjs'
    script.write_text(code + harness)
    with (out / 'blocks.jsonl').open('w') as log:
        for n in ['32', '512', '4096']:
            log.write(run(script, n))
    trace = run('--no-use-osr', '--print-opt-code', script, '512')
    for name in variants:
        listing(trace, name)
    (out / 'workers.jsonl').write_text(run('roundtrip.mjs', 'cadence', 'base',
        *(lab / name for name in variants), BATCH_FRAMES='24', SCENES=scenes))
