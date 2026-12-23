"""Balance process position and the preceding treatment over four rotations."""
from pathlib import Path
import subprocess
import sys

script = Path(__file__).with_name('parser-replay.mjs')
groups = [('fixedA','base','adaptiveCrops','fixedB'), ('fixedA','fixedLate','fixedLate3','fixedLate5')]
for modes in groups[int(sys.argv[2]):int(sys.argv[2])+1]:
    for run, order in enumerate(('0123','1302','2031','3210'), 1):
        for i in order:
            subprocess.run(['node', script, sys.argv[1], modes[int(i)], str(run)], check=True)
