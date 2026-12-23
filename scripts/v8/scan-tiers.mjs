// The cap applies to the entire process. It does not pin a function to a tier.
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const file=fileURLToPath(new URL('./scan-cold.mjs',import.meta.url));
const methods=process.env.COMPARE_BYTES?['bytes','view']:['native','view'];
const cases=[0,1,2,3].flatMap(cap=>methods.map(method=>({cap,method})));
for(let r=0;r<8;r++)for(let i=0;i<8;i++){
  const {cap,method}=cases[(r+i)%8];
  const child=spawnSync(process.execPath,['--max-opt='+cap,file,process.argv[2],method,String(r+1)],
    {encoding:'utf8',env:{...process.env,ROTATE_SCAN:''}});
  assert.equal(child.status,0,child.stderr);
  const row=JSON.parse(child.stdout);
  console.log(JSON.stringify({cap,...row}));
}
