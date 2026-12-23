"""Construct independent late-onset and narrow motion from the portable pan."""
from pathlib import Path
import struct
import sys
import zlib

root=Path(sys.argv[1])
stride=3841


def idat(body):
    for i in range(0,len(body),4096):
        block=b'IDAT'+body[i:i+4096]
        yield struct.pack('>I',len(block)-4)+block+struct.pack('>I',zlib.crc32(block))


def unpack(png):
    offset=33
    body=bytearray()
    while png[offset+4:offset+8]==b'IDAT':
        size=int.from_bytes(png[offset:offset+4],'big')
        body.extend(png[offset+8:offset+8+size])
        offset+=size+12
    return zlib.decompress(body)


# Up depends only on the row above. Splicing a changing suffix leaves
# all preceding rows intact, including the complete sampled prefix at 14.
base=unpack((root/'allRows/0.png').read_bytes())
for start in (4,7,9,14,36):
    dest=root/f'after{start}'
    dest.mkdir()
    cut=start*18*stride
    for i in range(24):
        png=(root/f'allRows/{i}.png').read_bytes()
        raw=unpack(png)
        assert len(raw)==len(base)==720*stride and set(raw[::stride])=={2}
        body=zlib.compress(base[:cut]+raw[cut:],1)
        (dest/f'{i}.png').write_bytes(png[:33]+b''.join(idat(body))+png[-12:])
