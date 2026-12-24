"""Install exact comparison candidates beside the local corpus."""
from pathlib import Path
import sys,shutil
root=Path(sys.argv[1])
for variant in ('copyData','onRepeat'):
    dest=root/variant
    (dest/'lib').mkdir(parents=True,exist_ok=True)
    (dest/'package.json').write_text('{"type":"module"}')
    if not (dest/'node_modules').exists():
        (dest/'node_modules').symlink_to(Path('node_modules').resolve())
    shutil.copy('lib/trace.js',dest/'lib')
    source=Path('lib/cdp.js').read_text()
    old="msg.params.data = data.toString('latin1', start, end);"
    assert source.count(old)==1
    source=source.replace(old,"msg.params.data = payload(root,data,start,end);")
    # ws overwrites its receive buffer. Never retain a view into it.
    source+="""
function payload(root,data,start,end) {
  const length=end-start;
  if(length<262144 || length>2097152) return data.toString('latin1',start,end);
  const prior=root._payload;
  if(prior && prior.length===length && prior.compare(data,start,end)===0)
    return root._text;
  const text=data.toString('latin1',start,end);
  root._payload=POLICY ? Buffer.from(data.subarray(start,end)) : null;
  root._text=text;
  return text;
}
""".replace('POLICY','true' if variant=='copyData' else 'text===root._text')
    (dest/'lib/cdp.js').write_text(source)
dest=root/'sampleData'
(dest/'lib').mkdir(parents=True,exist_ok=True)
(dest/'package.json').write_text('{"type":"module"}')
if not (dest/'node_modules').exists():
    (dest/'node_modules').symlink_to(Path('node_modules').resolve())
shutil.copy('lib/trace.js',dest/'lib')
source=Path('lib/cdp.js').read_text().replace(old,"msg.params.data = payload(root,data,start,end);")
(dest/'lib/cdp.js').write_text(source+'\n'+Path('scripts/v8/cdp-sample.mjs').read_text())
dest=root/'streak'
shutil.copytree('lib',dest/'lib',dirs_exist_ok=True)
(dest/'package.json').write_text('{"type":"module"}')
if not (dest/'node_modules').exists():
    (dest/'node_modules').symlink_to(Path('node_modules').resolve())
source=Path('lib/cdp.js').read_text().replace(old,"msg.params.data = msg.sessionId ? data.toString('latin1',start,end) : payload(root,data,start,end);")
source=source.replace("    this._ws.on('close', () => {","""    this._ws.on('close', () => {
      if(this._streak?.timer) clearTimeout(this._streak.timer);
      this._streak=null;""")
(dest/'lib/cdp.js').write_text(source+'\n'+Path('scripts/v8/cdp-streak.mjs').read_text())
