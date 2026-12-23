// Compare every stored byte including untouched margins and off-axis views.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';

const modes=process.argv.length>3 ? process.argv.slice(3) : ['dense','little','bias','aligned','double'];
const functions=modes.map(mode=>{
  const src=readFileSync(resolve(process.argv[2],mode,'lib/png-patch.js'),'utf8');
  return Function('"use strict";'+src.slice(src.indexOf('function addBlock('),src.indexOf('function compare(base'))+'return addBlock')();
});
let state=42;
function noise(n){
  const bytes=Buffer.alloc(n);
  for(let i=0;i<n;i++){
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    bytes[i]=state>>>24;
  }
  return bytes;
}
const view=(bytes,offset)=>new DataView(bytes.buffer,bytes.byteOffset+offset,bytes.length-offset-1);
let cases=0;
for(const [old,next,initial] of [[255,0,0],[0,255,255],[0,1,255],[1,0,0],[],[],[],[]]){
  const make=value=>value==null?noise(552):Buffer.alloc(552,value);
  const a=make(old),b=make(next),z=make(initial);
  for(let n=0;n<=512;n++){
    const start=n%11,first=n%7,last=first+n;
    const x=view(a,1),y=view(b,3);
    const expected=Buffer.from(z);
    for(let i=first;i<last;i++)expected[i+5]+=b[i+start+3]-a[i+start+1];
    for(const fn of functions){
      const bytes=Buffer.from(z);
      fn(x,y,view(bytes,5),start,first,last);
      assert.ok(bytes.equals(expected));
    }
    cases++;
  }
}
console.log(JSON.stringify({cases,modes}));
