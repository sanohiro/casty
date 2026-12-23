"""Report paired medians and attribute Worker sample intervals by stack."""
from pathlib import Path
from statistics import median
import json
import sys


def pair(label, a, b):
    changes = [100 * (y / x - 1) for x, y in zip(a, b, strict=True)]
    print(f'{label:32} {median(a):7.3f} {median(b):7.3f} {median(changes):+6.1f}% '
          f'{sum(d < 0 for d in changes)}/{len(changes)}')


def profile(path):
    p = json.loads(path.read_text())
    names = {n['id']: n['callFrame']['functionName'] for n in p['nodes']}
    parent = {i: n['id'] for n in p['nodes'] for i in n.get('children', [])}
    times = dict(inflate=0, deflate=0, compare=0, other=0)
    for i, delta in zip(p['samples'], p['timeDeltas'], strict=True):
        stack = set()
        while i:
            stack.add(names[i])
            i = parent.get(i)
        if 'processChunkSync' in stack:
            group = 'inflate' if 'decode' in stack else 'deflate'
        else:
            group = 'compare' if 'compare' in stack else 'other'
        times[group] += delta
    print(path.parent.name, path.stem, 'median/max us', median(p['timeDeltas']),
          max(p['timeDeltas']), 'ms', {k: round(v / 1000, 1) for k, v in times.items()})


for folder in map(Path, sys.argv[1:]):
    print(folder)
    for path in sorted(folder.glob('*/*.cpuprofile')):
        profile(path)
    if (folder / 'blocks.jsonl').exists():
        rows = [json.loads(line) for line in (folder / 'blocks.jsonl').read_text().splitlines()]
        for n in (32, 512, 4096):
            def samples(fn):
                return [r['ms'] for r in rows if r['n'] == n and r['fn'] == fn]
            for a, b in [('aligned', 'carry'), ('four', 'carryFour'), ('aligned', 'four')]:
                pair(f'{n} {a}→{b}', samples(a), samples(b))
    if (folder / 'workers.jsonl').exists():
        for line in (folder / 'workers.jsonl').read_text().splitlines():
            row = json.loads(line)
            base, aligned, carry, four, trial = row['samples']
            pair(row['scene'] + ' aligned→carry', aligned, carry)
            pair(row['scene'] + ' four→carryFour', four, trial)
            pair(row['scene'] + ' base→carryFour', base, trial)
    if (folder / 'cache.jsonl').exists():
        modes = json.loads((folder / 'modes.json').read_text())
        for line in (folder / 'cache.jsonl').read_text().splitlines():
            row = json.loads(line)
            for name, trial in zip(modes, row['samples'], strict=True):
                if name != 'reuseCrop':
                    pair(row['scene'] + ' reuse→' + name, row['samples'][1], trial)
    if (folder / 'times.jsonl').exists():
        for line in (folder / 'times.jsonl').read_text().splitlines():
            row = json.loads(line)
            for i, name in enumerate(['base', 'four', 'signed', 'wrap', 'shift']):
                if i != 1:
                    pair(row['scene'] + ' four→' + name, row['samples'][1], row['samples'][i])
    if (folder / 'cold.jsonl').exists():
        rows = [json.loads(line) for line in (folder / 'cold.jsonl').read_text().splitlines()]
        for count in (1, 6):
            def cold(i):
                return [r['ms'][count-1] for r in rows if r['index'] == i]
            for i, name in enumerate(['base', 'four', 'signed', 'wrap', 'shift']):
                if i != 1:
                    pair(f'{count} four→{name}', cold(1), cold(i))
    if (folder / 'cycles.jsonl').exists():
        for line in (folder / 'cycles.jsonl').read_text().splitlines():
            row = json.loads(line)
            base, single, two, large = row['samples']
            pair(row['scene'] + ' single→two', single, two)
            pair(row['scene'] + ' single→large', single, large)
            pair(row['scene'] + ' base→large', base, large)
    if (folder / 'predict.jsonl').exists():
        for line in (folder / 'predict.jsonl').read_text().splitlines():
            row = json.loads(line)
            base, single, two, predict = row['samples']
            pair(row['scene'] + ' two→predict', two, predict)
            pair(row['scene'] + ' single→predict', single, predict)
        for line in (folder / 'held.jsonl').read_text().splitlines():
            row = json.loads(line)
            for name, records in zip(('two', 'predict'), zip(*row['stats']), strict=True):
                sizes = [r['held'] for r in records]
                print(row['scene'], name, 'hits', sum(r['hits'] for r in records),
                      'mean/peak bytes', round(sum(sizes)/len(sizes)), max(sizes))
