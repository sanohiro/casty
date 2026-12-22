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
parser.add_argument('--vary', action='store_true',
                    help='Vary the green channel on each click to prevent two-frame reuse')
parser.add_argument('--fine', action='store_true',
                    help='Poll every 1 ms and vary click intervals to avoid locking to a repaint period')
parser.add_argument('--reps', type=int, default=20)
parser.add_argument('browsers', nargs='*', help=', '.join(commands))
args = parser.parse_args()
if args.reps < 1 or any(name not in commands for name in args.browsers):
    parser.error('Use known browsers and a positive repetition count')
mux = args.tmux
size = 'width:32vw;height:48vh;left:10vw;top:8vh' if args.patch else 'inset:0'
color = ("(n%2 ? 'rgb(255,' : 'rgb(0,') + (n*73%256) + (n%2 ? ',0)' : ',255)')"
         if args.vary else "n%2?'#f20':'#08f'")
page = ('''<!doctype html><style>body {margin:0;background:#555}
#target {position:fixed;background:#08f;''' + size + '''}</style>
<div id=target>Latency test</div>
<script>let n=0;onclick=()=>{n++;document.querySelector('#target').style.background=''' + color + '''}</script>''').encode()


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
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

    def wait(red, seconds):
        start = time.monotonic()
        while time.monotonic() - start < seconds:
            image = lib.XGetImage(display, window, 200, 200, 1, 1, -1, 2)
            if not image:
                raise RuntimeError('No terminal image')
            pixel = lib.XGetPixel(image, 0, 0)
            lib.XDestroyImage(image)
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
        return times[2:]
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
        result = dict(browser=name, tmux=mux, patch=args.patch, fine=args.fine, vary=args.vary, large=args.large)
        try:
            with tempfile.TemporaryDirectory() as home:
                data = run(name, 'http://127.0.0.1:' + str(server.server_port), home)
            result.update(medianMs=round(statistics.median(data), 2),
                          p95Ms=sorted(data)[-1 - len(data) // 20] if len(data) >= 20 else None,
                          samplesMs=data)
        except (OSError, RuntimeError, sp.SubprocessError) as e:
            result.update(unmeasured=str(e))
        print(json.dumps(result), flush=True)
