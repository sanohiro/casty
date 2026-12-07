#!/usr/bin/env python3
"""Run a command in a pty inside the real terminal and relay all bytes.

The e2e harness injects input through a control FIFO (one JSON object per
line) instead of synthesizing OS key events, so it needs no Accessibility
permission and never touches the user's focused window:
  {"input": "<string>"}            bytes for the child, as if typed
  {"resize": [dcols, drows]}       resize the child pty relative to the real
                                   size (sends SIGWINCH); null restores it
Terminal replies (size queries, DA1, Kitty graphics) flow back unchanged.
Usage: relay.py CONTROL_FIFO -- command [args...]
"""
import fcntl, json, os, pty, select, signal, struct, sys, termios, tty

fifo, cmd = sys.argv[1], sys.argv[sys.argv.index('--') + 1:]


def winsize(fd):
    return struct.unpack('HHHH', fcntl.ioctl(fd, termios.TIOCGWINSZ, b'\0' * 8))


def set_winsize(fd, rows, cols, xpix, ypix):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, xpix, ypix))


rows, cols, xpix, ypix = winsize(1)
pid, master = pty.fork()
if pid == 0:
    os.execvp(cmd[0], cmd)

set_winsize(master, rows, cols, xpix, ypix)
override = None  # (dcols, drows) set by the harness, relative to the real size


def on_winch(*_):
    r, c, x, y = winsize(1)
    if override:
        # Pixels shrink with the cells, as in a real smaller window or pane
        nc, nr = c + override[0], r + override[1]
        x, y = x * nc // c if c else x, y * nr // r if r else y
        c, r = nc, nr
    set_winsize(master, r, c, x, y)
    os.kill(pid, signal.SIGWINCH)


signal.signal(signal.SIGWINCH, on_winch)
saved = termios.tcgetattr(0)
tty.setraw(0)
# O_RDWR keeps the FIFO open, so writers coming and going never cause EOF
ctl = os.open(fifo, os.O_RDWR | os.O_NONBLOCK)
pending = b''
try:
    while True:
        try:
            ready, _, _ = select.select([0, master, ctl], [], [])
        except InterruptedError:
            continue
        if master in ready:
            try:
                data = os.read(master, 65536)
            except OSError:
                break
            if not data:
                break
            os.write(1, data)
        if 0 in ready:
            os.write(master, os.read(0, 65536))
        if ctl in ready:
            pending += os.read(ctl, 65536)
            *lines, pending = pending.split(b'\n')
            for line in lines:
                msg = json.loads(line)
                if 'input' in msg:
                    os.write(master, msg['input'].encode())
                if 'resize' in msg:
                    override = msg['resize'] and tuple(msg['resize'])
                    on_winch()
finally:
    termios.tcsetattr(0, termios.TCSADRAIN, saved)
    _, status = os.waitpid(pid, 0)
    sys.exit(os.waitstatus_to_exitcode(status))
