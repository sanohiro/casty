// Decode the Latin-1 representation used by casty's large CDP message path.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

for (const [dir,scene] of [['frames','animation'],['frames','ad'],['frames','film'],['retina','film']]) {
  const frames = Array.from({length:8},(_,i) => {
    const bytes=readFileSync(resolve(process.argv[2],dir,scene,i+'.png'));
    const message=Buffer.from('{"method":"Page.screencastFrame","params":{"data":"'+bytes.toString('base64')+'"}}');
    const start=message.indexOf('"data":"')+8;
    const data=message.toString('latin1',start,message.indexOf(34,start));
    return {data,bytes};
  });
  const max=Math.max(...frames.map(f=>f.bytes.length));
  const dest=Buffer.allocUnsafeSlow(max+8);
  const choices={
    write:data=>dest.subarray(0,dest.write(data,0,'base64')),
    from:data=>Buffer.from(data,'base64'),
  };
  if (dest.setFromBase64) {
    choices.into=data=>dest.subarray(0,dest.setFromBase64(data).written);
    choices.typed=data=>Uint8Array.fromBase64(data);
  }
  const modes=Object.keys(choices);
  for (const {data,bytes} of frames) {
    for (const decode of Object.values(choices)) assert.ok(bytes.equals(decode(data)));
  }
  const loops=Math.max(1,Math.floor(8*1024*1024/max/8));
  const samples=modes.map(()=>[]);
  let sum=0;
  for (let batch=-4;batch<12;batch++) {
    for (let n=0;n<modes.length;n++) {
      const index=(n+batch+4)%modes.length;
      const decode=choices[modes[index]];
      const start=performance.now();
      for (let j=0;j<loops;j++) for (const {data} of frames) {
        const out=decode(data);
        sum+=out.length+out[100];
      }
      if (batch>=0) samples[index].push(+((performance.now()-start)/(loops*frames.length)).toFixed(6));
    }
  }
  assert.ok(sum>0);
  console.log(JSON.stringify({scene:dir+'-'+scene,modes,loops,samples}));
}
