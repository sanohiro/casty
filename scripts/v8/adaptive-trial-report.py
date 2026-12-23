"""Validate replay pairs and summarize the adaptive trial on either CPU."""
import json
from pathlib import Path
from statistics import median
import sys

sys.dont_write_bytecode = True
from suite import compare


def rows(path):
    return [json.loads(line) for line in path.read_text().splitlines()]


def worker(folder):
    samples = rows(folder/'worker.jsonl')
    assert len({r['scene'] for r in samples}) == len(samples) == 6
    for row in samples:
        base, single, trial = row['samples']
        assert len(base) == len(single) == len(trial) == 8
        change = median(100 * (b/a - 1) for a, b in zip(base, trial))
        wins = sum(b < a for a, b in zip(base, trial))
        print(row['scene'], 'Worker ms', *[round(median(a), 3) for a in row['samples']],
              f'{change:+.1f}% {wins}/8')
    if not (folder/'pixels.jsonl').exists():
        return
    a, b = rows(folder/'pixels.jsonl')
    assert [a['variant'], b['variant']] == ['base', 'adaptiveCrops']
    for row in samples:
        scene = row['scene']
        assert a[scene]['outputs'] == b[scene]['outputs'] == 24
        assert a[scene]['bytes'] == b[scene]['bytes']
    assert b['cycleTwo']['hits'] > 0 and b['cadenceStill']['hits'] > 0


def paced(paths, rounds, count):
    report = compare(paths)
    assert report['rotations'] == rounds
    for name in ('base', 'adaptiveCrops'):
        group = report['methods'][name]
        assert len(group['scenes']) == count
        print(name, group['totals'])
        print('outputs by run', [r['outputs'] for r in group['runs'].values()])
    for scene, first in report['methods']['base']['scenes'].items():
        last = report['methods']['adaptiveCrops']['scenes'][scene]
        print(scene, ' '.join(f'{k} {first[k]}→{last[k]}' for k in ('cpu','p50','p95')),
              'CPU wins', last['wins']['cpu'])


for folder in map(Path, sys.argv[1:]):
    print(folder)
    worker(folder)
    if (folder/'paced.jsonl').exists():
        paced([folder/'paced.jsonl'], 4, 6)
    if (folder/'frames.jsonl').exists():
        paced([folder/'frames.jsonl', folder/'holdout.jsonl'], 2, 21)
