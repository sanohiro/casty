"""Inspect the adaptive Worker in isolation, outside the timing runs."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parents[2]
out = Path(sys.argv[1]).resolve()
out.mkdir()
order = json.loads((root/'docs/v8/data/cross/m1-predict-24/inputs.json').read_text())
names = ('lookupCrop', 'crop', 'copyBytes', 'compare')


def normalize(code):
    # ARM64 may materialize an address with several 16-bit immediates.
    result = []
    for line in code:
        if 'constant pool begin' in line:
            break
        result.append(line)
        high = re.search(r'  movk (x\d+), .*lsl #(?:32|48)$', line)
        if high:
            for i in range(len(result)-1, -1, -1):
                if not re.search(r'  mov[zk] ' + high[1] + ',', result[i]):
                    break
                result[i] = re.sub(r'#0x[0-9a-f]+', '<immediate>', result[i])
                if '  movz ' in result[i]:
                    break
    return '\n'.join(result)+'\n'


def save(log, mode):
    blocks = []
    for chunk in log.split('--- Raw source ---'):
        source, marker, part = chunk.partition('--- Optimized code ---')
        if not marker:
            continue
        header, _, rest = part.partition('Source positions:')
        match = re.search(r'^name = (\w+)$', header, re.M)
        if not match or match[1] not in names:
            continue
        name = match[1]
        if name == 'compare' and 'slowFull' not in source:
            # Buffer.compare also appears in the Worker process.
            continue
        inline = rest.partition('Inlined functions')[2].partition('Deoptimization Input Data')[0]
        size = int(re.search(r'Instructions \(size = (\d+)', header)[1])
        code = []
        for line in header.splitlines():
            ins = re.match(r'^0x[\da-f]+\s+([\da-f]+)\s+[\da-f]+\s+(.+)', line)
            if ins:
                op = ins[2].split(';;')[0].split('(addr')[0].strip()
                if op:
                    code.append(ins[1] + '  ' + re.sub(r'0x[\da-f]{9,}', '<address>', op))
        blocks.append(dict(name=name, tier=re.search(r'kind = (\w+)', header)[1],
                           bytes=size, inline=re.findall(r'<SharedFunctionInfo ([^>]+)>', inline)))
        if name in ('crop','lookupCrop') and code:
            (out/f'{mode}-{name}.txt').write_text(normalize(code))
    exits = re.findall(r'bailout .*?reason: ([^)]+).*?JSFunction (lookupCrop|crop|copyBytes) .*?<Code (\w+)>', log)
    (out/f'{mode}.json').write_text(json.dumps(dict(blocks=blocks, deopts=exits), indent=2)+'\n')


with tempfile.TemporaryDirectory() as tmp:
    for scene, (source, indices) in order.items():
        folder = Path(tmp)/scene
        folder.mkdir()
        for i, index in enumerate(indices):
            (folder/f'{i}.png').symlink_to(root/'kit/cadence'/source/f'{index}.png')
    for mode, flags in [('normal', []), ('early', ['--no-maglev','--no-concurrent-recompilation',
                                                  '--invocation-count-for-turbofan=100'])]:
        log = subprocess.check_output(['node', *flags, '--trace-deopt', '--print-opt-code',
            'kit/roundtrip.mjs', tmp, sys.argv[2] if len(sys.argv) > 2 else '.'], cwd=root, text=True,
            env=dict(os.environ, SCENES=','.join(order), BATCH_FRAMES='24'))
        save(log, mode)
