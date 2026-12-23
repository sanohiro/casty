// Generate only fixed experiment widths. Fold the per-column corrections
// once per 3584 bytes. The correction never changes the checksum format.
export function columnSource(n,separate=false,wrap=false){
  if(![2,4,8,16].includes(n))throw RangeError('width');
  const j=Array.from({length:n},(_,k)=>k);
  const plus=(left,right)=>wrap?left+'=('+left+'+'+right+')|0;':left+'+='+right+';';
  const sum=j.map(k=>'x'+k).join('+');
  const name=(separate?'independent':'columns')+n+(wrap?'Int':'');
  return `function ${name}(bytes){
  let a=1,b=0;
  for(let i=0;i<bytes.length;){
    const end=Math.min(bytes.length,i+3584),start=i;
    let ${j.map(k=>'x'+k+'=0').join(',')};
    let ${separate?j.map(k=>'y'+k+'=0').join(','):'y=0'};
    for(;i+${n}<=end;i+=${n}){
      ${j.map(k=>plus('x'+k,'bytes[i+'+k+']')).join('\n      ')}
      ${separate?j.map(k=>plus('y'+k,'x'+k)).join('\n      '):plus('y',sum)}
    }
    b+=(i-start)*a+${n}*(${separate?j.map(k=>'y'+k).join('+'):'y'})-(${j.slice(1).map(k=>k+'*x'+k).join('+')});
    a+=${sum};
    while(i<end){a+=bytes[i++];b+=a;}
    a%=65521;
    b%=65521;
  }
  return b*65536+a;
}`;
}
