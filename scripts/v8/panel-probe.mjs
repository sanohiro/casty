// Audit the RGB crop classifier on known cell-aligned rectangles without timing it.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { unpackIDAT } from './restart.mjs';
import assert from 'node:assert/strict';

for (const [scene, [x,y,w,h]] of Object.entries({
  panelExact:[320,180,640,360], panelOffset:[320,180,650,378],
  panelWide:[240,126,800,450], panelLarge:[160,90,960,540]
})) {
  const counts = [], ratios = [];
  for (let i=1;i<24;i++) {
    const png = readFileSync(resolve(process.argv[2],scene,i+'.png'));
    const pixels = inflateSync(unpackIDAT(png));
    const stride = 1280*3+1;
    assert.equal(pixels.length,stride*720);
    let repeated = 0;
    for (let k=0;k<128;k++) {
      const row = y + ((h*k)>>7);
      const col = x + 1 + (k*197 % (w-1));
      const j = row*stride + 1 + col*3;
      if (pixels[j]===pixels[j-3] && pixels[j+1]===pixels[j-2]) repeated++;
    }
    counts.push(repeated);
    ratios.push(+(w*h*3/(png.length*.9)).toFixed(3));
  }
  console.log(JSON.stringify({scene,counts,ratios,accepted:counts.filter(v=>v<32).length,
    relaxed:counts.filter(v=>v<64).length}));
}
