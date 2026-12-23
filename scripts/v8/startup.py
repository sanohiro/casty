"""Compare cold starts without dropping unsent initial inputs from the clock."""
import json
import sys
from pathlib import Path
from statistics import median

def first_reply(events):
    return min(e['reply'] for e in events if 'reply' in e)/1000

def compare(path):
    by_scene={}
    for line in path.read_text().splitlines():
        row=json.loads(line)
        variant,run=row.pop('variant'),row.pop('run')
        for name,r in row.items():
            events=r['events']
            assert sum('reply' in e for e in events)==len(r['ready'])==r['outputs']
            methods=by_scene.setdefault(name,{})
            series=methods.setdefault(variant,[])
            assert run==len(series)+1
            series.append(dict(first=first_reply(events),p50=median(r['ready']),
                               sent=r['outputs'],inflates=r['inflates'],
                               cpu=r['cpuMs']+r['decodeMs'],MiB=r['bytes']*.75/1048576,
                               posted='post' in events[0],lost='reply' not in events[0]))
    for scene,methods in by_scene.items():
        base=methods['borrow' if 'borrow' in methods else 'indexed']
        for mode,values in methods.items():
            assert len(base)==len(values)
            report=dict(source=path.stem,scene=scene,variant=mode,runs=len(base))
            for key in values[0]:
                column=[v[key] for v in values]
                report[key]=sum(column) if key in ('posted','lost') else round(median(column),3)
            if values is not base:
                report['wins']=sum(a['first']>b['first'] for a,b in zip(base,values))
                report['pairedMs']=round(median(a['first']-b['first'] for a,b in zip(base,values)),3)
            yield report

if __name__=='__main__':
    for file in sys.argv[1:]:
        for result in compare(Path(file)):
            print(json.dumps(result))
