"""Build isolated streaming controls around the b077496 Worker."""
from pathlib import Path
import shutil
import sys
import front_lab

here=Path(__file__).resolve().parent


def install(work,mode,stats=False):
    front_lab.install(work,'tight',stats)
    if mode=='tight':
        return
    assert mode in ('serial','gated','stream','bulk','word','step','wide','refine','density')
    shutil.copy(here/'continue.mjs',work/'lib')
    if mode in ('word','step','wide','refine','density'):
        install_step(work,mode)
    path=work/'lib/png-patch.js'
    code=path.read_text()
    code=code.replace("import {reject} from './front.mjs';","import {pair} from './continue.mjs';")
    # zlib yields to the Worker event loop. A queued discard, new seed or
    # close must not mutate shared comparison state before this reply.
    code=code.replace("parentPort.on('message', ({ seed,", """let queue=Promise.resolve();
parentPort.on('message', message=>{ queue=queue.then(()=>handle(message)); });
async function handle({ seed,""").replace('discard, close }) => {','discard, close }) {')
    assert code.rstrip().endswith('});')
    code=code.rstrip()[:-3]+'}\n'
    start=code.index('    if (local && cols===128')
    end=code.index('      pendingSeed = Buffer',start)
    count='n => { workerData[2]++; workerData[3]+=n; }' if stats else 'undefined'
    code=code[:start]+f"""    const ready = local && cols===128 && rows===40
      ? await pair(pendingSeed,data,'{mode}',{count}) : undefined;
    if (ready?.skip) {{
"""+code[end:]
    code=code.replace('function decode(data) {','''function decode(data, ready) {
  if (ready) return validated(ready,1280,720,3841,2765520);''')
    code=code.replace('  if (pixels.length !== size)', '''  return validated(pixels,width,height,stride,size);
}
function validated(pixels,width,height,stride,size) {
  if (pixels.length !== size)''')
    code=code.replace('base = decode(pendingSeed);','base = decode(pendingSeed,ready?.base);')
    code=code.replace('frame = decode(data);','frame = decode(data,ready?.frame);')
    assert 'async function handle' in code and 'ready?.frame' in code
    path.write_text(code)


def install_step(work,mode):
    # Generate separate Workers so adding a checkpoint does not change
    # the earlier stream control or its optimized code.
    shutil.copy(here/'continue-step.mjs',work/'lib')
    module=work/'lib/continue.mjs'
    code="import {lowerBound} from './continue-step.mjs';\n"+module.read_text()
    code=code.replace('function step(end) {', 'let offset=0;\n  function step(end) {')
    code=code.replace('    return new Promise((resolve,reject)=>{', """    if (!end && offset) split=Math.floor(data.length*0.60);
    return new Promise((resolve,reject)=>{""")
    code=code.replace('stream.write(data.subarray(0,split),error=>error ? reject(error) : resolve());',
        'stream.write(data.subarray(offset,split),error=>error ? reject(error) : resolve());\n        offset=split;')
    code=code.replace('buf.length*0.30', "buf.length*(mode==='wide' ? 0.60 : 0.30)")
    code=code.replace("""      const left=readers[0].pixels(),right=readers[1].pixels();
      if (exceedsQuarter(left,right)) {""", """      let left=readers[0].pixels(),right=readers[1].pixels();
      let cells=lowerBound(left,right);
      // Spend another checkpoint only when the first pass shows substantial
      // motion. A false prediction costs scheduling, never a missing pixel.
      if (mode==='step' && cells>=512 && cells<=1280) {
        await advance(false);
        left=readers[0].pixels();
        right=readers[1].pixels();
        cells=lowerBound(left,right);
      }
      if (cells>1280) {""")
    assert 'lowerBound(left,right)' in code and 'offset=split' in code
    if mode in ('refine','density'):
        # The first word misses changes farther across a cell. Test the
        # rest only on a tie, and skip unchanged rows before visiting cells.
        module_path=work/'lib/continue-step.mjs'
        loop=module_path.read_text().replace('    for(let x=row+1;', """    if (!left.compare(right,row+1,row+3841,row+1,row+3841)) continue;
    for(let x=row+1;""").replace('if(a.getUint32(x,true)!==b.getUint32(x,true) &&',
            'if((a.getUint32(x,true)!==b.getUint32(x,true) || left.compare(right,x+4,x+30,x+4,x+30)) &&')
        module_path.write_text(loop)
        code=code.replace("mode==='step'", f"mode==='{mode}'")
    if mode=='density':
        # Keep one more checkpoint at most. Dense changes can cross the
        # area limit sooner. Sparse ones need more input before retesting.
        code=code.replace('function step(end)', 'function step(end,cut)').replace(
            'data.length*0.60','data.length*cut').replace('function advance(end)', 'function advance(end,cut)').replace(
            'r.step(end)','r.step(end,cut)').replace('cells>=512','cells>=256').replace(
            '        await advance(false);','        await advance(false,cells>=896 ? 0.45 : cells>=512 ? 0.60 : 0.75);')
        assert 'await advance(false,cells' in code
    module.write_text(code)


if __name__=='__main__':
    for mode in ['tight','serial','gated','stream','bulk','word','step','wide','refine','density']:
        dest=Path(sys.argv[1])/mode
        (dest/'lib').mkdir(parents=True)
        shutil.copy(here.parents[1]/'kit/base/lib/png-patch.js',dest/'lib')
        (dest/'package.json').write_text('{"type":"module"}')
        install(dest,mode)
