"""Summarize the four independent process rotations and their paired contrasts."""
import json
import sys
from pathlib import Path
from statistics import median

root = Path(sys.argv[1])
methods = ['evalDensity', 'release', 'poolSeed', 'combinedRelease']

def read(name):
    return [json.loads(line) for line in (root / (name + '.jsonl')).read_text().splitlines()]

def ms(r):
    return r['cpuMs'] / 46

def peak(r):
    return r['peakKiB'] / 1024

def elapsed(r):
    return r['elapsed'] / 46

def p95(r):
    return sorted(r['times'])[43]

def pct(xs, ys):
    changes = [100 * (x / y - 1) for x, y in zip(xs, ys)]
    return f'{median(changes):+.1f}%({sum(x < 0 for x in changes)}/4)'

for v in ['24', '26']:
    rows = read('factor' + v)
    checks = read('factor-check' + v)
    assert len(rows) == 96 and len(checks) == 8
    assert sum(r['pairs'] for r in checks[:-1]) == 161
    assert checks[-1] == dict(rejected=4, detached=2, retained=True, blocked=True)
    assert [r['queued'] for r in read('factor-queue' + v)] == [9] * 11
    audit = read('verify' + v)
    assert len(audit) == 6
    print('Node', v, 'D R P C | R/D P/D C/D C/P C/R (% and number lower) | C-P-R+D median [min,max]')
    for scene in ['allRows', 'after14', 'topOnly']:
        for load in ['idle', 'rare']:
            assert dict(scene=scene, load=load, seeds=46 if load=='idle' else 2,
                        patches=46 if scene=='topOnly' else 0, checked=54) in audit
            selected = [r for r in rows if (r['scene'], r['load']) == (scene, load)]
            assert [(r['round'], r['method']) for r in selected] == [
                (i+1, methods[(i+j)%4]) for i in range(4) for j in range(4)]
            assert all(len(r['times']) == 46 and not r['reads'] for r in selected)
            print(scene, load)
            for name, metric in [('CPU ms', ms), ('wall ms', elapsed), ('RSS MiB', peak), ('reply p95 ms', p95)]:
                groups = [[metric(r) for r in selected if r['method']==m] for m in methods]
                d, r, p, c = groups
                diff = [w-z-y+x for x,y,z,w in zip(*groups)]
                print(name, *(f'{median(g):.3f}' for g in groups), '|',
                      pct(r,d), pct(p,d), pct(c,d), pct(c,p), pct(c,r), '|',
                      f'{median(diff):+.3f} [{min(diff):+.3f},{max(diff):+.3f}]')
