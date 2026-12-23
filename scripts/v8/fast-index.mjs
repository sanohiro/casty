// Alternative DEFLATE indexer for the lab's already validated RGB8 fixtures.
// Count output lengths without materialising literals or decoding distances.
const order = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];
const lengths = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
const reverse = new Uint8Array(256);
for (let i=1;i<256;i++) reverse[i] = (reverse[i>>1]>>1) | ((i&1)<<7);

function table(bits, distance=false) {
  const count = new Uint16Array(16);
  let width = 0;
  for (let i=0;i<bits.length;i++) {
    const n = bits[i];
    if (n) count[n]++;
    if (n>width) width=n;
  }
  const codes = new Uint16Array(1<<width);
  let code=0;
  for (let i=1;i<=width;i++) {
    const freq=count[i];
    count[i]=code;
    code=(code+freq)<<1;
  }
  for (let i=0;i<bits.length;i++) {
    const n=bits[i];
    if (!n) continue;
    const c=count[n]++;
    const start=((reverse[c&255]<<8)|reverse[c>>8]) >>> (16-n);
    const packed=distance ? n+Math.max(0,(i>>1)-1) : (i<<4)|n;
    for (let k=start;k<codes.length;k+=1<<n) codes[k]=packed;
  }
  return codes;
}
const fixed=table(Array.from({length:288},(_,i)=>i<144 ? 8 : i<256 ? 9 : i<280 ? 7 : 8));
const distances=table(Array(32).fill(5),true);

export function fastIndex(data,limit=data.length) {
  let bit=16, out=0;
  const blocks=[];
  function peek() {
    const i=bit>>>3;
    return (data[i]|data[i+1]<<8|data[i+2]<<16) >>> (bit&7);
  }
  function read(n) {
    const v=peek()&((1<<n)-1);
    bit+=n;
    return v;
  }
  while (bit<limit*8 && !read(1)) {
    const type=read(2);
    if (!type) {
      bit=(bit+7)&~7;
      const size=read(16);
      bit+=16+size*8;
      out+=size;
    } else {
      let lit=fixed,dist=distances;
      if (type===2) {
        const l=read(5)+257,d=read(5)+1,n=read(4)+4;
        const sizes=new Uint8Array(19);
        for (let i=0;i<n;i++) sizes[order[i]]=read(3);
        const tree=table(sizes);
        const values=new Uint8Array(l+d);
        for (let i=0;i<values.length;) {
          const entry=tree[peek()&(tree.length-1)];
          if (!entry) throw Error('Invalid tree');
          bit+=entry&15;
          const s=entry>>>4;
          if (s<16) values[i++]=s;
          else {
            const run=s===16 ? read(2)+3 : s===17 ? read(3)+3 : read(7)+11;
            if (s===16) values.fill(values[i-1],i,i+run);
            i+=run;
          }
        }
        lit=table(values.subarray(0,l));
        dist=table(values.subarray(l),true);
      } else if (type!==1) throw Error('Invalid block');
      const lm=lit.length-1,dm=dist.length-1;
      for (;;) {
        const entry=lit[peek()&lm];
        if (!entry || bit>=data.length*8) throw Error('Invalid literal');
        bit+=entry&15;
        if (entry<4096) { out++; continue; }
        const i=(entry>>>4)-257;
        if (i<0) break;
        out+=lengths[i]+read(i<8 || i===28 ? 0 : (i>>2)-1);
        const skip=dist[peek()&dm];
        if (!skip) throw Error('Invalid distance');
        bit+=skip;
      }
    }
    if (bit<=limit*8) blocks.push({bit,out});
  }
  return blocks;
}
