"""Measure the shape change independently of JIT traces and sampling."""
import collections, json, os, pathlib, re, subprocess, tempfile, sys
here=pathlib.Path(__file__).resolve().parent
src=pathlib.Path(sys.argv[1]).resolve()
out=pathlib.Path(sys.argv[2]).resolve()
out.mkdir(parents=True,exist_ok=False)
def node(folder,*flags,profile=False):
    cmd=['node',*flags,str(here/'worker.mjs'),str(folder)]
    if profile: cmd.append(str(out/'worker.cpuprofile'))
    return subprocess.check_output(cmd,text=True,cwd=out,timeout=120)
def report(**kwargs):
    print(json.dumps(kwargs),flush=True)
def analyze(file):
    obj=json.loads(file.read_text())
    nodes={n['id']:n for n in obj['nodes']}
    parents={ch:n['id'] for n in nodes.values() for ch in n.get('children',[])}
    groups=collections.Counter()
    for key in obj['samples']:
        stack=[]
        while key in nodes:
            stack.append(nodes[key]['callFrame']['functionName'])
            key=parents.get(key)
        if 'processChunkSync' in stack and 'decode' in stack: group='zlib_decode'
        elif 'processChunkSync' in stack and 'crop' in stack:group='zlib_crop'
        elif 'compareOffset' in stack:group='compareOffset'
        elif stack[0] in ('(idle)','(garbage collector)','postMessage'):group=stack[0]
        else:group='other'
        groups[group]+=1
    report(samples=len(obj['samples']),counts=groups)
with tempfile.TemporaryDirectory() as td:
    folder=pathlib.Path(td)
    (folder/'lib').mkdir()
    (folder/'package.json').write_text('{"type":"module"}')
    js=(src/'lib/png-patch.js').read_text()
    old='height, stride, filter };'
    assert js.count(old)==1
    (folder/'lib/png-patch.js').write_text(js.replace(old,'height, stride, filter, prefixes: undefined };'))
    variants={'original':src,'shape':folder}
    for name,path in variants.items():
        trace=node(path,'--trace-file-names','--trace-opt','--trace-deopt','--trace-deopt-verbose',
                   '--trace-protector-invalidation')
        lines=trace.splitlines()
        selected=[]
        for i,line in enumerate(lines):
            if 'png-patch.js' in line and 'bailout ' in line:
                selected.extend(lines[i:i+2])
            if 'png-patch.js' in line and 'completed optimizing' in line: selected.append(line)
        locations=re.findall(r'png-patch.js:(\d+:\d+)>','\n'.join(selected))
        (out/(name+'.txt')).write_text(('\n'.join(selected)+'\n').replace(str(path),'<casty>'))
        report(version=name,deopt_sites=locations)
    if '--no-profile' not in sys.argv[3:]:
        node(src,profile=True)
        analyze(out/'worker.cpuprofile')
    for r in range(3):
        for k in list(variants)[::(-1 if r%2 else 1)]:
            info=json.loads(node(variants[k]).split('RESULT ')[-1])
            report(run=r+1,variant=k,**info)
