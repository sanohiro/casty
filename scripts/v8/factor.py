"""Cross the reviewed release trial from PR 108 with seed reuse."""
from pathlib import Path
import shutil
import sys
from allocation import build as pooled
from evaluation import build as plain

def build(dest,mode,stats=False):
    assert mode in ('release','combinedRelease')
    if mode=='release':
        plain(dest,'evalDensity',stats)
    else:
        pooled(dest,'poolSeed',stats)
    path=dest/'lib/continue.mjs'
    code=path.read_text()
    # Keep the close guard from 6400d39. No other path may detach output.
    code=code.replace('  return {step,pixels,close:()=>stream.destroy()};','''  function close(discard) {
    // Both writes completed and the proof rejected a patch. Detach only
    // a private output store after close. A different layout can wait for GC.
    if (discard) stream.once('close', () => {
      const first=chunks[0];
      if (!first || first.byteOffset || first.buffer.byteLength!==size+1 ||
          first.buffer===data.buffer || !chunks.every(c=>c.buffer===first.buffer)) return;
      try {
        first.buffer.transfer?.(0);
      } catch (error) {
        if (error.name!=='DataCloneError' && !(error instanceof TypeError)) throw error;
      }
    });
    stream.destroy();
  }
  return {step,pixels,close};''')
    code=code.replace('  async function advance','  let discard=false;\n  async function advance')
    code=code.replace('        return {skip:true};','        discard=true;\n        return {skip:true};')
    code=code.replace('r.close();','r.close(discard);')
    assert all(x in code for x in ('function close(discard)','discard=true','r.close(discard)'))
    path.write_text(code)

if __name__=='__main__':
    for name in ('release','combinedRelease'):
        dest=Path(sys.argv[1])/name
        (dest/'lib').mkdir(parents=True,exist_ok=True)
        shutil.copy('kit/base/lib/png-patch.js',dest/'lib')
        (dest/'package.json').write_text('{"type":"module"}')
        build(dest,name)
