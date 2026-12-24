"""Build an isolated early-release trial from the unchanged density generator."""
from pathlib import Path
import shutil
import sys
from evaluation import build

root = Path(sys.argv[1])
trial = root / 'release'
trial.mkdir()
shutil.copytree('kit/base/lib', trial / 'lib')
(trial / 'package.json').write_text('{"type":"module"}')
build(trial, 'evalDensity')

path = trial / 'lib/continue.mjs'
text = path.read_text()

def replace(old, new):
    global text
    assert text.count(old) == 1, old
    text = text.replace(old, new)

replace('  return {step,pixels,close:()=>stream.destroy()};', '''  function close(discard) {
    // Only a successful prefix proof discards both readers. Wait for close,
    // and detach only the private, unpooled zlib output of this reader.
    // A different output layout or a non-transferable store can wait for GC.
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
replace('  async function advance', '  let discard=false;\n  async function advance')
replace('        return {skip:true};','        discard=true;\n        return {skip:true};')
replace('r.close();','r.close(discard);')
path.write_text(text)

# Make diagnostic copies only. Timed processes never import these probes.
for name in ('base', 'evalDensity', 'release'):
    source = Path('kit/base') if name == 'base' else root / name
    dest = root / ('diag-' + name)
    shutil.copytree(source / 'lib', dest / 'lib')
    (dest / 'package.json').write_text('{"type":"module"}')
    if name == 'base':
        continue
    path = dest / 'lib/continue.mjs'
    text = path.read_text()
    replace('  const dest=Buffer.allocUnsafeSlow', '  observe.idat+=png.length;\n  const dest=Buffer.allocUnsafeSlow')
    replace('  const a=input(', '  if (typeof seed==="string") observe.seed+=Buffer.byteLength(seed,"base64");\n  const a=input(')
    replace('  const chunks=[];', '''  observe.open++;
  stream.once('close',()=>observe.closed++);
  const chunks=[];''')
    replace('    length+=chunk.length;', '''    observe.output(chunk,stream);
    length+=chunk.length;''')
    replace('        return {skip:true};', '        observe.skips++;\n        return {skip:true};')
    path.write_text(text)
