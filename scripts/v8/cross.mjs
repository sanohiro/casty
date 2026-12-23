// Run inside a kit built with portable-crops.py. No packages or network required.
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {cpus, release} from 'node:os';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const [action,...folders]=process.argv.slice(2);
const root=fileURLToPath(new URL('.',import.meta.url));
const scenes=['cadenceStill','cadenceSlow','cadenceHalf','cadenceFull'];
const blocks=[32,512,4096];
const read=(dir,file)=>readFileSync(resolve(dir,file),'utf8');
const parse=text=>text.trim().split('\n').map(line=>JSON.parse(line));
const hash=data=>createHash('sha256').update(data).digest('hex');
const manifest=read(root,'SHA256SUMS');
const kit=hash(manifest);
const format=obj=>JSON.stringify(obj,null,2)+'\n';

function median(values) {
  const sorted=values.toSorted((a,b)=>a-b);
  const i=sorted.length>>1;
  return sorted.length%2 ? sorted[i] : (sorted[i-1]+sorted[i])/2;
}

function pair(label,base,trial,count) {
  for(const values of [base,trial]){
    assert.equal(values.length,count,label);
    assert(values.every(x=>Number.isFinite(x)&&x>0),label);
  }
  const changes=trial.map((v,i)=>100*(v/base[i]-1));
  return {label,base:median(base),trial:median(trial),delta:median(changes),
    wins:changes.filter(x=>x<0).length,count};
}

function summarize(dir) {
  const demo=parse(read(dir,'dispatch.jsonl'));
  const rows=blocks.map(n=>{
    const samples=fn=>Array.from({length:12},(_,j)=>
      demo.find(r=>r.n===n&&r.fn===fn&&r.run===j+1)?.ms);
    return pair('dispatch '+n+' B',samples('packedFlag'),samples('packedDispatch'),12);
  });
  const crops=parse(read(dir,'crops.jsonl'));
  for(const scene of scenes){
    const [base,reuse,probe]=crops.find(r=>r.scene===scene).samples;
    rows.push(pair(scene+' reuseCrop',base,reuse,8),pair(scene+' probeCrop',base,probe,8));
  }
  return rows;
}

function report(dir) {
  const info=JSON.parse(read(dir,'environment.json'));
  assert.equal(info.kit,kit,'Different input or script manifest');
  assert.equal(info.action,'--native','Code inspection has no timing results');
  const rows=summarize(dir);
  console.log('## '+[info.cpu,info.os,info.arch,info.node,'V8 '+info.v8].join(' · ')+'\n');
  console.log('| Test | Base ms | Trial ms | Paired change | Faster pairs |');
  console.log('|---|---:|---:|---:|---:|');
  for(const r of rows)
    console.log('| '+[r.label,r.base.toFixed(3),r.trial.toFixed(3),r.delta.toFixed(1)+'%',r.wins+'/'+r.count].join(' | ')+' |');
  console.log();
}

// Keep relative offsets. Drop absolute addresses, source paths and embedded objects.
function listings(text,save) {
  for(const fn of ['packedFlag','packedDispatch']){
    const block=text.split('--- Optimized code ---').findLast(b=>
      b.includes('name = '+fn+'\n')&&b.includes('kind = TURBOFAN_JS'));
    if(!block){
      console.error('No TurboFan listing for '+fn+' on this build');
      continue;
    }
    const lines=block.split('Source positions:')[0].split('\n');
    const ops=[];
    for(const line of lines){
      const match=line.match(/^0x[\da-f]+\s+([\da-f]+)\s+[\da-f]+\s+(.+)/);
      if(!match) continue;
      const asm=match[2].split(';;')[0].split('(addr')[0].trim()
        .replace(/0x[\da-f]{9,}/gi,'<address>');
      if(asm) ops.push(match[1].padStart(5)+'  '+asm);
    }
    if(ops.length) save(fn+'.txt',[fn+' TurboFan '+process.arch,
      lines.find(l=>l.startsWith('Instructions (size')), ...ops,''].join('\n'));
    else console.error('Unrecognized instruction format for '+fn);
  }
}

function run(dir) {
  const cpu=cpus()[0]?.model || 'unknown';
  const translated=process.platform==='darwin' && process.arch==='x64' &&
    (/Apple/i.test(cpu) || spawnSync('/usr/sbin/sysctl',['-n','sysctl.proc_translated'],
      {encoding:'utf8'}).stdout?.trim()==='1');
  if(action==='--native' && translated) throw Error('Rosetta detected. Use --code-only.');
  if(process.env.NODE_OPTIONS || process.execArgv.length)
    throw Error('Run plain node without NODE_OPTIONS or tracing flags.');
  for(const line of manifest.trimEnd().split('\n')){
    const [expected,path]=line.split('  ');
    assert.equal(hash(readFileSync(resolve(root,path))),expected,path);
  }
  mkdirSync(dir);
  const save=(name,data)=>writeFileSync(resolve(dir,name),data);
  const info={kit,action,translated,cpu,os:process.platform,release:release(),arch:process.arch,
    node:process.version,v8:process.versions.v8,zlib:process.versions.zlib};
  save('environment.json',format(info));
  const env={...process.env};
  for(const key of ['CHECK_RGB','INFLATE_BOUND','PROFILE_BATCH','SUM_SAMPLES','NODE_V8_COVERAGE',
    'NODE_COMPILE_CACHE','FRESH_CALLER','NODE_DEBUG','NODE_DEBUG_NATIVE']) delete env[key];
  const node=(args,extra={})=>execFileSync(process.execPath,args,{cwd:root,encoding:'utf8',
    maxBuffer:16*1024*1024,env:{...env,...extra}});
  if(action==='--native'){
    save('dispatch.jsonl',blocks.map(n=>node(['arm-demo.mjs',String(n)])).join(''));
    save('crops.jsonl',node(['roundtrip.mjs','cadence','base','reuseCrop','probeCrop'],
      {BATCH_FRAMES:'24',SCENES:scenes.join(',')}));
    save('summary.json',format(summarize(dir)));
    report(dir);
    for(const mode of ['base','reuseCrop']){
      const log=node(['profile-scenes.mjs','cadence',resolve(dir,mode)],
        {PROFILE_WORKER:'./'+mode+'/lib/png-patch.js',SCENES:scenes.join(',')});
      save(mode+'.jsonl',log);
    }
  }
  const code=node(['--no-use-osr','--print-opt-code','--print-opt-code-filter=packed*','arm-demo.mjs','512']);
  listings(code,save);
  for(const training of ['hit','mixed']){
    const trace=node(['--trace-deopt','feedback-demo.mjs','first',training]);
    const reasons=trace.split('\n').filter(l=>l.includes('bailout')&&l.includes('JSFunction first '))
      .map(l=>l.match(/reason: ([^)]+)/)?.[1]||'unknown');
    save(training+'.json',format({training,reasons}));
  }
}

if(action==='--compare' && folders.length) {
  for(const dir of folders) report(dir);
} else if(['--native','--code-only'].includes(action)&&folders.length===1) {
  run(resolve(folders[0]));
} else {
  throw Error('Usage: node cross.mjs (--native|--code-only) NEW_DIR or --compare RESULT_DIR ...');
}
