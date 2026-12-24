# Visible Kitty input check for PR 119

Apple M1, Node 24.1.0, Kitty 0.45.0 with normal startup, file transport,
Chrome headless shell. The [minimized trials](dynamic.ja.md) motivated
a second check. Baseline and control both used b077496. Trial used
1715751. Each of the six orders ran once with a new process per arm.
The local page moved a band every 42 ms. Each arm received 48 synthetic
clicks per round, with the same sequence of 75–155 ms waits in each pair.

All 864 clicks reached the page. For each process take the 46th sorted
time, then the median over six rounds. All arms took 1 ms to the mouse
report and 6 ms to page mousedown. Per-round page p95 in ms was
6/6/7/4/6/4 for baseline, 5/6/7/6/5/7 for control and 7/6/4/6/6/6
for trial. Every sent frame was a patch (789/790/790). No consistent
delay appeared here. This measures injected input with millisecond
timestamps. It does not establish focus, physical input or display latency.

From this archive checkout with dependencies installed and both revisions
available locally, run on macOS with Kitty and a configured Chrome shell.
The archived harness uses the repository import path for the Chrome helper.

```sh
bash scripts/v8/visible-click.sh > /tmp/casty-visible.jsonl
python3 scripts/v8/visible-report.py < /tmp/casty-visible.jsonl
python3 scripts/v8/visible-report.py < docs/v8/data/dynamic/m1/visible.jsonl
```
