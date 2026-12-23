"""Count useful and wasted comparisons separately from scheduled replay."""
import json
import sys
from pathlib import Path

def classify(pair, previous):
    left, middle, right = pair['hits']
    n = left + middle + right
    small = pair['delta'] <= pair['length'] * 0.0006
    many = small and n >= 6
    tail = small and right >= 3 and left == 0
    edge = tail or small and ((left >= 3 and middle >= 1) or n >= 10)
    assert [int(many), int(edge), int(tail)] == pair['hints']
    return dict(many=many, edge=edge, tail=tail, history=edge or (previous and many))

def summarize(rows):
    values = {}
    for row in rows:
        previous = False
        for pair in row['pairs']:
            choices = classify(pair, previous)
            previous = choices['many']
            for mode, ask in choices.items():
                counts = values.setdefault(mode,dict(found=0, wasted=0, missed=0, avoided=0))
                if pair['patch']:
                    counts['found' if ask else 'missed'] += 1
                else:
                    counts['wasted' if ask else 'avoided'] += 1
    return values

if __name__ == '__main__':
    rows = list(map(json.loads,Path(sys.argv[1]).read_text().splitlines()))
    for added in (False,True):
        subset = [r for r in rows if (r['group']=='mix') == added]
        print(json.dumps(dict(group='mix' if added else 'initial', **summarize(subset))))
