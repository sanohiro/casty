"""Summarize paired timing, sampling intervals and the last V8 listings."""
import json
from pathlib import Path
from statistics import median
import sys

scenes = ['cadenceStill', 'cycleTwo', 'cycleThree', 'cycleFour', 'switch', 'cadenceFull']


def pair(reference, trial):
    assert len(reference) == len(trial) == 8 and min(reference + trial) > 0
    changes = [100*(b/a-1) for a,b in zip(reference,trial)]
    return f'{median(changes):+.1f}% {sum(x<0 for x in changes)}/8'


def samples(folder):
    data = [json.loads(line) for line in (folder/'worker.jsonl').read_text().splitlines()]
    assert len(data) == len(scenes) and {r['scene'] for r in data} == set(scenes)
    return {r['scene']: r['samples'] for r in data}


def profiles(folder):
    for mode in ['base','trial']:
        rows = (folder/f'{mode}.jsonl').read_text().splitlines()
        assert len(rows) == 2
        for row in map(json.loads,rows):
            profile = json.loads((folder/mode/(row['scene']+'.cpuprofile')).read_text())
            delta = profile['timeDeltas']
            assert len(delta) == len(profile['samples']) == row['samples'] and row['count'] == 69
            print(mode, row['scene'], 'inflate/deflate/total', row['inflate'], row['deflate'],
                  row['samples'], 'interval median/max us', median(delta), max(delta))


for folder in map(Path,sys.argv[1:]):
    print(folder, 'base / single / adaptive ms, change vs base, change vs single')
    data = samples(folder)
    for scene in scenes:
        base,single,trial = data[scene]
        print(scene, *(f'{median(a):.3f}' for a in data[scene]), pair(base,trial), pair(single,trial))
    if (folder/'base.jsonl').exists():
        profiles(folder)
    if (folder/'code').exists():
        for mode in ['normal','early']:
            code = json.loads((folder/'code'/f'{mode}.json').read_text())
            print(mode, 'deopts', code['deopts'])
            for name in ['crop','lookupCrop']:
                blocks = [b for b in code['blocks'] if b['name'] == name]
                if blocks:
                    assert (folder/'code'/f'{mode}-{name}.txt').stat().st_size > 0
                    print(name, [(b['tier'], b['bytes']) for b in blocks], 'last inline', blocks[-1]['inline'])
