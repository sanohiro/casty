// Replay the same Chrome PNGs through the local file sender in each checkout.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { PerformanceObserver } from 'node:perf_hooks';

const dir = process.argv[2];
const kitty = await import(resolve('lib/kitty.js'));
const write = process.stdout.write.bind(process.stdout);
process.stdout.write = () => true;
if (process.env.CASTY_TRANSPORT === 'shm') {
  const probe = kitty.fileProbeQuery();
  assert.match(probe,/a=q,t=s,/);
  const id = probe.match(/i=(\d+);/)[1];
  kitty.checkFileProbeReply('\x1b_Gi='+id+';OK\x1b\\');
}
kitty.finishTransportProbe();
assert.equal(kitty.transport, process.env.CASTY_TRANSPORT || 'file');
kitty.setDisplaySize(128, 40);
const receiver = process.env.KITTY_BIN
  ? await (await import('./receiver.mjs')).startReceiver(process.env.KITTY_BIN) : null;
const tracing=!!process.env.TIMELINE;
const counts = globalThis.counts = new Int32Array(new SharedArrayBuffer(tracing ? 65536 : 24));
const gc=[];
if (tracing) new PerformanceObserver(list=>{
  for (const e of list.getEntries()) gc.push([e.startTime,e.duration]);
}).observe({entryTypes:['gc']});
const result = {};
try {
  const scenes = process.env.RECOVER ? ['toAd','toAds','toBottom','toMiddle','toTop','toReader'] :
    process.env.CUT ? ['toAd','toAds','toBottom','toTop','toReader','toFilm'] : process.env.CYCLES
    ? ['ad2','ad3','ad4','ad6','ad8','ad12','ad24','ads3','hud3','hud4']
    : readdirSync(dir).sort();
  for (const name of scenes) {
    if (name === 'profile' || (process.env.SCENES && !process.env.SCENES.split(',').includes(name))) continue;
    // A tile suffix is the vertical coordinate, not a repeat count.
    const scene = /^tile\d+$/.test(name) ? name : name.replace(/\d+$/, '');
    const length=process.env.LONG_BADGES || process.env.LONG_MOTION ? 96 : 24;
    const period = Number(name.slice(scene.length)) || length;
    const cuts = {toAd:'frames/ad',toAds:'frames/ads',toBottom:'holdout/bottomvideo',toMiddle:'holdout/mini',
      toTop:'holdout/topvideo',toReader:'holdout/reader',toFilm:'frames/film'};
    const inputs = Array.from({ length }, (_, i) => {
      if (process.env.SETTLE && i<8)
        return readFileSync(resolve(dir,'frames/scroll',(8-i)+'.png'),'base64');
      const source = process.env.CUT ? (i<8 ? 'frames/film' : cuts[name]) : scene;
      return readFileSync(resolve(dir, source, (i % period) + '.png'), 'base64');
    });
    globalThis.aborts = 0;
    globalThis.peak = globalThis.reused = 0;
    if (process.env.LATE_START) {
      const start={edgeLower:16,edgeLong:17,edgeTwin:18,harborDual:10,harborNorth:10}[name];
      assert.ok(start);
      inputs.splice(0,start);
    }
    if (process.env.SHORT_MOTION) inputs.splice(0,6);
    const frames = Array.from({ length: Number(process.env.REPEATS || 1) }, () => inputs).flat();
    assert.notEqual(frames[0], frames.at(-1));
    kitty.resetFrameCache();
    if(process.env.LANE_STUDY)globalThis.laneStats={pairs:0,used:0};
    counts.fill(0,0,6);
    const eventStart=tracing ? Atomics.load(counts,7) : 0;
    let outputs = 0, patches = 0, bytes = 0, first = -1, latest;
    const lag = [], ready = [], arrivals = [];
    const events=[];
    const micros=()=>Math.round((performance.now()-start)*1000);
    // Two consecutive animation inputs can be byte-identical. Keep the
    // original comparison's clock if another copy arrives before its reply.
    let active;
    if (tracing) globalThis.phase=(data,field)=>{
      if (field==='prepare') active=arrivals.findLast(a=>a.data===data);
      assert.ok(active?.data===data,field);
      const {i}=active;
      events[i][field]=micros();
      return i;
    };
    const planned=process.env.CROP_PLAN ?
      await (await import('./planned.mjs')).precompute(frames,process.env.CROP_PLAN) : null;
    if (planned) globalThis.cropPlan=()=>planned.lookup(active.i);
    let decodeMs = 0;
    const sent = new Map();
    globalThis.sent = (details, data) => {
      const { i, time } = tracing && active?.data===data ? active : receiver ? arrivals.findLast(a => a.data === data) : sent.get(data);
      lag.push(performance.now() - time);
      if (planned && !details.patch) planned.full(i);
      latest = data;
      outputs++;
      bytes += details.bytes;
      if (details.patch) {
        patches++;
        if (first < 0) first = i;
      }
      if (receiver) {
        if (tracing) {
          events[i].sent=micros();
          if (details.png !== undefined) {
            const {png,pngCells,rgb}=details;
            assert.equal(png+rgb,details.images);
            assert.ok(Number.isFinite(pngCells));
            Object.assign(events[i],{png,pngCells,rgb});
          }
        }
        receiver.send(details.images ?? 0, (ms,wall) => {
          if (tracing) Object.assign(events[i],{reply:micros(),parser:Math.round(ms*1000)});
          if (wall!==undefined) events[i].parserWall=Math.round(wall*1000);
          decodeMs += ms;
          ready.push(+(performance.now()-time).toFixed(2));
          kitty.frameAcknowledged();
        }, data);
      } else setTimeout(kitty.frameAcknowledged, Number(process.env.ACK_MS));
    };
    const ticks = [], sync = [];
    let previous = performance.now();
    const timer = process.env.PULSE && setInterval(() => {
      const now = performance.now();
      ticks.push(+(now-previous).toFixed(3));
      previous = now;
    },2);
    const scroll = name === 'scroll' || (process.env.SCROLL_RGB && name === 'pan');
    const feed = process.env.SCROLL_RGB && name === 'feed';
    const cpu = process.cpuUsage();
    const start = performance.now();
    let expectedOutputs=0;
    for (const [i, data] of frames.entries()) {
      const delay = start + i * 1000 / Number(process.env.HZ) - performance.now();
      if (delay > 0) await wait(delay);
      if (receiver) arrivals.push({data,i,time:performance.now()});
      if (tracing) events.push({due:Math.round(i*1e6/Number(process.env.HZ)),arrival:micros()});
      else sent.set(data, { i, time: performance.now() });
      const entered = timer && performance.now();
      kitty.sendFrame(data, i > 0 && !!(scroll || (feed && i<=12) || (process.env.SETTLE && i<=8)));
      if (process.env.LOCKSTEP) {
        // A byte-identical repeat keeps the already verified output visible.
        if (i===0 || data!==frames[i-1]) expectedOutputs++;
        const deadline=performance.now()+2000;
        while (ready.length<expectedOutputs && performance.now()<deadline) await wait(1);
        assert.equal(ready.length,expectedOutputs,name+' wrong verified output count at '+i);
        assert.equal(latest===data,true,name+' wrong verified output '+i);
      }
      if (timer) sync.push(+(performance.now()-entered).toFixed(3));
    }
    await wait(100);
    if (receiver) {
      const deadline = performance.now()+800;
      while ((ready.length < outputs || latest !== frames.at(-1)) && performance.now() < deadline)
        await wait(2);
      assert.equal(ready.length, outputs, name+' missing reply');
    }
    if (timer) clearInterval(timer);
    const usage = process.cpuUsage(cpu);
    assert.ok(latest === frames.at(-1), name + ' final frame');
    const [comparisons, accumulated, probes, hits, inflates, inflateUs] = counts;
    const volume={};
    if (process.env.COUNT_IMAGES) {
      assert.ok(probes>=0 && frames.length<=(process.env.LONG_BADGES || process.env.LONG_MOTION ? 96 : 48));
      volume.workerBytes=probes;
      volume.pngs=volume.rgbs=volume.pngCells=0;
      for (const e of events) if ('reply' in e) {
        volume.pngs+=e.png||0;
        volume.rgbs+=e.rgb||0;
        volume.pngCells+=e.pngCells||0;
      }
    }
    const workerGC=[];
    if (tracing) {
      const eventEnd=Atomics.load(counts,7);
      for (let j=eventStart;j<eventEnd;j++) {
        const [id,step,t,duration]=counts.subarray(8+j*4,12+j*4);
        const at=t-Math.round(start*1000);
        if (step===6) events[id].route=duration;
        else if (step===5) events[id].reserved=duration;
        else if (step===4) workerGC.push([at,duration]);
        else events[id][['enter','decode','decoded','done'][step]]=at;
      }
    }
    // This is the process high-water mark across all scenes in this run.
    if (process.env.MEASURE_PEAK) volume.peakKiB=process.resourceUsage().maxRSS;
    result[name] = { outputs, patches, first, bytes, comparisons, accumulated, probes:volume.workerBytes===undefined ? probes : 0, hits, inflates, inflateUs, ...volume,
      ...planned?.stats,
      ...(process.env.LANE_STUDY && {laneStats:globalThis.laneStats}),
      ...(tracing && {events,workerGC,mainGC:gc.filter(([t])=>t>=start)
        .map(([t,d])=>[Math.round((t-start)*1000),Math.round(d*1000)])}),
      ...(timer && { ticks, sync }),
      ...(process.env.BUDGET && {aborts:globalThis.aborts}),
      ...(process.env.CYCLES && { reused: globalThis.reused, peak: globalThis.peak }),
      ...(receiver && {decodeMs,ready}),
      cpuMs: (usage.user + usage.system) / 1000, lag: lag.map(t => +t.toFixed(2)) };
  }
  write(JSON.stringify(result));
} finally {
  receiver?.stop();
  kitty.cleanup();
}
