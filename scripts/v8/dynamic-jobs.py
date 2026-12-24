"""One isolated sender process per variant with alternating order."""
import sys,json
from pathlib import Path
lab=Path(sys.argv[1])
jobs=[]
for i in range(4):
    for node in sys.argv[2:]:
        scenes=['bands5','bands11','bands1']
        scenes=scenes[i%3:]+scenes[:i%3]
        for mode in (['base','trial'] if i%2==0 else ['trial','base']):
            jobs.append([node,mode,str(i+1),*scenes])
(lab/'jobs.json').write_text(json.dumps(jobs))
