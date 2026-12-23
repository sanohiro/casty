"""Package the cadence replay for a machine with only Node installed."""
import argparse
import hashlib
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import zlib


HERE = Path(__file__).resolve().parent
REVISION = 'b0774960215e2ded4a014acd49fe7033bfb70cd4'
SCRIPTS = ('roundtrip.mjs', 'rgb.mjs', 'arm-demo.mjs', 'feedback-demo.mjs',
           'profile-scenes.mjs', 'cross.mjs')
WORKER = 'lib/png-patch.js'


def git_file(name):
    return subprocess.check_output(['git', 'show', f'{REVISION}:{name}'], cwd=HERE)


def code():
    files = {name: (HERE / name).read_bytes() for name in SCRIPTS}
    files['LICENSE'] = git_file('LICENSE')
    files['package.json'] = b'{"private":true,"type":"module"}\n'
    # Run the same generator as the original study. Keep only its three workers.
    with tempfile.TemporaryDirectory() as work:
        subprocess.run([sys.executable, '-I', HERE / 'crop_cache.py', work], check=True)
        for variant in ('base', 'reuseCrop', 'probeCrop'):
            name = f'{variant}/{WORKER}'
            files[name] = (Path(work) / name).read_bytes()
    if files[f'base/{WORKER}'] != git_file(WORKER):
        raise ValueError('crop_cache.py generated a different baseline')
    return files


def scanlines(png, path):
    # Chrome's 1280x720 RGB8 output has only IHDR, IDAT and IEND. Reject
    # metadata, trailing bytes and profiles instead of rewriting the fixtures.
    header = bytes.fromhex('89504e470d0a1a0a 0000000d 49484452 00000500 000002d0 0802000000 401f4a01')
    end = bytes.fromhex('00000000 49454e44 ae426082')
    if not png.startswith(header) or not png.endswith(end):
        raise ValueError(f'expected a 1280x720 RGB8 PNG in {path}')
    pos, limit = len(header), len(png) - len(end)
    payload = bytearray()
    while pos < limit:
        size = int.from_bytes(png[pos:pos+4], 'big')
        stop = pos + 8 + size
        if stop + 4 > limit or png[pos+4:pos+8] != b'IDAT':
            raise ValueError(f'unexpected PNG chunk in {path}')
        if zlib.crc32(png[pos+4:stop]) != struct.unpack_from('>I', png, stop)[0]:
            raise ValueError(f'invalid PNG checksum in {path}')
        payload.extend(png[pos+8:stop])
        pos = stop + 4
    stride = 1280 * 3 + 1
    decoder = zlib.decompressobj()
    rows = decoder.decompress(payload, stride * 720 + 1)
    if (not decoder.eof or decoder.unused_data or len(rows) != stride * 720
            or rows[0] not in (0, 2) or rows[::stride] != rows[:1] * 720):
        raise ValueError(f'invalid or unsupported scanlines in {path}')
    return rows


def frames(capture):
    # In scenes.mjs the upper marker moves every frame. Only the lower
    # photograph changes at the scene-specific cadence, starting at frame 1.
    names = [f'{i}.png' for i in range(24)]
    marker, photo = {}, {}
    for scene, period in [('cadenceFull', 1), ('cadenceHalf', 2),
                          ('cadenceSlow', 6), ('cadenceStill', 24)]:
        folder = capture / scene
        if folder.is_symlink() or {p.name for p in folder.glob('*.png')} != set(names):
            raise ValueError(f'expected 0.png through 23.png in {folder}')
        for i, name in enumerate(names):
            path = folder / name
            if path.is_symlink() or not path.is_file() or path.stat().st_size > 3 * 1024 * 1024:
                raise ValueError(f'invalid input file {path}')
            png = path.read_bytes()
            rows = scanlines(png, path)
            split = 550 * (1280 * 3 + 1)
            step = (i + period - 1) // period
            for states, key, data in [(marker, i, rows[:split]), (photo, step, rows[split:])]:
                digest = hashlib.sha256(data).digest()
                if states.setdefault(key, digest) != digest:
                    raise ValueError(f'unexpected cadence in {path}')
            yield f'cadence/{scene}/{name}', png
    if len(set(marker.values())) != 24 or len(set(photo.values())) != 24:
        raise ValueError('expected 24 distinct marker and photograph positions')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('capture', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    if args.output.exists() or args.output.is_symlink():
        parser.error('output must be a new directory')
    try:
        files = code()
        files.update(frames(args.capture))
        args.output.mkdir(parents=True)
        lines = []
        for name, data in sorted(files.items()):
            target = args.output / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
            lines.append(f'{hashlib.sha256(data).hexdigest()}  {name}\n')
        (args.output / 'SHA256SUMS').write_text(''.join(lines), encoding='ascii')
    except (OSError, ValueError, zlib.error, subprocess.CalledProcessError) as error:
        parser.error(str(error))


if __name__ == '__main__':
    main()
