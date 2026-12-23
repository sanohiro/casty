// Prefixes are used only to choose an exact wire encoding on local fixtures.
import { readFileSync,readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { constants,inflateSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

export function probe(data, size=2048) {
  const prefix=Buffer.from(data.slice(0,4*Math.ceil((41+size)/3)),'base64');
  if (prefix.toString('ascii',37,41)!=='IDAT') return;
  const payload=prefix.subarray(41,41+Math.min(size,prefix.readUInt32BE(33)));
  const stride=prefix.readUInt32BE(16)*3+1;
  const rows=inflateSync(payload,{finishFlush:constants.Z_SYNC_FLUSH,maxOutputLength:1024*1024});
  let active=0, neutral=0, similar=0, repeated=0;
  for (let start=stride+1;start<rows.length && active<1024;start+=stride) {
    const end=Math.min(start+stride-1,rows.length);
    for (let i=start;i+2<end && active<1024;i+=3) {
      const r=rows[i],g=rows[i+1],b=rows[i+2];
      if (!(r|g|b)) continue;
      active++;
      if (r===g && g===b) neutral++;
      if (i>start && r===rows[i-3] && g===rows[i-2] && b===rows[i-1]) repeated++;
      const d=(r-g)<<24>>24, e=(g-b)<<24>>24;
      if (Math.abs(d)+Math.abs(e)<=3) similar++;
    }
  }
  return [rows.length,active,neutral,similar,repeated];
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const dir=process.argv[2];
  for (const scene of readdirSync(dir).filter(s=>s.startsWith('density')).sort()) {
    const frames=Array.from({length:8},(_,i)=>readFileSync(resolve(dir,scene,i+'.png'),'base64'));
    for (const size of [512,2048,4096]) {
      const values=frames.map(data=>probe(data,size));
      const us=[];
      for (let i=0;i<10;i++) {
        const start=performance.now();
        for (const data of frames) probe(data,size);
        if (i>=2) us.push(+((performance.now()-start)*125).toFixed(2));
      }
      console.log(JSON.stringify({scene,size,values,us}));
    }
  }
}

export function choose(data) {
  const bytes=data.length*.75;
  if (bytes>=320*1024) return 'png';
  try {
    const features=probe(data);
    if (!features) return 'png';
    const [,active,,similar,repeated]=features;
    if (active<256) return 'png';
    if (bytes<64*1024) return repeated*2<active || repeated*100>=99*active ? 'zip':'png';
    return similar*5>=active && repeated*5<active ? 'zip':'png';
  } catch {
    return 'png';
  }
}
