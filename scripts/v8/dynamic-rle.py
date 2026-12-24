"""Local single-crop encoder trials in an isolated Worker."""
import sys,shutil
from pathlib import Path
lab=Path(sys.argv[1])
base=(lab/'trial/lib/png-patch.js').read_text()
for mode in ['runs','guard']:
    s=base.replace('x, y, width, height) {','x, y, width, height, eligible) {',1)
    s=s.replace('crop(base, frame, x, y, w, h);','crop(base, frame, x, y, w, h, local && rects.length===1);')
    assert 'stride, filter }, x, y, width, height, eligible)' in s
    s=s.replace('deflateSync(raw, { level: 1 })','deflateSync(raw, eligible ? select(raw, "rle") : {level:1})')
    pick=Path('scripts/v8/crop-choice.mjs').read_text()
    if mode=='guard':
        # LZ can encode long-distance repetition even without adjacent runs.
        pick=pick.replace("  return mode ===",'''  for(let j=1;j<=16;j++){
    const pos=Math.floor(j*raw.length/17);
    if(raw.subarray(Math.max(0,pos-32768),pos).includes(raw.subarray(pos,pos+8))) return normal;
  }
  return mode ===''')
    (lab/(mode+'.mjs')).write_text(pick+'\n'+s)
