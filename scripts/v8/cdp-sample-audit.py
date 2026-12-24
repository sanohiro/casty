"""Audit fixed CDP inputs and sample-only records without opening a socket."""
from base64 import b64encode
from collections import Counter
import json
from pathlib import Path
from statistics import median
import sys

lab, out = map(Path, sys.argv[1:])
frames = [b64encode((lab / 'normal/film' / f'{i}.png').read_bytes()) for i in range(8)]
scenes = ('changing', 'same', 'burst', 'switch', 'tail', 'blind')


def key(data):
    n = len(data)
    assert 262144 <= n <= 2097152
    return (n, data[128:132], data[n//2:n//2+4], data[-128:-124], data[-4:])


def expected(scene):
    # Model the 32-message server cycle including the initial warmup.
    last = stored = None
    wait = 0
    counts = Counter()
    for t in range(152):
        i = t % 32
        j = i % 8
        if scene == 'same' or (scene == 'switch' and i < 16):
            j = 0
        if scene == 'burst':
            j = i // 5
        data = frames[j]
        if j and scene == 'tail':
            data = frames[0][:-8] + str(j).encode() * 8
        if j and scene == 'blind':
            data = frames[0][:2048] + str(j).encode() + frames[0][2049:]
        probe = key(data)
        if last != probe:
            stored, wait, action = None, 0, 'new'
        elif stored is not None:
            if stored == data:
                action = 'reuse'
            else:
                stored, wait, action = None, 15, 'miss'
        elif wait:
            wait -= 1
            action = 'wait'
        else:
            stored, action = data, 'copy'
        if t >= 24:
            counts[action] += 1
        last = probe
    return counts


a, b = frames[2], frames[6]
assert key(a) == key(b) and a != b
different = [i for i, (x, y) in enumerate(zip(a, b)) if x != y]
print('2/6', key(a), 'differences', len(different), 'first', different[0])
for scene in scenes:
    print(scene, dict(expected(scene)))

for v in (24, 26):
    def read(name):
        return [json.loads(line) for line in (out / f'{name}{v}.jsonl').read_text().splitlines()]

    rows = read('sample')
    assert len(rows) == 72
    assert all(r['n'] == len(r['latency']) == 128 for r in rows)
    assert read('verify') == [dict(mode='sampleData', scenario=s, verified=152) for s in scenes]
    for scene in scenes:
        groups = [[r for r in rows if r['scenario'] == scene and r['mode'] == m]
                  for m in ('base', 'sampleData')]
        assert all([r['round'] for r in g] == list(range(1, 7)) for g in groups)
        cells = []
        for f in (lambda r: sum(r['cpu'].values())/128, lambda r: r['wall']*1000/128,
                  lambda r: sorted(r['latency'])[121]*1000, lambda r: r['peak']/1024):
            x, y = [[f(r) for r in g] for g in groups]
            changes = [100*(b/a-1) for a, b in zip(x, y)]
            cells.append(f'{median(x):.1f} → {median(y):.1f} ({median(changes):+.1f}%, {sum(d<0 for d in changes)}/6)')
        print('', v, scene, *cells, '', sep='|')
