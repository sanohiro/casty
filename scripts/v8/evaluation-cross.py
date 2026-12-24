"""Verify the returned records and compare scenes within each replay host."""
import json
from math import ceil
from pathlib import Path
from statistics import median
import subprocess
import sys

m1 = Path('docs/v8/data/evaluation/m1')
intel = Path(sys.argv[1])
ryzen = intel/'ryzen-replay'
versions = ('24','26')

def records(path):
    return [json.loads(line) for line in path.read_text().splitlines()]

def verify(root, name, files):
    actual = subprocess.check_output([sys.executable, '-B', 'scripts/v8/evaluation-report.py', *files])
    assert actual == (root/name).read_bytes(), name

for root in (intel, intel/'repeat', ryzen):
    assert (root/'revision.txt').read_text().strip() == '55059c1e1489a66c30e5afb40ab866bf9c09ec01'
fixed = (m1/'pair/inputs.sha256').read_bytes()
assert len(fixed.splitlines()) == 168
assert fixed == (intel/'inputs.sha256').read_bytes() == (intel/'repeat/inputs.sha256').read_bytes()
matches = set((m1/'inputs.sha256').read_text().splitlines()) & set((ryzen/'scenes.sha256').read_text().splitlines())
print('Identical replay PNGs by relative path',len(matches))
verify(intel, 'summary.txt', [intel/f'{g}{v}.jsonl' for g in ('portable','onset','compare','single') for v in versions])
verify(intel/'repeat','summary.txt',[intel/f'repeat/compare{v}.jsonl' for v in versions])
for v in versions:
    assert records(intel/f'check{v}.jsonl') == records(m1/f'pair/check{v}.jsonl')
    files = [ryzen/f'{g}{v}.jsonl' for g in ('broad','costs','long','FHD','RETINA','rgb','file','planned','hybrid')]
    files.extend(ryzen/f'controls{v}/{g}.jsonl' for g in ('frames','normal'))
    verify(ryzen, f'summary{v}.txt', [*files,ryzen/f'oracle{v}.jsonl'])
    for variant in ('density','evalDensity'):
        for tier in ('normal','early'):
            path = Path(f'code{v}/{variant}-{tier}.txt')
            # The first collector collapsed all REX.W mnemonics to REX.
            restored = ''.join(f"{line.split()[0]} {line.split()[1].split('.')[0]}\n"
                               for line in (intel/'repeat'/path).read_text().splitlines())
            assert restored == (intel/path).read_text()
    for host,root in [('M1',m1),('Ryzen',ryzen)]:
        checks = [r for p in root.glob(f'check-*{v}.jsonl') for r in records(p)]
        assert len(checks)==21
        assert sum(s['outputs'] for r in checks for s in r.values() if isinstance(s,dict)) == 1104
        rows = records(root/f'broad{v}.jsonl')
        print(host,v,'scene, stops, sender ms, combined ms, p95 ms, output totals (base first)')
        for scene in sorted(set(rows[0])-{'variant','run'}):
            pair = [[r[scene] for r in rows if r['variant']==name] for name in ('base','evalDensity')]
            assert all(len(group)==3 for group in pair)
            paths = [''.join(str(e['route']) for e in r['events'] if e.get('route') in (1,2))
                     for r in pair[1]]
            stops = sum(path.count('2') for path in paths)
            if scene in ('film','pan','gallery','embedded'):
                assert paths == ['22']*3
            if scene in ('feed','pause'):
                assert paths == ['21']*3
            def mids(fn):
                return [round(median(fn(r) for r in group),1) for group in pair]
            print(scene, stops, mids(lambda r:r['cpuMs']), mids(lambda r:r['cpuMs']+r['decodeMs']),
                  mids(lambda r:sorted(r['ready'])[ceil(.95*r['outputs'])-1]),
                  [sum(r['outputs'] for r in group) for group in pair])
