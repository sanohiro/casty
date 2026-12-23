"""Build a nonrepeating prefix counterexample from the fixed Chrome captures."""
from pathlib import Path
import random
import struct
import sys
import zlib

root, dest = map(Path,sys.argv[1:])
dest.mkdir()
portable = str(root)=='--portable'
if portable:
    # Provide an independent, checkout-only pair for cross-machine work.
    # Repeat random bytes within each row to stay under the transfer cap.
    rng = random.Random(103)
    header_png = (Path(__file__).resolve().parents[2]/'kit/cadence/cadenceFull/0.png').read_bytes()
    header,footer = header_png[:33],header_png[-12:]
for name in ['frames/film','frames/pan','frames/hud','frames/ad','harbor/harborLane','fresh/freshStill']:
    if not portable:
        (dest/Path(name).name).symlink_to((root/name).resolve())
for name in ['topOnly','allRows']:
    (dest/name).mkdir()


def chunk(data):
    return struct.pack('>I',len(data))+b'IDAT'+data+struct.pack('>I',zlib.crc32(b'IDAT'+data))


def pack(raw):
    body = zlib.compress(raw,1)
    return header+b''.join(chunk(body[i:i+4096]) for i in range(0,len(body),4096))+footer


for i in range(24):
    if portable:
        raw = b''.join(b'\x02'+rng.randbytes(1280)*3 for _ in range(720))
    else:
        png = (root/f'frames/pan/{i}.png').read_bytes()
        header,footer = png[:33],png[-12:]
        cursor = 33
        body = bytearray()
        while png[cursor+4:cursor+8]==b'IDAT':
            n = int.from_bytes(png[cursor:cursor+4],'big')
            body.extend(png[cursor+8:cursor+8+n])
            cursor += n+12
        raw = zlib.decompress(body)
    stride = 3841
    assert len(raw)==stride*720 and set(raw[::stride])=={2}
    if i==0:
        base = raw
    # Re-anchor the first stationary Up row so changes above it cannot
    # propagate down the image. Leave every later filtered byte untouched.
    cut = stride*72
    boundary = bytearray(base[cut:cut+stride])
    for y in range(0,cut,stride):
        for x in range(1,stride):
            boundary[x] = (boundary[x]+base[y+x]-raw[y+x]) & 255
    top = pack(raw[:cut]+boundary+base[cut+stride:])
    whole = pack(raw)
    assert top[:4141]==whole[:4141]
    (dest/f'topOnly/{i}.png').write_bytes(top)
    (dest/f'allRows/{i}.png').write_bytes(whole)

for scene in dest.iterdir():
    assert len({(scene/f'{i}.png').read_bytes() for i in range(24)})==24,scene
