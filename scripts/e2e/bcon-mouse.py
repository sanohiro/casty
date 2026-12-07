#!/usr/bin/env python3
"""Virtual absolute mouse for driving casty inside bcon from the macOS host.

Runs in the Linux guest. Root is needed only to create the uinput device;
the helper then drops to the invoking user and reads commands appended to a
file in the shared folder (the host cannot reach the guest otherwise):

  sudo -b python3 -I -B ~/prj/casty/scripts/e2e/bcon-mouse.py ~/prj/bcon/work/prl/mouse

Commands, one per line, coordinates in screen pixels:
  move X Y | down [left|right|middle] | up [...] | wheel N | sleep MS | quit
The helper appends the number of processed lines to <dir>/ack after each
batch. Input is seat-wide: it reaches whatever is on the active VT.
"""

import ctypes
import os
import pwd
import sys
import time

EV_SYN, EV_KEY, EV_REL, EV_ABS = 0, 1, 2, 3
ABS_X, ABS_Y = 0, 1
REL_WHEEL, REL_WHEEL_HI_RES = 8, 11
BUTTONS = {"left": 0x110, "right": 0x111, "middle": 0x112}
MAX = 32767


class AbsInfo(ctypes.Structure):
    _fields_ = [(n, ctypes.c_int32) for n in
                ("value", "minimum", "maximum", "fuzz", "flat", "resolution")]


class Mouse:
    def __init__(self):
        lib = ctypes.CDLL("libevdev.so.2", use_errno=True)
        for name, res, args in [
            ("libevdev_new", ctypes.c_void_p, []),
            ("libevdev_free", None, [ctypes.c_void_p]),
            ("libevdev_set_name", None, [ctypes.c_void_p, ctypes.c_char_p]),
            ("libevdev_enable_event_type", ctypes.c_int, [ctypes.c_void_p, ctypes.c_uint]),
            ("libevdev_enable_event_code", ctypes.c_int,
             [ctypes.c_void_p, ctypes.c_uint, ctypes.c_uint, ctypes.c_void_p]),
            ("libevdev_uinput_create_from_device", ctypes.c_int,
             [ctypes.c_void_p, ctypes.c_int, ctypes.POINTER(ctypes.c_void_p)]),
            ("libevdev_uinput_write_event", ctypes.c_int,
             [ctypes.c_void_p, ctypes.c_uint, ctypes.c_uint, ctypes.c_int]),
            ("libevdev_uinput_destroy", None, [ctypes.c_void_p]),
        ]:
            fn = getattr(lib, name)
            fn.restype, fn.argtypes = res, args
        self.lib = lib
        dev = lib.libevdev_new()
        lib.libevdev_set_name(dev, b"casty test mouse")
        for t in (EV_KEY, EV_REL, EV_ABS):
            lib.libevdev_enable_event_type(dev, t)
        for code in BUTTONS.values():
            lib.libevdev_enable_event_code(dev, EV_KEY, code, None)
        for code in (REL_WHEEL, REL_WHEEL_HI_RES):
            lib.libevdev_enable_event_code(dev, EV_REL, code, None)
        info = AbsInfo(0, 0, MAX, 0, 0, 0)
        for code in (ABS_X, ABS_Y):
            lib.libevdev_enable_event_code(dev, EV_ABS, code, ctypes.byref(info))
        self.uinput = ctypes.c_void_p()
        # -2: LIBEVDEV_UINPUT_OPEN_MANAGED (libevdev opens /dev/uinput)
        rc = lib.libevdev_uinput_create_from_device(dev, -2, ctypes.byref(self.uinput))
        lib.libevdev_free(dev)
        if rc < 0:
            raise OSError(-rc, os.strerror(-rc))

    def emit(self, *events):
        for t, c, v in events:
            self.lib.libevdev_uinput_write_event(self.uinput, t, c, v)
        self.lib.libevdev_uinput_write_event(self.uinput, EV_SYN, 0, 0)

    def close(self):
        self.lib.libevdev_uinput_destroy(self.uinput)


def drop_privileges():
    user = os.environ.get("SUDO_USER")
    if os.geteuid() != 0 or not user:
        return
    pw = pwd.getpwnam(user)
    os.setgroups([])
    os.setgid(pw.pw_gid)
    os.setuid(pw.pw_uid)


def screen_size():
    try:
        w, h = open("/sys/class/graphics/fb0/virtual_size").read().strip().split(",")
        return int(w), int(h)
    except OSError:
        return 1024, 768


def main():
    folder = os.path.expanduser(sys.argv[1])
    mouse = Mouse()
    drop_privileges()
    width, height = screen_size()
    os.makedirs(folder, exist_ok=True)
    cmd_path, ack_path = os.path.join(folder, "cmd"), os.path.join(folder, "ack")
    open(cmd_path, "w").close()
    done = 0
    with open(ack_path, "w") as f:
        f.write(f"ready {width}x{height}\n")
    try:
        while True:
            with open(cmd_path) as f:
                lines = f.read().splitlines()
            if len(lines) <= done:
                time.sleep(0.005)
                continue
            for line in lines[done:]:
                op, *a = line.split()
                if op == "move":
                    x, y = (round(int(v) * MAX / (s - 1)) for v, s in zip(a, (width, height)))
                    mouse.emit((EV_ABS, ABS_X, x), (EV_ABS, ABS_Y, y))
                elif op in ("down", "up"):
                    mouse.emit((EV_KEY, BUTTONS[a[0] if a else "left"], int(op == "down")))
                elif op == "wheel":
                    n = int(a[0])
                    mouse.emit((EV_REL, REL_WHEEL, n), (EV_REL, REL_WHEEL_HI_RES, n * 120))
                elif op == "sleep":
                    time.sleep(int(a[0]) / 1000)
                elif op == "quit":
                    return
                done += 1
            with open(ack_path, "a") as f:
                f.write(f"{done}\n")
    finally:
        mouse.close()


if __name__ == "__main__":
    main()
