"""Build independent Worker variants for the ARM64 accumulator experiment."""
from pathlib import Path
import subprocess
import sys

here=Path(__file__).resolve().parent
def install(dest,mode):
    if mode=='scalar':return
    subprocess.run(['git','apply',str(here/'dense.patch')],cwd=dest,check=True)
    path=dest/'lib/png-patch.js'
    src=path.read_text()
    start,end=src.index('function addBlock('),src.index('function compare(base')
    fn=src[start:end]
    units={'double':2,'triple':3,'four':4,'eight':8,'fourInt':4,'doubleInt':2,'eightInt':8,'sixteenInt':16,'thirtyTwoInt':32}
    admission=mode
    if mode in ('wholeBlock','afterEight','afterBytes','rowFirst'):
        mode='sixteenInt'
    tails={'mediumInt':(64,16),'largeInt':(128,32),'stairInt':(128,32,8)}
    units.update({name:steps[0]//4 for name,steps in tails.items()})
    if mode!='dense':
        fn=fn.replace('getUint32(start + i)','getUint32(start + i, true)').replace('getUint32(i)','getUint32(i, true)')
        fn=fn.replace('<< 8));','<< 8), true);')
        assert fn.count(', true)')==4
    if mode in ('bias','aligned') or mode in units:
        # A borrow above the highest retained byte is discarded by the mask.
        fn=fn.replace('0x01000100','0x100')
    if mode=='aligned' or mode in units:
        a,b=fn.index('    const hi'),fn.index('\n  }')
        fn=fn[:a]+'''    const hi = 0x10000 + (z & ~mask) + (x & ~mask) - (y & ~mask);
    sum.setUint32(i, (lo & mask) | (hi & ~mask), true);'''+fn[b:]
    if mode in units:
        a,b=fn.index('  for (; i + 4'),fn.index('  for (; i < b;')
        body=fn[fn.index('    const x'):fn.index('\n  }')]
        step=units[mode]*4
        chunks=[]
        for off in range(0,step,4):
            i=f'i + {off}' if off else 'i'
            pos='start + '+i
            if mode.endswith('Int'):
                pos='('+pos+') | 0'
                i='('+i+') | 0'
            chunk=body.replace('start + i',pos).replace('Uint32(i,','Uint32('+i+',')
            chunks.append('    {\n'+chunk+'\n    }')
        parts=[]
        for width in tails.get(mode,(step,)):
            parts.append(f'  for (; i + {width} <= b; i += {width}) {{\n'+'\n'.join(chunks[:width//4])+'\n  }\n')
        fn=fn[:a]+''.join(parts)+fn[a:]
    text=src[:start]+fn+src[end:]
    if admission!=mode:
        # The first small spans use the scalar loop. Reuse the views only
        # within this call. A group qualifies by measured work, never time.
        condition={
            'wholeBlock': 'b - a === 512',
            'afterEight': 'b - a >= 128 && (views || (b - a === 512 && ++work >= 8))',
            'afterBytes': 'b - a >= 128 && (views || (work += b-a) >= 8192)',
            'rowFirst': 'b - a >= 128 && (views || right - left >= 1024)',
        }[admission]
        assert text.count('if (b - a >= 128)')==1
        text=text.replace('if (b - a >= 128)', 'if ('+condition+')')
        if 'work' in condition:
            text=text.replace('let delta, views;', 'let delta, views, work=0;')
    path.write_text(text)

if __name__=='__main__':
    root=Path(sys.argv[1]).resolve()
    archive=subprocess.check_output(['git','archive','b0774960215e2ded4a014acd49fe7033bfb70cd4','lib','package.json'],cwd=here.parents[1])
    for mode in ('scalar','dense','little','bias','aligned','double','triple','four','eight','fourInt','doubleInt','eightInt','sixteenInt','thirtyTwoInt','mediumInt','largeInt','stairInt','wholeBlock','afterEight','afterBytes','rowFirst'):
        dest=root/mode
        dest.mkdir(parents=True,exist_ok=True)
        subprocess.run(['tar','xf','-'],cwd=dest,input=archive,check=True)
        install(dest,mode)
