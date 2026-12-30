"""Exercise the checkout in bcon's isolated QEMU apps overlay."""
import argparse
import json
from pathlib import Path
import shutil
import statistics
import subprocess
import tempfile
import time
import traceback

import compare
from playback import clip, sample_ppm, SECONDS
from run import Guest, machine, ROOT, wait_for

CASTY = Path(__file__).resolve().parents[2]


class Browser(Guest):
    def install(self, term):
        self.term = term
        self.shell("cat >.local/bin/node && chmod +x .local/bin/node", Path(shutil.which("node")).read_bytes())
        archive = subprocess.check_output(
            ["tar", "cf", "-", "bin", "lib", "package.json", "node_modules/ws", "scripts/qemu/replay.mjs"], cwd=CASTY)
        self.shell("mkdir checkout && tar xf - -C checkout && "
                   "ln -sf $HOME/checkout/bin/casty.js .local/bin/casty", archive)
        if term != "bcon":
            self.shell("rm .local/bin/casty && cat >.local/bin/casty && chmod +x .local/bin/casty", b"""#!/bin/sh
export CASTY_TRACE_MOUSE=1 CASTY_TRACE_DIR="$HOME"
exec "$HOME/checkout/bin/casty.js" "$@"
""")
            layout = compare.upload(self, term, {}, False)
            exe = "./squashfs-root/AppRun" if term == "wezterm" else term
            self.version = self.shell(exe + (" +version" if term == "ghostty" else " --version") + " | head -1").strip()
            print(self.version, layout, self.qmp("query-kvm"))
            return
        self.shell("sudo tee /usr/bin/bcon >/dev/null && sudo chmod +x /usr/bin/bcon",
                   (ROOT / "target/release/bcon").read_bytes())
        self.enable_kitty_shm()
        self.shell("""sed -i 's|main = "DejaVu Sans Mono"|main = "/home/tester/mono.ttf"|' .config/bcon/config.toml""")
        self.upload(installed=True)
        print(self.shell(".local/bin/node -v; chromium-headless-shell --version"), self.qmp("query-kvm"))

    def configure(self, mode):
        self.mode = mode
        if self.term == "bcon":
            self.start = int(self.shell("wc -l < bcon.log")) + 1
        config = dict(headlessShellPath="/usr/bin/chromium-headless-shell", transport=mode)
        self.shell("rm -f casty-mouse-*.jsonl casty.ready casty.done replay.json; cat >.casty/config.json", json.dumps(config).encode())

    def check_transport(self):
        if self.term != "bcon":
            return
        medium = {"file": "file: /dev/shm/casty-", "shm": "shared memory: /casty-"}[self.mode]
        reads = int(self.shell(f"tail -n +{self.start} bcon.log | grep -Fc 'reading image from {medium}' || true"))
        if reads < 2:
            raise AssertionError(f"No {self.mode} frames in bcon.log")

    def video(self):
        source = self.tmp / "counter.y4m"
        clip(source, 60)
        movie = self.tmp / "clip.webm"
        subprocess.run(["ffmpeg", "-loglevel", "error", "-i", source, "-f", "lavfi", "-i",
                        "testsrc2=s=1280x720:r=60", "-filter_complex",
                        "[0:v]crop=640:40:0:160,scale=1280:80[count];[1:v][count]overlay=0:320:shortest=1",
                        "-c:v", "libvpx", "-threads", "4", "-deadline", "realtime", "-b:v", "4M", movie], check=True)
        self.shell("cat >images/clip.webm", movie.read_bytes())
        self.shell("cat >images/index.html", b"""<body style="margin:0;background:black">
            <video muted autoplay style="width:100%;height:100%" src="clip.webm"></video>""")
        if self.term != "bcon":
            return
        for i in range(2):
            jpeg = subprocess.check_output(["ffmpeg", "-loglevel", "error", "-ss", str(i), "-i", movie,
                                            "-frames:v", "1", "-q:v", "3", "-f", "mjpeg", "-"])
            self.shell(f"cat >frame{i}.jpg", jpeg)
        self.shell("rm .local/bin/casty && cat >.local/bin/casty && chmod +x .local/bin/casty", b"""#!/bin/sh
set -e
"$HOME/checkout/bin/casty.js" "$@"
exec node "$HOME/checkout/scripts/qemu/replay.mjs"
""")

    def desktop_case(self):
        compare.command(self, "casty")
        if args.bench:
            self.interactive("casty")
            ok = True
        else:
            ok = compare.interact(self, "casty")
            self.result = {}
        info = compare.finish(self, "casty")
        trace = self.shell("cat casty-mouse-*.jsonl")
        events = [json.loads(line) for line in trace.splitlines()]
        modes = sorted({e["transport"] for e in events if e["event"] == "frame-sent"})
        print("actual", modes)
        expected = "shm" if self.mode == "auto" else self.mode
        if modes != [expected]:
            raise AssertionError(f"Expected {expected} frames, saw {modes}")
        if not ok:
            raise AssertionError("Form submission or history navigation failed")
        self.result.update(version=self.version, requested=self.mode, actual=expected, grid=info["grid"])

    def interactive(self, name):
        if args.ime:
            self.expect("fields", lambda im: im.getpixel((80, 100)) == (237, 91, 63))
            # The centre of each clicked cell lies just below its input.
            for x, y, anchor in [(230, 190, (20, 8)), (400, 390, (36, 18))]:
                self.pointer(x, y, "left")
                self.pointer(x, y, "left", False)
                self.compose(f"field-{x}", anchor)
            self.key("ret")
            value = "%E6%97%A5%E6%9C%AC%E8%AA%9E"
            wait_for("both IME commits", lambda: f"GET /done.html?a={value}&b={value} HTTP" in
                     self.shell(f"tail -n +{self.http_start} http.log"))
            self.keys("ctrl+q")
            self.check_transport()
            return
        if not args.bench:
            super().interactive(name)
            self.check_transport()
            return
        frames = []
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            reading, _ = sample_ppm(self.screendump())
            if not reading:
                continue
            index, _ = reading
            if index == 255:
                if frames:
                    break
            elif index < SECONDS * 60 and (not frames or frames[-1][0] < index):
                frames.append((index, time.monotonic()))
        # Check the browser's transport before the independent replay starts.
        self.check_transport()
        self.key("ctrl", "q")
        print(len(frames), "visible frames")
        if len(frames) < 2 or frames[0][0] > 30 or frames[-1][0] < SECONDS * 60 - 30:
            raise AssertionError("Incomplete playback")
        elapsed = frames[-1][1] - frames[0][1]
        self.result = dict(fps=len(frames) / SECONDS, elapsed=elapsed, frames=frames)


def run(term, path):
    base = None
    if term != "bcon":
        compare.prepare()
        if term == "rio":
            compare.prepare_rio()
        base = compare.RIO_GUI if term == "rio" else compare.GUI
    with machine(path, base=base, guest_cls=Browser) as guest:
        guest.install(term)
        if args.ime:
            guest.shell("cat >images/index.html", b"""<meta charset=utf-8><body style="background:#ed5b3f">
                <style>input{position:absolute;width:270px;height:46px;padding:5px;border:0;
                    font:20px monospace;box-sizing:border-box}</style>
                <form action="done.html"><input name=a style="left:156px;top:90px">
                <input name=b style="left:288px;top:250px"><button>go</button></form>""")
        if args.bench:
            guest.video()
        for i, mode in enumerate(args.modes or ["file", "shm"]):
            print(mode)
            guest.artifacts = path / f"{i}-{mode}"
            guest.artifacts.mkdir()
            guest.configure(mode)
            if args.ime:
                guest.http_start = int(guest.shell("wc -l < http.log")) + 1
            if term == "bcon":
                guest.case("casty")
            else:
                guest.desktop_case()
            guest.shell("test -z \"$(find /dev/shm -name 'casty-*' -print -quit)\"")
            if args.bench and term == "bcon":
                replay = json.loads(guest.shell("cat replay.json"))
                if replay["transport"] != mode:
                    raise AssertionError(replay["transport"])
                guest.result["replay"] = replay
                for key in ("send", "ack"):
                    values = [sample[key] * 1000 for sample in replay["samples"]]
                    print(key, "median", round(statistics.median(values)), "us, p95",
                          round(statistics.quantiles(values, n=100)[94]), "us")
            if args.bench:
                print(guest.result["fps"], "visible frames per video second,", round(guest.result["elapsed"], 3), "s observed")
            if args.bench or term != "bcon":
                (path / f"{i}-{mode}.json").write_text(json.dumps(guest.result))
            print("PASS", term, mode)


parser = argparse.ArgumentParser(description=__doc__)
scenario = parser.add_mutually_exclusive_group()
scenario.add_argument("--bench", action="store_true")
scenario.add_argument("--ime", action="store_true", help="Check bcon pixel clicks and Japanese composition")
parser.add_argument("--term", nargs="+", choices=["bcon", "ghostty", "wezterm", "kitty", "rio"], default=["bcon"])
parser.add_argument("modes", nargs="*")
args = parser.parse_args()
if args.ime and args.term != ["bcon"]:
    parser.error("--ime requires bcon")
allowed = {"file", "shm"} if "bcon" in args.term else {"auto", "file", "shm", "inline"}
if set(args.modes) - allowed:
    parser.error("expected one of " + ", ".join(sorted(allowed)))
work = CASTY / "work"
work.mkdir(exist_ok=True)
out = Path(tempfile.mkdtemp(dir=work, prefix="qemu-"))
print(out)
failed = []
for term in dict.fromkeys(args.term):
    print(term)
    path = out / term
    path.mkdir()
    try:
        run(term, path)
    except Exception:
        traceback.print_exc()
        failed.append(term)
if failed:
    raise SystemExit(f"Failed: {failed}")
