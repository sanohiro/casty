// Inject only into the private PTY. Check a color marker on the test
// window separately from the frame-sent timestamp and the page event.
import {createServer} from 'node:http';
import {once} from 'node:events';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const {launch,waitFor,sleep}=await import(resolve(process.argv[2],'scripts/e2e/harness.mjs'));
const marks=[];
const server=createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/mark'){
    marks.push(Number(url.searchParams.get('t')));
    return res.end();
  }
  res.setHeader('Content-Type','text/html');
  res.end(`<style>body{margin:0}canvas{width:100vw;height:100vh;display:block}</style><canvas width=960 height=540></canvas>
  <script>
  const ctx=document.querySelector('canvas').getContext('2d');
  let n=0,r=892;
  const image=ctx.createImageData(960,540);
  function paint(){
    if(n<5){
      for(let i=0;i<image.data.length;i+=4){
        r=(Math.imul(r,1664525)+1013904223)>>>0;
        image.data[i]=r>>>24; image.data[i+1]=r>>>16&255;
        image.data[i+2]=r>>>8&255; image.data[i+3]=255;
      }
      // Leave a static band to keep the PNG within the transfer cap.
      ctx.putImageData(image,0,0,0,0,960,${process.env.FULL_NOISE ? 540 : 355});
    }
    ctx.fillStyle=n%2?'#00ff00':'#ff0000';
    ctx.fillRect(425,215,110,110);
  }
  paint();
  function update(){
    const t=Date.now();n++;paint();fetch('/mark?t='+t);
  }
  onclick=update;onkeydown=update;onwheel=update;
  </script>`);
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
let session;
try {
  session=await launch({terminal:'kitty',cols:128,rows:41,fontSize:Number(process.env.FONT_SIZE || 8),
    url:'http://127.0.0.1:'+server.address().port+'/',
    env:{CASTY_TRANSPORT:process.argv[3],CASTY_ADAPTIVE_RESOLUTION:'0'}});
  await sleep(450);
  const observations=[];
  assert.equal(session.info.transport,process.argv[3]);
  const click=session.mouse(0,.4,.4)+session.mouse(0,.4,.4,true);
  const wheel=session.mouse(65,.4,.4);
  for(const input of [click,'a',click,'b',wheel,'c','d','e']){
    const count=marks.length;
    const from=Date.now();
    session.input(input);
    const handled=await waitFor(()=>marks[count],3000,'handler');
    const frame=await waitFor(()=>session.trace().find(e=>e.event==='frame-sent'&&e.at>=handled),4000,'frame');
    const row={handler:handled-from,sent:frame.at-from};
    if(process.env.CHECK_WINDOW){
      // Screen capture includes command startup. Report this as an upper
      // bound, never as the actual time of presentation.
      for(let i=0;i<5;i++){
        const {img}=await session.screenshot('marker');
        const color=img.at(.5,.5);
        if(color[(count+1)%2]>180 && color[count%2]<80){row.observed=Date.now()-from;break;}
      }
      assert.ok(row.observed);
    }
    observations.push(row);
    await sleep(120);
  }
  assert.equal(marks.length,8);
  console.log(JSON.stringify({info:session.info,observations,
    routes:session.log().split('\n').filter(s=>s.startsWith('eval-route ')).map(s=>s.slice(11))}));
} finally {
  server.close();
  if(session) await session.quit();
}
