"""Repeat the same pixels with and without exact compressed-frame recurrence."""
import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import zlib
from retention import build, root

lab = Path(sys.argv[1]).resolve()
v = subprocess.check_output(['node','-p','process.versions.node.split(".")[0]'],text=True).strip()


def chunk(data):
    return struct.pack('>I', len(data)) + b'IDAT' + data + struct.pack('>I', zlib.crc32(b'IDAT'+data))


def split_idat(png, cut, change_key):
    # Split well beyond the common prefix. Optionally preserve the last CRC.
    offsets = []
    pos = 33
    while png[pos+4:pos+8] == b'IDAT':
        offsets.append(pos)
        pos += 12 + int.from_bytes(png[pos:pos+4],'big')
    a,b,c = offsets[-3:]
    if change_key:
        joined = png[a+8:b-4] + png[b+8:c-4] + png[c+8:pos-4]
        assert len(joined)>cut+2
        return (png[:a]+chunk(joined[:1])+chunk(joined[1:2])+
                chunk(joined[2:-cut])+chunk(joined[-cut:])+png[pos:])
    data = png[a+8:b-4]
    assert 0 < cut < len(data) and a > 256*1024
    return png[:a]+chunk(data[:cut])+chunk(data[cut:])+png[b:]


with tempfile.TemporaryDirectory() as tmp:
    path = Path(tmp)
    build(path/'gated','gated')
    scenes = ['repeat','collision','different','steady']
    for mode in scenes:
        dest = path/mode
        dest.mkdir()
        seen = set()
        for i in range(48):
            src = 'cadenceStill' if mode=='steady' else 'cycleTwo'
            index = 0 if not i else 1+(i-1) % (23 if mode=='steady' else 12)
            png = (lab/'frames'/src/f'{index}.png').read_bytes()
            if i:
                png = split_idat(png,1 if mode=='repeat' else i,mode=='different')
                seen.add(png)
            (dest/f'{i}.png').write_bytes(png)
        assert len(seen) == (12 if mode=='repeat' else 47)
    subprocess.run(['node','scripts/v8/x64-check.mjs','kit/base',path/'gated'],cwd=root,check=True)
    with (lab/f'control{v}.jsonl').open('x') as out:
        subprocess.run(['node','kit/roundtrip.mjs',path,lab/'four',lab/'combined',path/'gated'],
                       cwd=root, env=dict(os.environ,SCENES=','.join(scenes),BATCH_FRAMES='48'),
                       stdout=out,check=True)
