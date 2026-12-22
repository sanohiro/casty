"""Measure casty's inline output through a PTY, without a terminal renderer."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import pty
import select
import struct
import subprocess
import sys
import tempfile
import termios
import time

ROOT = Path(__file__).resolve().parents[2]
PAGE = """<!doctype html><style>body{margin:0;overflow:hidden}canvas{width:100vw;height:100vh}</style>
<canvas width="1600" height="1200"></canvas><script>
const ctx = document.querySelector('canvas').getContext('2d');
const noise = ctx.createImageData(900, 200);
let seed = 3;
for (let i = 0; i < noise.data.length; i++) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  noise.data[i] = i % 4 === 3 ? 255 : seed >>> 24;
}
function draw(x, y) {
  ctx.fillStyle = '#406080';
  ctx.fillRect(0, 0, 1600, 1200);
  ctx.putImageData(noise, x, 60);
  ctx.fillStyle = '#f90';
  ctx.fillRect(y, 850, 48, 48);
}
draw(0, 0);
onkeydown = e => {
  if (!['p','s','r'].includes(e.key)) return;
  const start = performance.now();
  let last = -1;
  requestAnimationFrame(function animate() {
    const tick = Math.floor((performance.now() - start) / 33);
    if (tick >= MAX_TICKS) return draw(0, 0);
    if (tick !== last) draw(e.key === 's' ? 0 : tick % 121 * 5, tick % 121 * 10);
    last = tick;
    requestAnimationFrame(animate);
  });
};
</script>"""
DA1 = b'\x1b[c'


def cpu_times(home, sender):
    # The host detaches from the terminal. Follow only this temporary profile.
    host, = (home / '.casty/profile/.casty-windows').glob('*-active')
    children, times = {}, {}
    rows = subprocess.check_output(['ps', '-axo', 'pid=,ppid=,time='], text=True)
    for line in rows.splitlines():
        pid, parent, cpu = line.split()
        children.setdefault(int(parent), []).append(int(pid))
        times[int(pid)] = cpu
    result = {}
    pending = [sender, int(host.name.split('-')[0])]
    while pending:
        pid = pending.pop()
        result[pid] = sum(float(n) * 60**i for i, n in enumerate(reversed(times[pid].split(':'))))
        pending.extend(children.get(pid, []))
    return result


def measure(proc, fd, home, mbps, recovery, steady):
    tail = b''
    replies = []
    ready = time.monotonic()
    first = None
    results = []
    scenes = ('startup', 'recovery') if recovery else ('startup', 'square', 'pan')
    for scene in scenes:
        start = time.monotonic()
        stamp = time.time() * 1000
        warmup = 3 if steady else 0
        duration = 8 if scene == 'recovery' else 4 + warmup
        end = start + duration
        next_input = end if steady else start + .4
        before = after = None
        if scene != 'startup':
            os.write(fd, scene[0].encode())
        size = count = 0
        while True:
            now = time.monotonic()
            if proc.poll() is not None:
                raise RuntimeError((home / 'log').read_text())
            if scene == 'startup':
                if first and now > first + 2.6:
                    break
                if now > start + 12:
                    raise RuntimeError('No initial frame: ' + (home / 'log').read_text())
            elif now > end + 2.6:
                break
            elif steady and sys.platform == 'darwin':
                if before is None and now >= start + warmup:
                    before = cpu_times(home, proc.pid)
                if after is None and now >= end:
                    after = cpu_times(home, proc.pid)
            elif next_input <= now < end:
                # Keep the motion stream active without changing page content.
                os.write(fd, b'\x1b[<35;50;20M')
                next_input += .4
            while replies and replies[0] <= now:
                replies.pop(0)
                os.write(fd, b'\x1b[?1;2c')
                if start + warmup <= now < end:
                    count += 1
            if ready > now:
                time.sleep(min(ready - now, .001))
                continue
            if not select.select([fd], [], [], .003)[0]:
                continue
            data = os.read(fd, 65536)
            now = time.monotonic()
            if start + warmup <= now < end:
                size += len(data)
            # In the recovery run, remove the bottleneck while the pan continues.
            if scene == 'recovery' and now >= start + 2:
                mbps = 0
            if mbps:
                ready = max(now - .001, ready) + len(data) * 8 / (mbps * 1e6)
            buf = tail + data
            if b'\x1b[16t' in buf and not first:
                os.write(fd, b'\x1b[6;30;16t\x1b[4;1230;1600t')
            if b'\x1b_Ga=T' in buf and first is None:
                first = now
            replies.extend([max(ready, now) + (.010 if mbps else 0)] * buf.count(DA1))
            # Keep incomplete query prefixes even across single-byte reads.
            tail = buf[-2:] if first else buf[-5:].split(DA1)[-1]
        if scene == 'startup':
            continue
        events = [json.loads(line) for line in next(home.glob('casty-mouse-*.jsonl')).read_text().splitlines()]
        viewport = next(e for e in events if e['event'] == 'viewport')
        assert (viewport['width'], viewport['height'], viewport['zoom']) == (800, 600, 2), viewport
        changes = [e for e in events if e['event'] == 'viewport-scale' and e['at'] >= stamp]
        scales = [e['scale'] for e in changes]
        sample = [e for e in events if stamp + warmup * 1000 <= e['at'] < stamp + duration * 1000]
        frames = [e for e in sample if e['event'] == 'frame-sent']
        assert frames and all(f['transport'] == 'inline' for f in frames)
        assert not scales or scales[-1] == 1, scales
        result = dict(scene=scene, replies=count, MB=round(size / 1e6, 3),
                      frames=len(frames), patches=sum(bool(f.get('patch')) for f in frames),
                      superseded=sum(e.get('reason') == 'superseded' and e['event'] == 'frame-skipped' for e in sample),
                      backoffs=[e['reason'] for e in sample if e['event'] == 'patch-backoff'],
                      scales=scales, changeMs=[round(e['at'] - stamp) for e in changes])
        if before is not None:
            result['cpuSeconds'] = round(sum(after[p] - before[p] for p in before.keys() & after.keys()), 3)
            result['changedPids'] = len(before.keys() ^ after.keys())
        results.append(result)
    return results


def run(mbps, partial, adaptive, recovery, steady):
    with tempfile.TemporaryDirectory() as temp:
        home = Path(temp)
        page = home / 'scene.html'
        page.write_text(PAGE.replace('MAX_TICKS', '242' if recovery else '215' if steady else '121'))
        (home / '.casty').mkdir()
        (home / '.casty/browsers').symlink_to(Path.home() / '.casty/browsers')
        env = dict(os.environ, HOME=temp, CASTY_TRACE_MOUSE='1', CASTY_TRACE_DIR=temp,
                   CASTY_PARTIAL=str(partial), CASTY_ADAPTIVE_RESOLUTION=str(adaptive),
                   CASTY_TRANSPORT='inline', TMUX='', TERM_PROGRAM='pty', TERM='xterm-256color')
        cmd = ['node', 'bin/casty.js']
        if env.get('CASTY_TEST_HEADLESS_SHELL'):
            cmd.extend(['--headless-shell', env['CASTY_TEST_HEADLESS_SHELL']])
        master, slave = pty.openpty()
        try:
            fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 41, 100, 1600, 1230))
            with (home / 'log').open('w') as log, subprocess.Popen(cmd + [page.as_uri()], cwd=ROOT,
                    env=env, stdin=slave, stdout=slave, stderr=log) as proc:
                try:
                    return measure(proc, master, home, mbps, recovery, steady)
                finally:
                    os.write(master, b'\x11')
                    deadline = time.monotonic() + 5
                    while proc.poll() is None and time.monotonic() < deadline:
                        if select.select([master], [], [], .05)[0]:
                            os.read(master, 65536)
                    if proc.poll() is None:
                        proc.kill()
                        raise RuntimeError('casty did not exit')
        finally:
            os.close(master)
            os.close(slave)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--runs', type=int, default=1)
    parser.add_argument('--mbps', type=float, nargs='+', default=[40, 0])
    scenario = parser.add_mutually_exclusive_group()
    scenario.add_argument('--recovery', action='store_true', help='release the 40 Mbit/s limit after two seconds')
    scenario.add_argument('--steady', action='store_true',
                          help='compare adaptive off/on without pointer input in seconds 3–7, including CPU time on macOS')
    args = parser.parse_args()
    if args.runs < 1 or any(rate < 0 for rate in args.mbps):
        parser.error('use positive runs and nonnegative rates')
    for i in range(args.runs):
        for rate in ([40] if args.recovery else args.mbps):
            modes = [(1, 1)] if args.recovery else [(1, 0), (1, 1)] if args.steady else [(0, 0), (1, 0), (1, 1)]
            for partial, adaptive in modes[::-1] if i % 2 else modes:
                print(json.dumps(dict(run=i + 1, mbps=rate, partial=partial, adaptive=adaptive,
                                     results=run(rate, partial, adaptive, args.recovery, args.steady))), flush=True)
