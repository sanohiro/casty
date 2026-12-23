"""Compare complete replay rotations. Expose per-scene losses as well as totals."""
import json
import math
import sys
from pathlib import Path
from statistics import median

def stats(scene):
    ready = sorted(scene['ready'])
    assert len(ready) == scene['outputs'] and ready
    return dict(outputs=len(ready), patches=scene['patches'], inflates=scene['inflates'],
                sender=scene['cpuMs'], parser=scene['decodeMs'], cpu=scene['cpuMs']+scene['decodeMs'],
                kib=scene['bytes']*0.75/1024, p50=median(ready), p95=ready[math.ceil(len(ready)*.95)-1])

def middle(runs):
    return {k:round(median(row[k] for row in runs),3) for k in runs[0]}

def compare(paths):
    groups = {}
    for path in paths:
        for line in Path(path).read_text().splitlines():
            row = json.loads(line)
            variant, run = row.pop('variant'), row.pop('run')
            dest = groups.setdefault(variant,{}).setdefault(run,{})
            assert not (dest.keys() & row.keys()), 'repeated scene'
            dest.update({name:stats(scene) for name,scene in row.items()})
    reference = groups['base' if 'base' in groups else 'indexed']
    names = sorted(reference[1])
    report = {}
    for variant, runs in groups.items():
        assert runs.keys() == reference.keys()
        assert all(sorted(scenes)==names for scenes in runs.values())
        # For each rotation sum resources, average the per-scene percentiles.
        totals = []
        for scenes in runs.values():
            totals.append({k:sum(item[k] for item in scenes.values()) /
                          (len(names) if k in ('p50','p95') else 1)
                          for k in scenes[names[0]]})
        report[variant] = dict(totals=middle(totals),scenes={},
                               runs={i:{k:round(v,3) for k,v in r.items()}
                                     for i,r in zip(runs,totals)})
        for name in names:
            rows=[scenes[name] for scenes in runs.values()]
            entry=middle(rows)
            entry['wins'] = {k:sum(runs[i][name][k]<reference[i][name][k] for i in runs)
                             for k in ['cpu','kib','p50','p95']}
            report[variant]['scenes'][name]=entry
        report[variant]['meanSceneMedians'] = {
            k:round(sum(s[k] for s in report[variant]['scenes'].values())/len(names),3)
            for k in ['p50','p95']}
    return dict(rotations=len(reference),methods=report)

if __name__=='__main__':
    print(json.dumps(compare(sys.argv[1:]),indent=2))
