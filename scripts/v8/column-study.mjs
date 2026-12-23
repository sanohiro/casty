import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {inflateSync,deflateSync} from 'node:zlib';
import assert from 'node:assert/strict';
import {unpackIDAT} from './restart.mjs';
import {grouped} from './prefix-sum.mjs';
import {columnSource} from './column-sum.mjs';

const modes=[grouped];
for(const n of [2,4,8,16])for(const separate of [false,true])for(const wrap of [false,true]){
  modes.push(Function('"use strict"; return '+columnSource(n,separate,wrap))());
}
if(process.env.COL_CONTROL){
  modes.length=1;
  for(const ret of [false,true])for(const index of [false,true]){
    const name='sum'+(ret?'Unsigned':'Multiply')+(index?'Index':'');
    let src=columnSource(8,false,true).replace('columns8Int',name);
    if(ret)src=src.replace('b*65536+a','((b<<16)|a)>>>0');
    if(index)src=src.replace(/bytes\[i\+(\d+)\]/g,'bytes[(i+$1)|0]')
      .replace('i+8<=end;i+=8','((i+8)|0)<=end;i=(i+8)|0');
    modes.push(Function('"use strict"; return '+src)());
  }
}
if(process.env.COL_SIGNED){
  for(const method of ['Signed','Offset','Double']){
    const ret={Signed:'(b<<16)|a',Offset:'((b-32768)*65536+a)+2147483648',Double:'b*65535.5+b*0.5+a'}[method];
    const src=columnSource(8,false,true).replace('columns8Int','sum'+method).replace('b*65536+a',ret);
    modes.push(Function('"use strict"; return '+src)());
  }
}
const data=inflateSync(unpackIDAT(readFileSync(resolve(process.argv[2],'tiles/tile580/0.png'))));
const tile=data.subarray(0,1876467);
const reference=bytes=>{const stream=deflateSync(bytes);return stream.readUInt32BE(stream.length-4);};
if(process.env.CHECK_SUM){
  for(const size of [...Array.from({length:33},(_,i)=>i),255,256,257,3583,3584,3585,7167,7168,7169,65521,131077]){
    for(const b of [tile.subarray(1,size+1),Buffer.alloc(size,255),Buffer.alloc(size,0)]){
      const expected=reference(b);
      for(const fn of modes)assert.equal(fn(b),fn.name==='sumSigned'?expected|0:expected,fn.name);
    }
  }
  process.exit(0);
}
const chosen=process.env.SUM_NAMES?modes.filter(fn=>process.env.SUM_NAMES.split(',').includes(fn.name)):modes;
for(const [scene,bytes] of [['tile',tile],['max',Buffer.alloc(tile.length,255)],['again',tile]]){
  const expected=reference(bytes);
  if(process.env.COL_TRACE)console.log('phase',scene,expected);
  const samples=chosen.map(()=>[]);
  for(let r=0;r<8+chosen.length*2;r++)for(let j=0;j<chosen.length;j++){
    const i=(r+j)%chosen.length;
    const t=performance.now();
    const got=chosen[i](bytes);
    const ms=performance.now()-t;
    assert.equal(got,chosen[i].name==='sumSigned'?expected|0:expected);
    if(r>=8)samples[i].push(ms);
  }
  console.log(JSON.stringify({node:process.version,scene,bytes:bytes.length,
    times:Object.fromEntries(chosen.map((fn,i)=>[fn.name,samples[i]]))}));
}
