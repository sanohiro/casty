"""Build allocation trials around the same evalDensity decision points."""
from pathlib import Path
import shutil
import sys
from evaluation import build as density

modes = ('halfOutput','poolIDAT','poolSeed','halfPool')

def build(work, mode, stats=False):
    assert mode in modes
    density(work,'evalDensity',stats)
    pair=work/'lib/continue.mjs'
    s=pair.read_text()
    if mode in ('halfOutput','halfPool'):
        # Full output now spans two allocations. Include the resulting
        # Buffer.concat in both CPU timings and the copy ledger.
        s=s.replace('chunkSize:size+1','chunkSize:Math.ceil(size/2)+1')
    if mode!='halfOutput':
        s=s.replace('function input(png,w,h) {','''// Only one comparison runs per Worker. The two concurrent streams
// must never write the same scratch space. Bound retained bytes per slot.
let slots=[];
export function resetSlots() { slots=[]; }
function reserve(index,length) {
  if (length>2097152) return Buffer.allocUnsafeSlow(length);
  if (!slots[index] || slots[index].length<length)
    slots[index]=Buffer.allocUnsafeSlow(Math.ceil(length/65536)*65536);
  return slots[index];
}
function input(png,w,h,index) {''')
        s=s.replace('const dest=Buffer.allocUnsafeSlow(png.length);','const dest=reserve(index,png.length);')
        s=s.replace(' : seed,w,h);',' : seed,w,h,0);').replace('data.byteLength),w,h);','data.byteLength),w,h,1);')
        assert 'w,h,0)' in s and 'w,h,1)' in s
        s=s.replace('  } finally {','''  } catch (error) {
    // A rejected Promise.all can leave the sibling write in flight.
    // Drop references so the next pair cannot overwrite its input.
    resetSlots();
    throw error;
  } finally {''')
        if mode in ('poolSeed','halfPool'):
            s=s.replace("typeof seed==='string' ? Buffer.from(seed,'base64') : seed", "typeof seed==='string' ? unpack(seed) : seed")
            s=s.replace('function input(png,w,h,index) {','''function unpack(seed) {
  // The private decoded seed can be compacted in place. IDAT bytes
  // always move left, before the next chunk header. Leave the candidate
  // untouched because ownership returns to the caller.
  const dest=reserve(0,Math.ceil(seed.length/4)*3);
  return dest.subarray(0,dest.write(seed,'base64'));
}
function input(png,w,h,index) {''')
        worker=work/'lib/png-patch.js'
        code=worker.read_text().replace('import {pair}', 'import {pair,resetSlots}')
        code=code.replace('if (discard) scratch = deltas = zeros = null;',
                          'if (discard) { resetSlots(); scratch = deltas = zeros = null; }')
        assert 'resetSlots();' in code and 'resetSlots();' in s
        worker.write_text(code)
    pair.write_text(s)

if __name__=='__main__':
    for mode in modes:
        work=Path(sys.argv[1])/mode
        (work/'lib').mkdir(parents=True,exist_ok=True)
        shutil.copy('kit/base/lib/png-patch.js',work/'lib')
        (work/'package.json').write_text('{"type":"module"}')
        build(work,mode)
