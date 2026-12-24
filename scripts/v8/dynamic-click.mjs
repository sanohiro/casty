// Send SGR reports only to this private PTY. Browser timestamps identify
// the page's mousedown handler. No physical keyboard or display timing.
import {createServer} from 'node:http';
import {spawn,execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,readFileSync,readdirSync,writeFileSync,openSync,closeSync,constants,rmSync} from 'node:fs';
import {resolve} from 'node:path';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {findChrome} from '../../lib/chrome.js';
const [root,mode,round]=process.argv.slice(2);
// Replay the same nonperiodic timings within a pair. Fixed 115 ms
// probes can repeatedly coincide with a particular paint phase.
const jitter=process.argv[5]==='jitter';
let seed=+round;
const home=mkdtempSync(resolve(root,'pty-'));
const fifo=resolve(home,'fifo');
mkdirSync(resolve(home,'.casty'));
writeFileSync(resolve(home,'.casty/config.json'),JSON.stringify({headlessShellPath:findChrome().bin,adaptiveResolution:false}));
execFileSync('mkfifo',[fifo]);
const html=`<!DOCTYPE html><style>body{margin:0}canvas{display:block}</style><canvas></canvas>
<script>
const c=document.querySelector('canvas'),g=c.getContext('2d');
c.width=innerWidth;c.height=innerHeight;
let state=123,frame=0;
const a=g.createImageData(c.width,c.height);
for(let i=0;i<a.data.length;i+=4){
 state=(Math.imul(state,1664525)+1013904223)>>>0;
 a.data[i]=110+(state>>>27);a.data[i+1]=90;a.data[i+2]=140;a.data[i+3]=255;
}
g.putImageData(a,0,0);
let old=0;
setInterval(()=>{
 if(old)g.putImageData(a,0,0,0,old,c.width,12);
 old=Math.floor(c.height*(.5+.08*(frame++%5)));
 g.fillStyle='rgb('+((frame*7)%255)+',120,40)';
 g.fillRect(40,old,c.width-80,12);
},42);
let n=0;
addEventListener('mousedown',()=>fetch('/hit/'+(++n)+'/'+Date.now()));
</script>`;
const hits=new Map();
const server=createServer((req,res)=>{
  const m=req.url.match(/^\/hit\/(\d+)\/(\d+)$/);
  if(m)hits.set(+m[1],+m[2]);
  res.setHeader('Content-Type','text/html');res.end(m?'':html);
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const env={...process.env};
for(const key of ['SSH_CONNECTION','SSH_CLIENT','SSH_TTY','TMUX','TERM_PROGRAM'])delete env[key];
const proc=spawn('/Applications/kitty.app/Contents/MacOS/kitty',['--config','NONE','--start-as=minimized',
  '-o','font_size=8','-o','initial_window_width=130c','-o','initial_window_height=41c',
  '-o','remember_window_size=no','-o','confirm_os_window_close=0','-o','macos_quit_when_last_window_closed=yes',
  '/usr/bin/python3',resolve('scripts/e2e/relay.py'),fifo,'--','/usr/bin/env','HOME='+home,
  'CASTY_TRACE_MOUSE=1','CASTY_TRACE_DIR='+home,'CASTY_TRANSPORT=file','CASTY_PARTIAL=1',
  process.execPath,resolve(root,mode,'bin/casty.js'),'http://127.0.0.1:'+server.address().port+'/'],{env,stdio:'ignore'});
const quit=once(proc,'exit');
function send(input){
  const fd=openSync(fifo,constants.O_WRONLY|constants.O_NONBLOCK);
  try{writeFileSync(fd,JSON.stringify({input})+'\n');}finally{closeSync(fd);}
}
function trace(){
  return readdirSync(home).filter(s=>s.endsWith('.jsonl')).flatMap(s=>
    readFileSync(resolve(home,s),'utf8').split('\n').slice(0,-1).map(JSON.parse));
}
try{
  for(let i=0;i<140 && !trace().some(e=>e.event==='frame-sent');i++)await sleep(100);
  if(!trace().some(e=>e.event==='frame-sent'))throw Error('No frames');
  await sleep(600);
  const probes=[],start=Date.now();
  for(let i=0;i<(jitter?48:24);i++){
    const y=65+i*(jitter?3:6);
    probes.push({at:Date.now(),y});
    send('\x1b[<0;90;'+y+'M\x1b[<0;90;'+y+'m');
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    await sleep(jitter?75+seed%81:115);
  }
  const end=Date.now();
  await sleep(300);
  const events=trace(),sent=events.filter(e=>e.event==='frame-sent' && e.at>=start && e.at<end);
  const reports=events.filter(e=>e.event==='mouse-report' && e.button===0 && !e.release);
  if(round==='0')console.error(events.filter(e=>e.event==='patch-backoff'||e.event==='screencast-viewport').slice(-6),sent[0]);
  const dispatch=probes.map(p=>{const r=reports.find(e=>e.y===p.y);return r?r.at-p.at:null;});
  const page=probes.map((p,i)=>hits.has(i+1)?hits.get(i+1)-p.at:null);
  console.log(JSON.stringify({...(jitter?{jitter:true}:{}),mode,node:process.version,round:+round,dispatch,page,frames:sent.length,
    patches:sent.filter(e=>e.patch).length,wall:end-start,backoffs:events.filter(e=>e.event==='patch-backoff').length}));
}finally{
  try{send('\x11');}catch{}
  const timer=setTimeout(()=>proc.kill(),6000);
  await quit;clearTimeout(timer);
  server.close();rmSync(home,{recursive:true,force:true});
}
