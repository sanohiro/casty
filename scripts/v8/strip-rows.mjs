// RGB8 Up deltas wrap independently in each of the four byte lanes.
function add(a,b) {
  return ((a&0x7f7f7f7f)+(b&0x7f7f7f7f)) ^ ((a^b)&0x80808080);
}

function packed(input,out,stride,y,h) {
  const count=stride>>>2;
  for (;y<h;y++) {
    const src=y*(stride+1)+1,dst=y*count;
    for (let i=0;i<count;i++) out[dst+i]=add(input.getUint32(src+4*i,true),out[dst+i-count]);
  }
}

function strip(input,out,stride,y,h) {
  const count=stride>>>2,step=stride+1;
  for (;y+3<h;y+=4) {
    const src=y*step+1,dst=y*count;
    for(let i=0;i<count;i++) {
      const a=src+i*4,b=dst+i;
      const x=add(input.getUint32(a,true),out[b-count]);
      const z=add(input.getUint32(a+step,true),x);
      const u=add(input.getUint32(a+step*2,true),z);
      const v=add(input.getUint32(a+step*3,true),u);
      out[b]=x;
      out[b+count]=z;
      out[b+count*2]=u;
      out[b+count*3]=v;
    }
  }
  packed(input,out,stride,y,h);
}

function odd(rows,rgb,input,stride,h) {
  const output=new DataView(rgb.buffer,rgb.byteOffset,rgb.length);
  for (let y=1;y<h;y++) {
    const src=y*(stride+1)+1,dst=y*stride;
    let i=0;
    for (;i+4<=stride;i+=4) {
      const a=input.getUint32(src+i,true),b=output.getUint32(dst-stride+i,true);
      output.setUint32(dst+i,add(a,b),true);
    }
    for (;i<stride;i++) rgb[dst+i]=rows[src+i]+rgb[dst-stride+i];
  }
}

// The Worker validated the uniform None or Up filter before calling this.
export function expand(rows,w,h,mode,spare) {
  const stride=w*3;
  const rgb=spare ? spare.subarray(0,h*stride) : Buffer.allocUnsafeSlow(h*stride);
  if (!rows[0]) {
    for (let y=0;y<h;y++) {
      const src=y*(stride+1)+1;
      rows.copy(rgb,y*stride,src,src+stride);
    }
    return rgb;
  }
  rows.copy(rgb,0,1,1+stride);
  const input=new DataView(rows.buffer,rows.byteOffset,rows.length);
  if ((stride|rgb.byteOffset)&3) odd(rows,rgb,input,stride,h);
  else {
    const out=new Uint32Array(rgb.buffer,rgb.byteOffset,rgb.length/4);
    if (mode==='strip') strip(input,out,stride,1,h);
    else packed(input,out,stride,1,h);
  }
  return rgb;
}
