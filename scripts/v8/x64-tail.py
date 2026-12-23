"""Locate the nearest-rank p95 before and after two distinct crops are available."""
from collections import Counter
import json
from math import ceil
from pathlib import Path
from statistics import median
import sys

for path in map(Path, sys.argv[1:]):
    print(path)
    data = [json.loads(line) for line in path.read_text().splitlines()]
    for variant in ('base', 'reuseCrop', 'two'):
        rows = [r['cycleTwo'] for r in data if r['variant'] == variant]
        assert len(rows) == 6
        length = len(rows[0]['events'])
        assert length in (24,96)
        for start in (0, 3):
            positions, times = [], []
            for row in rows:
                ready = row['ready']
                assert len(ready) == row['outputs'] == len(row['events']) == length
                order = sorted(range(start, len(ready)), key=ready.__getitem__)
                index = order[ceil(.95 * len(order))-1]
                positions.append(index)
                times.append(ready[index])
            print(variant, 'from index', start, 'median p95 ms', round(median(times), 3),
                  'frame indices', dict(Counter(positions)))
