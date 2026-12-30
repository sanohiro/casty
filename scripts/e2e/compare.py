"""Run on a dedicated Linux X11 display. No browser-specific instrumentation."""
import argparse
import ctypes as c
import http.server
import json
import os
from pathlib import Path
import shlex
import shutil
import statistics
import subprocess as sp
import tempfile
import threading
import time

commands = {'casty': ['casty'], 'tweb': ['tweb', 'open'],
            'terminal-browser': ['terminal-browser', 'open'], 'kittybrowser': ['kb']}
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--tmux', action='store_true')
parser.add_argument('--patch', action='store_true')
parser.add_argument('--large', action='store_true', help='Use a 1440x900 terminal window')
changes = parser.add_mutually_exclusive_group()
changes.add_argument('--motion', action='store_true',
                     help='Animate green continuously and count visible changes after the clicks')
changes.add_argument('--pan', action='store_true',
                     help='Scroll a textured background behind the animated patch')
changes.add_argument('--video', type=Path, help='Play a local WebM behind the patch and count visible video updates')
changes.add_argument('--vary', action='store_true',
                     help='Vary the green channel on each click to prevent two-frame reuse')
parser.add_argument('--fine', action='store_true',
                    help='Poll every 1 ms and vary click intervals to avoid locking to a repaint period')
parser.add_argument('--reps', type=int, default=20)
parser.add_argument('browsers', nargs='*', help=', '.join(commands))
args = parser.parse_args()
if args.reps < 1 or any(name not in commands for name in args.browsers):
    parser.error('Use known browsers and a positive repetition count')
video = args.video.read_bytes() if args.video else None
if args.pan or args.video:
    args.motion = args.patch = True
mux = args.tmux
size = 'width:32vw;height:48vh;left:10vw;top:8vh' if args.patch else 'inset:0'
script = """let n=0, frame=0;
const targetBox = document.querySelector('#target');
function paint(g) {
  targetBox.style.background = n%2 ? `rgb(255,${g},0)` : `rgb(0,${g},255)`;
}
"""
if args.pan:
    script += """const field = document.createElement('canvas');
    field.width = innerWidth + 512;
    field.height = innerHeight;
    document.body.prepend(field);
    field.style.position = 'fixed';
    const ctx = field.getContext('2d', {alpha:false});
    let seed = 941, offset = 0;
    for (let y=0; y<field.height; y+=8) {
      for (let x=0; x<field.width; x+=8) {
        seed = (Math.imul(seed,1664525)+1013904223)>>>0;
        ctx.fillStyle = '#' + (seed>>>8).toString(16).padStart(6,'0');
        ctx.fillRect(x,y,8,8);
      }
    }
    function pan() {
      offset = (offset+5)%512;
      field.style.transform = `translateX(-${offset}px)`;
    }
    """
if args.video:
    script += """const movie = document.createElement('video');
    movie.style.cssText = 'position:fixed;width:100%;height:100%;object-fit:cover';
    movie.muted = movie.loop = true;
    movie.src = '/movie.webm';
    document.body.prepend(movie);
    targetBox.style.background = '#555';
    onclick = () => { n++; paint(frame) };
    movie.requestVideoFrameCallback(function tick() {
      frame = (frame+73)%256;
      paint(frame);
      movie.requestVideoFrameCallback(tick);
    });
    movie.play();"""
elif args.motion:
    script += """onclick=()=>{n++; paint(frame)};
    requestAnimationFrame(function tick() {
      if (typeof pan === 'function') pan();
      frame=(frame+73)%256;
      paint(frame);
      requestAnimationFrame(tick);
    });"""
elif args.vary:
    script += 'onclick=()=>paint(++n*73%256)'
else:
    script += 'onclick=()=>paint(++n%2 ? 34 : 136)'
page = ('''<!doctype html><style>body {margin:0;background:#555}
#target {position:fixed;background:#08f;''' + size + '''}</style>
<div id=target>Latency test</div>
<script>''' + script + '''</script>''').encode()


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if video is not None and self.path == '/movie.webm':
            self.send_response(200)
            self.send_header('Content-Type', 'video/webm')
            self.send_header('Content-Length', str(len(video)))
            self.end_headers()
            self.wfile.write(video)
            return
        self.send_response(200)
        self.send_header('Content-Type', 'text/html')
        self.end_headers()
        self.wfile.write(page)

    def log_message(self, *_):
        pass


def sample(window):
    # Query a pixel away from the pointer. A color transition verifies that
    # the click was rendered, even when the browser uses patch overlays.
    lib = c.CDLL('libX11.so.6')
    ptr = c.c_void_p
    for name, result, types in [
        ('XOpenDisplay', ptr, [c.c_char_p]),
        ('XGetImage', ptr, [ptr, c.c_ulong, c.c_int, c.c_int, c.c_uint, c.c_uint, c.c_ulong, c.c_int]),
        ('XGetPixel', c.c_ulong, [ptr, c.c_int, c.c_int]),
        ('XDestroyImage', c.c_int, [ptr]),
        ('XCloseDisplay', c.c_int, [ptr]),
    ]:
        fn = getattr(lib, name)
        fn.argtypes, fn.restype = types, result
    lib.XFlush.argtypes = [ptr]
    button = c.CDLL('libXtst.so.6').XTestFakeButtonEvent
    button.argtypes = [ptr, c.c_uint, c.c_int, c.c_ulong]
    display = lib.XOpenDisplay(None)
    if not display:
        raise RuntimeError('X11 display unavailable')

    def read_pixel():
        image = lib.XGetImage(display, window, 200, 200, 1, 1, -1, 2)
        if not image:
            raise RuntimeError('No terminal image')
        pixel = lib.XGetPixel(image, 0, 0)
        lib.XDestroyImage(image)
        return pixel

    def wait(red, seconds):
        start = time.monotonic()
        while time.monotonic() - start < seconds:
            pixel = read_pixel()
            r, b = (pixel >> 16) & 255, pixel & 255
            if (red and r > 180 and b < 70) or (not red and b > 180 and r < 70):
                return
            time.sleep(.001 if args.fine else .004)
        raise TimeoutError('Missing red page marker' if red else 'Missing blue page marker')

    try:
        wait(False, 28)
        times = []
        for i in range(args.reps + 2):
            # Walk the same 21 offsets in every run, independently of the browser.
            time.sleep((240 + (13 * i) % 21) / 1000 if args.fine else .25)
            start = time.monotonic()
            button(display, 1, 1, 0)
            button(display, 1, 0, 0)
            lib.XFlush(display)
            try:
                wait(i % 2 == 0, 3)
            except TimeoutError as e:
                raise TimeoutError(f'{e} after click {i + 1} including warmups') from e
            times.append(round((time.monotonic() - start) * 1000, 1))
        rate = None
        if args.motion:
            previous = read_pixel()
            count = 0
            start = time.monotonic()
            while time.monotonic() - start < 3:
                time.sleep(.001)
                pixel = read_pixel()
                if (pixel ^ previous) & 0xff00:
                    count += 1
                previous = pixel
            if args.video and not count:
                raise RuntimeError('No visible video updates after the clicks')
            rate = round(count / (time.monotonic() - start), 1)
        return times[2:], rate
    finally:
        lib.XCloseDisplay(display)


def run(name, url, home):
    cmd = shlex.split(os.environ.get('BENCH_' + name.upper().replace('-', '_'), '')) or commands[name]
    if not shutil.which(cmd[0]):
        raise FileNotFoundError(cmd[0])
    env = dict(os.environ, HOME=home, TWEB_RUNTIME_DIR=home + '/tweb',
               XDG_RUNTIME_DIR=home, XDG_CONFIG_HOME=home + '/config',
               XDG_CACHE_HOME=home + '/cache', XDG_DATA_HOME=home + '/data')
    for k in ('TMUX', 'TMUX_PANE', 'SSH_CONNECTION', 'SSH_TTY', 'SSH_CLIENT', 'WAYLAND_DISPLAY'):
        env.pop(k, None)
    tmux = ['tmux', '-S', home + '/socket', '-f', '/dev/null']

    def tm(*args):
        return sp.check_output(tmux + list(args), env=env, text=True, timeout=5).strip()

    title = 'bench-' + Path(home).name
    if mux:
        tm('new-session', '-d', '-s', 'bench', 'sleep', '120')
    terminal = None
    try:
        child = ['env', '-u', 'DISPLAY', '-u', 'DBUS_SESSION_BUS_ADDRESS', *cmd, url]
        if mux:
            for k, v in [('allow-passthrough', 'on'), ('mouse', 'on'), ('status', 'off')]:
                tm('set', '-g', k, v)
        terminal = sp.Popen(['kitty', '--hold', '--config', 'NONE', '--title', title,
                             '-o', 'linux_display_server=x11', '-o', 'remember_window_size=no',
                             '-o', 'initial_window_width=' + ('1440' if args.large else '800'),
                             '-o', 'initial_window_height=' + ('900' if args.large else '600'),
                             *([*tmux, 'attach'] if mux else child)], env=env)
        win = sp.check_output(['xdotool', 'search', '--sync', '--onlyvisible', '--name', title],
                              timeout=8, text=True).splitlines()[0]
        sp.check_call(['xdotool', 'windowfocus', win, 'mousemove', '--window', win, '360', '300'])
        if mux:
            tm('respawn-pane', '-k', *child)
        return sample(int(win))
    finally:
        if mux:
            sp.run(tmux + ['kill-server'], env=env, stderr=sp.DEVNULL)
        if terminal:
            terminal.terminate()
            try:
                terminal.wait(timeout=5)
            except sp.TimeoutExpired:
                terminal.kill()
                terminal.wait()
        if name == 'tweb' and shutil.which('twebd'):
            sp.run(['twebd', 'stop', '--runtime-dir', home + '/tweb'], env=env, timeout=5,
                   stdout=sp.DEVNULL, stderr=sp.DEVNULL)


with http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    for name in args.browsers or commands:
        result = dict(browser=name, tmux=mux, patch=args.patch, fine=args.fine,
                      vary=args.vary, large=args.large, motion=args.motion, pan=args.pan)
        if args.video:
            result['video'] = args.video.name
        try:
            with tempfile.TemporaryDirectory() as home:
                data, rate = run(name, 'http://127.0.0.1:' + str(server.server_port), home)
            if args.motion:
                result.update(greenChangesPerSecond=rate)
            result.update(medianMs=round(statistics.median(data), 2),
                          p95Ms=sorted(data)[-1 - len(data) // 20] if len(data) >= 20 else None,
                          samplesMs=data)
        except (OSError, RuntimeError, sp.SubprocessError) as e:
            result.update(unmeasured=str(e))
        print(json.dumps(result), flush=True)
