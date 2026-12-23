"""Insert elapsed-time meters in an independent copy of a Worker."""
from pathlib import Path
import subprocess,sys,shutil,tempfile,os

here=Path(__file__).resolve().parent
root=Path(sys.argv[1]).resolve()
scene=sys.argv[2]
with tempfile.TemporaryDirectory() as tmp:
    target=Path(tmp)/'worker'
    mode=os.environ.get('STUDY_WORKER','columnFour')
    shutil.copytree(root/'sum/build'/mode,target)
    scopes=['compare','inflateSync']
    if os.environ.get('CROP_SCOPES'):
        scopes+=['crop','deflateSync','prefix','splitColumns','broadChange']
    for file,names in [('png-patch.js',scopes),('restart.mjs',['inflateSync']),('prefix-sum.mjs',['grouped'])]:
        path=target/'lib'/file
        if not path.exists():continue
        code=path.read_text()
        for fn in names:
            marker=fn+'('
            if fn=='inflateSync':
                code=code.replace('inflateSync }','inflateSync as measuredInflate }').replace('inflateSync, deflateSync','inflateSync as measuredInflate, deflateSync')
                original='measuredInflate'
            elif fn=='deflateSync':
                original='measuredDeflate'
                code=code.replace('deflateSync }','deflateSync as measuredDeflate }')
            else:
                original='inner'+fn
                assert code.count('function '+marker)==1
                code=code.replace('function '+marker,'function '+original+'(')
            prefix='export ' if fn=='grouped' else ''
            code+=f'''
{prefix}function {fn}(...args) {{
  const t=performance.now();
  try {{return {original}(...args);}}
  finally {{
    const counter=globalThis.cost.{fn}??={{n:0,us:0}};
    counter.us+=(performance.now()-t)*1000;
    counter.n++;
  }}
}}
'''
        path.write_text(code)
    folder='holdout' if scene=='bottomvideo' else 'frames'
    subprocess.run(['node',here/'interval-study.mjs',root/folder,scene,target/'lib/png-patch.js'],check=True)
