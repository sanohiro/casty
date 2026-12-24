"""Summarize the extra three-way runs using paired changes within each order."""
from pathlib import Path
from statistics import median
import json
import sys

root = Path(sys.argv[1])
for period in (1, 3, 4, 5):
    folder = root / f'period{period}'
    for v in (24, 26):
        if v == 26:
            assert (folder / 'check24.json').read_bytes() == (folder / 'check26.json').read_bytes()
        groups = [list(map(json.loads, (folder / f'{m}{v}.jsonl').read_text().splitlines()))
                  for m in ('base', 'four', 'packed')]
        assert all(len(g) == 6 and all(r['counts'] == 240 for r in g) for g in groups)
        cells = []
        for measure in (lambda r: sum(r['cpu'].values()) / 1000, lambda r: r['wall']):
            a, b, c = [[measure(r) for r in group] for group in groups]
            cells.append(f'{median(a):.1f}')
            for values in (b, c):
                changes = [100*(y/x-1) for x, y in zip(a, values)]
                cells.append(f'{median(values):.1f} ({median(changes):+.1f}%, {sum(d<0 for d in changes)}/6)')
        print('', period, v, *cells, '', sep='|')
