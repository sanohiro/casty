// Independent None-filter fixtures. Change different rows without Up
// propagation. Repetition within rows keeps full PNGs under the wire cap.
import {deflateSync,crc32} from 'node:zlib';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
const dir=resolve(process.argv[2]);
const template=readFileSync(resolve(dir,'allRows/0.png'));
let rng=771391;
function noise(){
  const data=Buffer.alloc(3841*720);
  for(let row=0;row<720;row++){
    const pos=row*3841+1;
    for(let x=0;x<1280;x++){
      rng=(Math.imul(rng,1664525)+1013904223)>>>0;
      data[pos+x]=rng>>>24;
    }
    data.copy(data,pos+1280,pos,pos+1280);
    data.copy(data,pos+2560,pos,pos+1280);
  }
  return data;
}
function encode(raw){
  const z=deflateSync(raw,{level:1});
  const parts=[template.subarray(0,33)];
  for(let i=0;i<z.length;i+=4096){
    const bytes=z.subarray(i,i+4096);
    const chunk=Buffer.alloc(bytes.length+12);
    chunk.writeUInt32BE(bytes.length);
    chunk.write('IDAT',4);
    bytes.copy(chunk,8);
    chunk.writeUInt32BE(crc32(chunk.subarray(4,-4)),chunk.length-4);
    parts.push(chunk);
  }
  return Buffer.concat([...parts,template.subarray(-12)]);
}
const still=noise();
const scenes={banner:[[0,5]],center:[[16,22]],low:[[17,40]],split:[[0,14],[35,40]],bottom:[[33,40]]};
for(const name of Object.keys(scenes)) mkdirSync(resolve(dir,name),{recursive:true});
for(let i=0;i<24;i++){
  const fresh=noise();
  for(const [name,bands] of Object.entries(scenes)){
    const data=Buffer.from(still);
    for(const [a,b] of bands) fresh.copy(data,a*18*3841,a*18*3841,b*18*3841);
    writeFileSync(resolve(dir,name,i+'.png'),encode(data));
  }
}
