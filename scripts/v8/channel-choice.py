"""Compare a wider sample with retrying the other eligible colors."""
import sys,shutil,subprocess
from pathlib import Path
lab=Path(sys.argv[1])
for name in ('vote','retryColor'):
    work=lab/name
    shutil.copytree(lab/'upChannel',work,dirs_exist_ok=True)
    path=work/'lib/continue.mjs'
    code=path.read_text()
    if name=='vote':
        # Score a few extra samples on the triggering row. The score
        # only selects a channel. A tie still favors the first one.
        code=code.replace('          for(let c=0;c<3;c++){','''          let best=-1;
          for(let c=0;c<3;c++){''').replace('''              hint=c+1;
              break scan;''','''              let score=0;
              for(let x=p+1+c+3*w/8;x<p+stride;x+=3*w/8)
                score+=left[x]!==right[x];
              if(score>best){ best=score; hint=c+1; }''').replace('        }\n      }\n      const enough=', '''          if(hint) break scan;
        }
      }
      const enough=''')
        assert 'if(hint) break scan;' in code
    else:
        code=code.replace('let hint=0;', 'let hint=0, alternatives=0;').replace('''              hint=c+1;
              break scan;''','''              if(!hint) hint=c+1;
              else alternatives|=1<<c;''').replace('        }\n      }\n      const enough=', '''          if(hint) break scan;
        }
      }
      const enough=''').replace('        const n=upBound(left,right,w,h,hint);','''        let n=upBound(left,right,w,h,hint);
        // Never sum lower bounds. Two colors can describe the same cells.
        if(n<256 && alternatives) {
          for(let c=1;c<3;c++) if(alternatives&(1<<c)){
            n=Math.max(n,upBound(left,right,w,h,c+1));
            if(n>1280) break;
          }
        }''')
        assert 'if(hint) break scan;' in code
    path.write_text(code)
rev='bccdd541a8127c529a7342118592906fcee851fb'
script=lab/'extra.py'
script.write_bytes(subprocess.check_output(['git','show',rev+':scripts/v8/channel-extra.py']))
subprocess.run([sys.executable,'-B',script,lab],check=True)
extra=(lab/'channel-extra.mjs').read_text().replace("'upChannel']", "'upChannel','vote','retryColor']")
extra=extra.replace('for (const red of [false,true])','for (const red of [0,3,9])')
extra=extra.replace('[0,w/2,w-1]', '(red===3?[0,w/2,w-1]:[0,64,128,192,256,320,384,448,511])')
extra=extra.replace('assert.equal(stops.at(-1),!red);','assert.deepEqual(stops.slice(-3),[!red,red!==9,true]);')
extra=extra.replace('red?2:0','red===9?8:red?2:0')
(lab/'choice.mjs').write_text(extra)
