# Wheel input and full-width PNG updates

Baseline `1bebf32`, Linux x64 on a Ryzen 5950X in WSL 2, Node 22.24.0,
24.18.0 and 26.15.1, Chrome Headless Shell 159.0.8154.59. Run the
same harness with two archived roots as in the
[preceding experiments](oss-performance-5.md). Use fresh processes
without tracing for timings. Host load varied.

## Horizontal wheel reports

[Chromium's queue](https://github.com/chromium/chromium/blob/159.0.8154.59/components/input/mouse_wheel_event_queue.cc#L56-L80)
asks the last queued event whether it can absorb the new one.
[Blink checks fields directly](https://github.com/chromium/chromium/blob/159.0.8154.59/third_party/blink/common/input/web_mouse_wheel_event.cc#L29-L56).
Casty needs its own boundaries for direction, modifiers, release,
destination cell and age. Constructing a comma-separated key accounted
for 1,085 of 4,831 CPU samples on Node 24. Compare the original fields
and reuse the vertical wheel's cell comparison. A resize already
removes queued continuous reports. A prototype caching the numeric
cell on each event saved CPU in 17 of 18 fixed-position pairs but
added two fields and enlarged the optimized function.

Run six rotating pairs per Node version (CPUs 12, 16 and 20 respectively).
With 16 reports per read and 16,000 reads, the simulated connection
received 1,001 horizontal events totaling 300,300 px from 3,072,000
input bytes. No terminal output. Medians per report follow.

| Node | Wall ns | CPU ns | CPU wins | Million reports/s |
|---|---:|---:|---:|---:|
| 22 | 701 → 531 | 707 → 535 | 5/6 | 1.43 → 1.88 |
| 24 | 689 → 515 | 693 → 518 | 5/6 | 1.45 → 1.94 |
| 26 | 769 → 606 | 773 → 611 | 6/6 | 1.30 → 1.65 |

In the initial 8,500-read trial, fixed-position CPU fell in 18/18
pairs and same-cell Ghostty pixel motion in 15/18. Reversing direction
every report (1,100 reads) forced all 17,600 dispatches. Node 24
CPU rose 13.86 → 14.40 µs per report. Hover, vertical wheel and key
controls varied. A 17% increase for Node 26 vertical wheels reversed
to a 1% decrease at 16,000 reads. No broad speedup inferred.

On Node 24 feed eight reads per run on an 800 × 600 page, alternating
versions in ABBA order. In each read send 16 right ticks, two left,
then Shift+right at (5,6). A non-passive listener cancels each event
and changes a rectangle's color. All runs delivered 24 trusted events
at (45,90) with deltas 300, −200, 100 in each group. The final PNGs
matched. Polling every 4 ms for the third event gave about 100 ms per
group in both builds. At 300 reports/s even saving 175 ns per report
amounts to about 0.005% of one core.

```sh
node --cpu-prof --cpu-prof-interval=80 scripts/v8/input-queue.mjs "$base" side 60000 mac
for mode in side wheel hover single; do
  node scripts/v8/input-queue.mjs "$root" "$mode" 16000 mac
done
node scripts/v8/input-queue.mjs "$root" pixel 8500 mac
node scripts/v8/input-queue.mjs "$root" turn 1100 mac
node --no-concurrent-recompilation --trace-opt --print-opt-code --print-opt-code-filter=queueInput \
  scripts/v8/input-queue.mjs "$root" side 4200 mac
```

TurboFan compiled `queueInput` on each version on x64 and QEMU ARM64.
On x64 the optimized code no longer called ArrayPrototypeJoin.
Node 24 instruction sizes fell 14,248 → 13,456 bytes on x64 and
12,568 → 11,880 on ARM64. The emulated runs check behavior and
generated code only.
