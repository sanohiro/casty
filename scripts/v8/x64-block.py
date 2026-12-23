"""Compare two equivalent byte accumulators in isolated and Worker calls."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json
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
    if '--worker' in sys.argv:
        # Exercise all byte tails and nonzero start offsets outside timing.
        test = lab / 'check.mjs'
        test.write_text(code + """
const a = new Uint8Array(552), b = new Uint8Array(552);
for (let i=0; i<a.length; i++) {
  a[i] = [0,255,1,254,128,0,255][i%7];
  b[i] = [255,0,254,1,128][i%5];
}
for (const fn of [aligned,carry,four,carryFour]) {
  const bytes = new Uint8Array(536).fill(255), ref = bytes.slice();
  for (let n=0; n<=512; n++) {
    const start = n%13, left = n%17;
    fn(new DataView(b.buffer),new DataView(a.buffer),new DataView(bytes.buffer),start,left,left+n);
    for (let i=left; i<left+n; i++) ref[i] += a[start+i]-b[start+i];
    assert.deepEqual(bytes,ref);
  }
}
""")
        run(test)
        records = {}
        for name in variants:
            trace = run('--print-opt-code', '--trace-deopt', 'roundtrip.mjs',
                        'cadence', 'base', lab / name, BATCH_FRAMES='24',
                        SCENES='cadenceFull,cadenceStill')
            events = []
            for block in trace.split('--- Raw source ---'):
                if '--- Optimized code ---' not in block:
                    continue
                source, body = block.split('--- Optimized code ---', 1)
                if f'name = {name}\n' in body:
                    fn = name
                elif 'name = compare\n' in body and 'slowFull' in source:
                    fn = 'compare'
                else:
                    continue
                events.append(dict(fn=fn, tier=re.search(r'kind = (\w+)', body)[1],
                    size=int(re.search(r'Instructions \(size = (\d+)', body)[1]),
                    inline=f'<SharedFunctionInfo {name}>' in body.split('Inlined functions')[-1].split('Deoptimization Input Data')[0]))
            if any(e['fn'] == name and e['tier'] == 'TURBOFAN_JS' for e in events):
                listing(trace, name)
            reasons = re.findall(r'bailout .*?reason: ([^)]+).*?JSFunction (' + name + r'|compare) ', trace)
            records[name] = dict(code=events, deopts=reasons)
        (out / 'callers.json').write_text(json.dumps(records, indent=2) + '\n')
        sys.exit(0)
    with (out / 'blocks.jsonl').open('w') as log:
        for n in ['32', '512', '4096']:
            log.write(run(script, n))
    trace = run('--no-use-osr', '--print-opt-code', script, '512')
    for name in variants:
        listing(trace, name)
    (out / 'workers.jsonl').write_text(run('roundtrip.mjs', 'cadence', 'base',
        *(lab / name for name in variants), BATCH_FRAMES='24', SCENES=scenes))
