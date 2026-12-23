// Isolate costs inside the product comparison. The oracle is computed
// before timing and must reproduce the exact crop payloads. This does
// not measure the cost for Chrome to supply any of these inputs.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const source=readFileSync('kit/base/lib/png-patch.js','utf8').split('let base;')[0];
assert.ok(source.includes('function compare('));
const {decode,compare,crop}=await import('data:text/javascript;base64,'+
  Buffer.from(source+'\nexport {decode,compare,crop};').toString('base64'));

const read=(name,i)=>readFileSync(resolve(process.argv[2],name,i+'.png'));
for(const name of ['ad','hud','film','embedded','feed']) {
  const inputs=Array.from({length:24},(_,i)=>read(name,i));
  const decoded=inputs.map(decode);
  assert.ok(decoded.every(d=>d?.width===1280 && d.height===720));
  const timed=['whole','normal','decoded','rects','crops'];
  const results=[];
  let patchCount=0;
  const pairs=inputs.slice(1).map((data,i)=>{
    const budget=data.length*.9;
    const a=decoded[i],b=decoded[i+1];
    const expected=compare(a,b,128,40,true,budget,false);
    if(expected) patchCount++;
    // Even when the oracle knows no patch fits, the whole PNG remains
    // available. Rectangles for accepted crops require decoding both PNGs.
    function produce(mode){
      if(mode==='whole') return [data];
      if(mode==='crops') return expected?.map(p=>p.data) ?? [data];
      if(mode==='rects' && !expected) return [data];
      const left=mode==='decoded'?a:decode(inputs[i]);
      const right=mode==='decoded'?b:decode(data);
      if(mode==='rects') return expected.map(p=>crop(left,right,10*p.col,18*p.row,10*p.cols,18*p.rows));
      return compare(left,right,128,40,true,budget,false)?.map(p=>p.data) ?? [data];
    }
    for(const mode of timed.slice(1)) assert.deepEqual(produce(mode),produce('crops'));
    return produce;
  });
  for(let i=-2;i<8;i++) {
    const row={};
    for(let j=0;j<timed.length;j++){
      const mode=timed[(i+j+2)%timed.length];
      let bytes=0;
      const cpu=process.cpuUsage(), start=performance.now();
      for(const produce of pairs) for(const buf of produce(mode)) bytes+=buf.length;
      const ms=performance.now()-start,usage=process.cpuUsage(cpu);
      row[mode]={ms,cpu:(usage.user+usage.system)/1000,bytes};
    }
    if(i>=0) results.push(row);
  }
  console.log(JSON.stringify({name,patchCount,results}));
}
