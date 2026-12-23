// Generate a separate corpus without any pixels from the tuning clip.
// Fix these workloads before collecting decisions from the new classifier.
export const freshNames=['freshScan','freshScore','freshWorld','freshStill','freshCards','freshPlot','freshTall','freshTop'];
export const harborNames=['harborNorth','harborInset','harborRow','harborDual','harborOverlay','harborLane','harborPage','harborPan'];
export const edgeNames=['edgeShort','edgeLong','edgeLower','edgeSide','edgeNarrow','edgeTwin'];
export const ridgeNames=['ridgeShort','ridgeLong','ridgeCenter','ridgeBottom','ridgeBand','ridgeWide'];
export function freshScene(harbor=false,edge=false,ridge=false){
  const ctx=document.querySelector('canvas').getContext('2d');
  const tile=document.createElement('canvas');
  tile.width=1664;
  tile.height=960;
  const source=tile.getContext('2d');
  let seed=ridge ? 290183 : edge ? 52439 : harbor ? 830177 : 71457;
  function next(){
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    return seed/4294967296;
  }
  // Layered contours, fine grain and winding paths on an opaque map.
  const pixels=source.createImageData(tile.width,tile.height);
  for(let y=0;y<tile.height;y++)for(let x=0;x<tile.width;x++){
    const v=0.5+0.14*Math.sin(x/37+Math.sin(y/27))+0.16*Math.cos((x+y)/93)
      +0.10*Math.sin(y/18+Math.cos(x/15))+0.08*Math.cos((x-2*y)/13);
    const k=4*(x+y*tile.width);
    const r=Math.floor(next()*(ridge?21:12))+Math.floor(v*16)*4;
    pixels.data.set(v<0.35?[28+r,95+r,147+r,255]:[67+r,130+r,70+r,255],k);
  }
  source.putImageData(pixels,0,0);
  for(let k=0;k<60;k++){
    source.beginPath();
    source.moveTo(next()*1664,next()*960);
    source.bezierCurveTo(next()*1664,next()*960,next()*1664,next()*960,next()*1664,next()*960);
    source.strokeStyle=k%3?'#e7d4ac':'#fff5dc';
    source.lineWidth=k%3?1.5:4;
    source.stroke();
  }
  function box(color,x,y,w,h){
    ctx.fillStyle=color;
    ctx.fillRect(x,y,w,h);
  }
  function atlas(x,y,w,h,left,top){
    ctx.drawImage(tile,left,top,w,h,x,y,w,h);
  }
  window.paint=(scene,i)=>{
    const t=scene==='freshWorld'?i:scene==='freshStill'?Math.min(10,i):0;
    atlas(0,0,1280,720,t*13,t*5);
    if(ridge){
      const left=310-8*i,top=185-5*i;
      const width=scene==='ridgeWide'?569:389;
      atlas(180,5,width,scene==='ridgeLong'?694:141,left,top);
      if(scene==='ridgeCenter')atlas(720,244,395,232,top,left);
      if(scene==='ridgeBottom')atlas(32,498,1216,219,top,left);
      if(scene==='ridgeBand')atlas(10,285,1210,100,top,left);
      return;
    }
    if(edge){
      // Identical input near the top. Only the lower extent or a second
      // rectangle changes which pairs can use a local crop.
      const left=54+9*i,top=88+4*i;
      if(scene==='edgeLower')atlas(110,562,1050,134,left,top);
      if(scene==='edgeSide')atlas(24,6,324,714,left,top);
      if(scene==='edgeTwin')atlas(40,310,1120,390,left,top);
      const width=scene==='edgeNarrow'?316:414;
      const height=scene==='edgeLong'?710:168;
      atlas(638,6,width,height,left,top);
      return;
    }
    if(harbor){
      const left=350-i*11, top=i*6;
      if(scene==='harborPan')atlas(0,0,1280,720,left,top);
      if(scene==='harborPage')atlas(0,0,1280,600,33,top);
      if(scene==='harborLane')atlas(5,0,284,720,left,top);
      if(scene==='harborRow')atlas(0,28,1280,102,left,top);
      if(scene==='harborDual')atlas(180,399,336,264,left,top);
      if(scene==='harborOverlay'){
        box('#d7e6ef',165,94,892,501);
        atlas(182,111,858,452,left,top);
      }
      if(['harborNorth','harborInset','harborDual'].includes(scene))
        atlas(610,scene==='harborInset'?161:7,351,209,top,left);
      if(scene==='harborNorth' || scene==='harborRow')box('#fa5',4+i*3,688,50,14);
      return;
    }
    if(scene==='freshCards'){
      box('#f8fafc',90,0,1100,720);
      for(let j=0;j<4;j++){
        const y=j*268-12*Math.min(i,13);
        atlas(116,y,460,212,125*j+3*i,80*j);
        ctx.fillStyle='#1c3b54';
        ctx.font='24px sans-serif';
        ctx.fillText('Map section '+(j+1),612,y+43);
        box('#68c',612,y+66,238,4);
      }
    }else if(scene==='freshPlot'){
      box('#fff',160,260,960,300);
      for(let j=0;j<80;j++){
        const h=90+50*Math.sin((i+j)*.24)+27*Math.cos((i-j)*.36);
        box('#246',176+11*j,521-h,9,h);
      }
    }else if(scene==='freshScore'){
      box('#112734',0,0,1280,62);
      ctx.font='bold 32px monospace';
      ctx.fillStyle='#fff';
      ctx.fillText('TIME  '+(1048-i)+'      SCORE  '+(10000+19*i),42,43);
      box('#d22',420+i*19,542,12,12);
    }else if(scene==='freshScan'){
      box('#db1',50+49*i,0,3,720);
    }else if(scene==='freshTall'){
      atlas(420,0,410,720,i*15,20);
    }else if(scene==='freshTop'){
      atlas(330,4,436,197,i*13,120);
      box('#f70',25,695,19+8*i,7);
    }else{
      box('#ffec41',390+i*18,488,32,32);
      box('#162541',398+i*18,496,16,16);
    }
  };
}
