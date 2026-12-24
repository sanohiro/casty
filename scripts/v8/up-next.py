"""Keep column traversal and remove only the remainder test."""
from pathlib import Path
import shutil,sys
lab=Path(sys.argv[1])
dest=lab/'nextColumn'
shutil.copytree(lab/'columns',dest,dirs_exist_ok=True)
path=dest/'lib/continue.mjs'
s=path.read_text()
assert s.count('let delta=0;')==s.count('if(y%height===0 && delta && ++cells>1280) return cells;')==1
path.write_text(s.replace('let delta=0;', 'let delta=0,next=0;').replace(
    'if(y%height===0 && delta && ++cells>1280) return cells;', '''// Only cell boundaries matter. Carry the next one through the loop.
      if(y===next){
        next+=height;
        if(delta && ++cells>1280) return cells;
      }'''))
