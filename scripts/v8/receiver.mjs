import { appendFileSync } from 'node:fs';
// Real kitty PNG decoding in a separate process. Optionally include the VT parser.
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import assert from 'node:assert/strict';

export async function startReceiver(command) {
  const parse = process.env.KITTY_PARSER;
  const child = spawn(command, ['+runpy', parse ? 'import runpy; runpy.run_path('+JSON.stringify(fileURLToPath(new URL('./kitty-parser.py',import.meta.url)))+')' : `
import sys,json,time
from kitty.fast_data_types import load_png_data
print("ready",flush=True)
for line in sys.stdin:
    files = json.loads(line)
    start = time.process_time_ns()
    for path in files:
        with open(path,'rb') as f:
            load_png_data(f.read())
    print(time.process_time_ns()-start,flush=True)
`], {stdio:['pipe','pipe','inherit']});
  const lines = createInterface({input:child.stdout});
  const [ready] = await Promise.race([once(lines,'line'),once(child,'exit')]);
  assert.equal(ready,'ready');
  let pending, files = [], commands = '';
  child.on('exit', code => assert.equal(code,0));
  lines.on('line', line => {
    const callback = pending;
    pending = null;
    if (process.env.PARSER_SPANS) {
      const [cpu,wall]=line.split(' ').map(Number);
      assert.ok(Number.isFinite(cpu) && Number.isFinite(wall));
      callback(cpu/1e6,wall/1e6);
    } else callback(Number(line)/1e6);
  });
  process.stdout.write = chunk => {
    if (parse) commands += String(chunk);
    for (const [,head,payload] of String(chunk).matchAll(/\x1b_G([^;]+);([^\x1b]*)\x1b\\/g)) {
      if (head.includes('a=d')) continue;
      if (parse && process.env.WIRE_RGB) {
        if (head.startsWith('m=')) continue;
        assert.ok(head.includes('a=T') && head.includes('t=d'));
        files.push(null);
        continue;
      }
      assert.ok(head.includes('a=T') && (head.includes('t=f') || (parse && head.includes('t=s'))));
      files.push(Buffer.from(payload,'base64').toString());
    }
    return true;
  };
  return {
    send(count, done, data) {
      assert.ok(!pending);
      assert.equal(files.length,count);
      pending = done;
      const input = parse ? [commands,process.env.KITTY_PIXELS ? data : null] : files;
      if (process.env.CAPTURE_SHM) {
        const images = files.map((name, i) => {
          const bytes = globalThis.capture.get(name);
          globalThis.capture.delete(name);
          commands = commands.replace(Buffer.from(name).toString('base64'), '@'+i+'@');
          return bytes.toString('base64');
        });
        appendFileSync(process.env.CAPTURE_SHM, JSON.stringify([commands, images])+'\n');
      }
      commands = '';
      child.stdin.write(JSON.stringify(input)+'\n');
      files = [];
    },
    stop() {
      child.stdin.end();
    }
  };
}
