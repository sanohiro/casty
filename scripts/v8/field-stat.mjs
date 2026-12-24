import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
const root=process.argv[2];
for(const file of readdirSync(root).filter(f=>f.endsWith('.json'))){
  const frames=JSON.parse(readFileSync(join(root,file)));
  let prev,run=0;
  const phases={};
  for(const {phase,pos,data} of frames){
    const r=phases[phase]??={events:0,chars:0,same:0,hit:0,copy:0,moved:0,pairs:0};
    r.events++;r.chars+=data.length;
    const same=data===prev?.data;
    const eligible=data.length>=262144 && data.length<=2097152;
    if(eligible && run>=6 && !same)run=0;
    run=eligible?(data.length===prev?.data.length?run+1:1):0;
    if(run===6)r.copy++;
    if(run>6 && same)r.hit++;
    if(same)r.same++;
    else if(prev && pos!==prev.pos)r.moved++;
    else if(prev && data.length>=32768)r.pairs++;
    prev={pos,data};
  }
  console.log(JSON.stringify({file,phases}));
}
