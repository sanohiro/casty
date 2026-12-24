// This diagnostic runs separately from timing. Count only explicit JS
// copies and backing stores observed at zlib's readable side, never RSS.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {inflateSync} from 'node:zlib';
import {unpackIDAT} from './restart.mjs';

const [lab,...modes]=process.argv.slice(2);
const reference=new Map();
for(const mode of modes){
  const file=name=>pathToFileURL(resolve(lab,mode,'lib',name)).href;
  const source=readFileSync(new URL(file('continue.mjs')),'utf8')
    .replaceAll("from './","from '"+new URL('.',file('continue.mjs')).href)
    .replaceAll('Buffer.allocUnsafeSlow(', 'allocate(')
    .replace('png.copy(dest,','counts.idatCopy+=length; png.copy(dest,')
    .replace('return Buffer.concat(chunks,length);','return join(chunks,length);')
    .replace("Buffer.from(seed,'base64')","decode(seed)")
    .replace('length+=chunk.length;',`
      if (!seen.has(chunk.buffer)) {
        counts.output+=chunk.buffer.byteLength;
        seen.add(chunk.buffer);
      }
      length+=chunk.length;`);
  const instrumented=source+`
    let seen,counts;
    export function start(){
      seen=new WeakSet();
      counts={output:0,join:0,input:0,idatCopy:0,stops:0};
      return counts;
    }
    function allocate(n){counts.input+=n;return Buffer.allocUnsafeSlow(n);}
    function join(chunks,n){counts.join+=n;return Buffer.concat(chunks,n);}
    function decode(seed){
      const bytes=Buffer.from(seed,'base64');
      counts.input+=bytes.length;
      return bytes;
    }
  `;
  const api=await import('data:text/javascript;base64,'+Buffer.from(instrumented).toString('base64'));
  for(const scene of ['allRows','after9','after14','after36','topOnly']){
    api.resetSlots?.();
    const counts=api.start();
    const read=i=>readFileSync(resolve(lab,'test',scene,i+'.png'));
    const decisions=[];
    for(let i=1;i<24;i++){
      const a=read(i-1),b=read(i);
      const result=await api.pair(a.toString('base64'),b,'density');
      assert.ok(result);
      decisions.push(!!result.skip);
      if(result.skip) counts.stops++;
      else {
        assert.ok(result.base.equals(inflateSync(unpackIDAT(a))));
        assert.ok(result.frame.equals(inflateSync(unpackIDAT(b))));
      }
    }
    if(reference.has(scene)) assert.deepEqual(decisions,reference.get(scene));
    else reference.set(scene,decisions);
    assert.ok(counts.idatCopy && counts.output);
    console.log(JSON.stringify({scene,mode,...counts}));
  }
}
