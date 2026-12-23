"""Report startup and sustained latency within the same 96-input rotations."""
from collections import defaultdict
import json
from math import ceil
from pathlib import Path
from statistics import median
import sys


def percentile(values):
    return sorted(values)[ceil(.95 * len(values)) - 1]


def summarize(row):
    assert len(row['events']) == 96
    events = sorted((e for e in row['events'] if 'reply' in e), key=lambda e: e['reply'])
    ready = row['ready']
    assert row['outputs'] == len(events) == len(ready) and ready
    # Group by scheduled input, even when the sender dropped a frame.
    start = [t for t, e in zip(ready, events) if e['due'] < 800000]
    return dict(outputs=len(ready), first24=len(start), sender=row['cpuMs'], parser=row['decodeMs'],
                cpu=row['cpuMs'] + row['decodeMs'],
                p50=median(ready), p95=percentile(ready), first24p95=percentile(start),
                kib=row['bytes'] * .75 / 1024, inflates=row['inflates'])


def report(path):
    runs = defaultdict(dict)
    for line in path.read_text().splitlines():
        r = json.loads(line)
        group = runs[r['variant']]
        assert r['run'] not in group
        group[r['run']] = summarize(r['cycleTwo'])
    assert set(runs) == {'base', 'reuseCrop', 'two'}
    for variant, group in runs.items():
        assert set(group) == set(range(1, 7))
        values = {key: round(median(r[key] for r in group.values()), 3) for key in group[1]}
        values['minOutputs'] = min(r['outputs'] for r in group.values())
        values['fasterThanBase'] = {k: sum(row[k] < runs['base'][i][k] for i, row in group.items())
                                    for k in ('cpu', 'p50', 'p95', 'first24p95')}
        print(variant, json.dumps(values))
    complete = [i for i in runs['base'] if runs['base'][i]['outputs'] == runs['two'][i]['outputs'] == 96]
    print('Complete pairs', complete)
    if complete:
        for key in ('sender', 'parser', 'cpu', 'p50', 'p95'):
            a, b = [[runs[v][i][key] for i in complete] for v in ('base', 'two')]
            print(key, round(median(a), 3), round(median(b), 3), sum(y < x for x, y in zip(a, b)))


if __name__ == '__main__':
    for arg in sys.argv[1:]:
        print(arg)
        report(Path(arg))
