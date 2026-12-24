"""Check the saved independent pairs and replay byte totals without PNGs."""
from pathlib import Path
import json
import sys

root = Path(sys.argv[1])
assert len((root/'inputs.sha256').read_text().splitlines()) == 336

def read(name):
    return [json.loads(line) for line in (root/(name+'.jsonl')).read_text().splitlines()]

for version in ['24','26']:
    pairs = read('pairs'+version)
    sequences = read('sequences'+version)
    groups = {(r['scene'],r['filter']) for r in pairs}
    assert len(groups)==len(sequences)==14 and len(pairs)==322
    assert groups=={(r['scene'],r['filter']) for r in sequences}
    for r in pairs:
        assert 262144<=min(r['seedBytes'],r['bytes'])<=max(r['seedBytes'],r['bytes'])<=2097152
        assert r['delta']==r['bytes']-r['seedBytes']
        assert (r['route']==7)==(r['prefix'] and abs(r['delta'])>16384)
        if r['route']==7:
            assert r['trial']=='null' and r['reseed']
        assert bool(r['rects'])==(r['base']=='patch')
        assert r['saved']==(r['bytes']-sum(p['bytes'] for p in r['rects']) if r['rects'] else 0)
        assert r['extra']==(r['saved'] if r['route']==7 else 0)
    print('Node',version,'scene filter absDeltaMin absDeltaMax basePatches predictions extraBytes retainedExtraBytes')
    total = 0
    for seq in sequences:
        group = [r for r in pairs if (r['scene'],r['filter'])==(seq['scene'],seq['filter'])]
        assert [r['i'] for r in group]==list(range(1,24))
        assert seq['control']['bytes']==seq['base']['bytes']
        assert seq['extra']==seq['trial']['bytes']-seq['base']['bytes']
        total+=seq['extra']
        delta = [abs(r['delta']) for r in group]
        print(seq['scene'],seq['filter'],min(delta),max(delta),sum(bool(r['rects']) for r in group),
              sum(r['route']==7 for r in group),sum(r['extra'] for r in group),seq['extra'])
    print('Retained extra bytes',total)
    print('Independent pairs: thresholdKiB predicted missedPatches fullAtBase extraBytes')
    for k in [16,32,64,128,256,384,512,640,672,676,678,680,'tail']:
        rows = [r for r in pairs if r['route']==7 and (r['tail'] if k=='tail' else abs(r['delta'])>k*1024)]
        missed = sum(bool(r['rects']) for r in rows)
        print(k,len(rows),missed,len(rows)-missed,sum(r['saved'] for r in rows))
