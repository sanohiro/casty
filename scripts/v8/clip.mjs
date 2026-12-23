// Does clipping a known region save CDP latency, and does it cover every change?
import { rgb } from './rgb.mjs';
import assert from 'node:assert/strict';

export async function compareClips(client, run) {
  const video = {x:820,y:306,width:350,height:198,scale:1};
  const ticker = {x:80,y:0,width:140,height:36,scale:1};
  const tile = {x:920,y:324,width:300,height:108,scale:1};
  async function capture(clip) {
    const start = performance.now();
    const {data} = await client.send('Page.captureScreenshot',
      {format:'png',optimizeForSpeed:true,captureBeyondViewport:false,clip});
    const ms = performance.now()-start;
    const png = Buffer.from(data,'base64');
    return {ms, size:png.length, png};
  }
  for (const scene of ['ad','mini','ticker']) {
    const plans = {full:[undefined],single:[scene === 'ad' ? tile : video]};
    if (scene === 'ticker') {
      plans.pair = [video,ticker];
      if (process.env.PARALLEL_CLIPS) plans.parallel = [video,ticker];
      plans.union = [{x:80,y:0,width:1090,height:504,scale:1}];
    }
    const names = Object.keys(plans);
    const stats = Object.fromEntries(names.map(name => [name,{ms:[],bytes:[],wrong:0}]));
    await run('paint("'+scene+'",0)');
    const base = rgb((await capture()).png);
    for (let i=1; i<=(process.env.PARALLEL_CLIPS ? 20 : 16); i++) {
      await run('paint("'+scene+'",'+i+')');
      const outputs = {};
      for (let k=0; k<names.length; k++) {
        const name = names[(k+i)%names.length];
        const captures = [];
        if (name === 'parallel') {
          const start = performance.now();
          captures.push(...await Promise.all(plans[name].map(capture)));
          captures[0].ms = performance.now()-start;
          captures[1].ms = 0;
        } else {
          for (const clip of plans[name]) captures.push(await capture(clip));
        }
        stats[name].ms.push(+captures.reduce((n,c)=>n+c.ms,0).toFixed(3));
        stats[name].bytes.push(captures.reduce((n,c)=>n+c.size,0));
        outputs[name] = captures;
      }
      const expected = rgb(outputs.full[0].png);
      for (const name of names.slice(1)) {
        const image = Buffer.from(base.bytes);
        for (const [n,clip] of plans[name].entries()) {
          const crop = rgb(outputs[name][n].png);
          assert.equal(crop.stride,clip.width*3);
          assert.equal(crop.height,clip.height);
          for (let y=0; y<crop.height; y++) {
            crop.bytes.copy(image,(clip.y+y)*base.stride+clip.x*3,y*crop.stride,(y+1)*crop.stride);
          }
        }
        if (!image.equals(expected.bytes)) stats[name].wrong++;
      }
    }
    console.log(JSON.stringify({scene,plans:stats}));
  }
}
