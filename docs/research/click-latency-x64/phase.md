# Button timing and the first measured click on x64

## Measurement

This follows the [direct kitty setup](README.md) on the shared research branch at `a9360b727691b962c73d97e5db94273f08c610af`. The product and harness were exported from `de4fac351c270e6aadcd4f51456d4ad17047b49d` (2.1.0). No experimental input or synchronization changes were used.

Ryzen 9 5950X, WSL2 x64, Xvfb 1200 × 900, direct kitty 0.41.1 at 800 × 600, Node 24.18.0, ws 8.23.4, explicit Chrome Headless Shell 159.0.8154.59. TWeb 0.1.57 used headless Electron 43.2.0 with default rate, GPU and sandbox disabled for this local test. One fresh HOME and process per run. No SSH, tmux, startup timing or physical display latency.

Use a temporary copy of scripts/e2e/compare.py on the original local repeating patch. Poll (200, 200) at 1 ms intervals with the original red/blue thresholds. Keep the exact RGB of the matching sample and the initial blue. The [samples](phase.csv) store nanosecond differences from time.monotonic_ns(). Resolution of the observed pixel is limited by polling. A gap is the actual time between injection calls in the harness. It includes the cost of submitting the press and any separate flush and sleep. It does not measure the gap inside kitty, CDP or the page.

### Balanced order

Each browser runs twice in order casty, TWeb, TWeb, casty. Each run begins with two ordinary warmup clicks. Keep them in the CSV and exclude them from the phase table. The initial blue is click 0 and has no latency. Use the same schedule for both browsers within a round. Reverse the entire sequence in round 2.

Generate seven cyclic shifts of a seeded permutation. Shuffle their order, then concatenate each row with itself. With seven entries per row, each condition occurs once on red and once on blue in each doubled row. Each occupies every position in a seven-click row twice per process. This gives 14 observations per condition per process, 28 per browser. The order is balanced for position and color within this design. It does not randomize all predecessor combinations independently.

```python
import random
rng = random.Random(210128)
labels = ['same', 'split', '2', '4', '8', '16', '60']
rng.shuffle(labels)
rows = [labels[i:] + labels[:i] for i in range(7)]
rng.shuffle(rows)
order = sum([r + r for r in rows], [])
if round_number == 2:
    order.reverse()
modes = ['same', 'same'] + order
```

In sample(), have wait() return the matching pixel masked to 24 bits. Run the following instead of the original click loop, retaining its 3 s marker timeout. Use --fine --patch and 98 timed clicks. Run the two browsers separately on the same dedicated X display.

```python
for i, mode in enumerate(modes):
    time.sleep((240 + (13*i) % 21) / 1000)
    t0 = time.monotonic_ns()
    button(display, 1, 1, 0)
    if mode != 'same':
        lib.XFlush(display)
        if mode != 'split':
            time.sleep(int(mode) / 1000)
    t1 = time.monotonic_ns()
    button(display, 1, 0, 0)
    lib.XFlush(display)
    pixel = wait(i % 2 == 0, 3)
    t2 = time.monotonic_ns()
    records.append([i+1, mode, t1-t0, t2-t0, t2-t1, pixel])
```

The two zero-delay controls use a shared flush (same) or an additional flush after the press (split). Neither calls sleep between the two edges. The hold controls use the split path. A longer hold adds to press-to-pixel time even if release-to-pixel falls. Each percentile below is calculated directly on the named interval, with nearest-rank P95. Subtracting marginal medians need not give the median of paired differences.

## Phase results

Values are median / P95 in ms. The last two columns show release-to-pixel medians by process. R1 is casty first and R2 is TWeb first. Browser order and schedule direction changed together. This checks consistency. The design confounds order with schedule direction.

| Browser | Mode | Measured gap | Press to pixel | Release to pixel | R1 | R2 |
|---|---|---:|---:|---:|---:|---:|
| casty | same | 0.024 / 0.036 | 19.69 / 20.51 | 19.67 / 20.48 | 19.72 | 19.59 |
| casty | split | 0.069 / 0.082 | 19.82 / 20.46 | 19.75 / 20.39 | 19.51 | 19.80 |
| casty | 2 | 2.166 / 2.210 | 19.34 / 20.06 | 17.14 / 17.90 | 17.07 | 17.22 |
| casty | 4 | 4.171 / 4.202 | 21.23 / 21.80 | 17.01 / 17.64 | 17.10 | 16.98 |
| casty | 8 | 8.182 / 8.441 | 25.38 / 25.93 | 17.17 / 17.65 | 17.14 | 17.35 |
| casty | 16 | 16.176 / 16.392 | 33.36 / 35.20 | 17.20 / 19.00 | 17.21 | 17.08 |
| casty | 60 | 60.175 / 60.195 | 77.57 / 78.32 | 17.40 / 18.17 | 17.43 | 17.38 |
| tweb | same | 0.024 / 0.034 | 17.29 / 17.57 | 17.27 / 17.55 | 17.26 | 17.31 |
| tweb | split | 0.065 / 0.119 | 17.30 / 18.24 | 17.23 / 18.12 | 17.25 | 17.22 |
| tweb | 2 | 2.167 / 2.204 | 18.52 / 19.03 | 16.37 / 16.86 | 16.35 | 16.39 |
| tweb | 4 | 4.190 / 4.474 | 21.08 / 21.27 | 16.74 / 17.05 | 16.88 | 16.68 |
| tweb | 8 | 8.183 / 8.213 | 24.62 / 25.88 | 16.44 / 17.67 | 16.76 | 16.39 |
| tweb | 16 | 16.173 / 16.408 | 32.86 / 33.73 | 16.70 / 17.53 | 16.69 | 16.70 |
| tweb | 60 | 60.178 / 60.477 | 76.94 / 77.76 | 16.78 / 17.61 | 16.78 | 16.75 |

All 392 timed samples had the expected RGB (14 red and 14 blue per browser per mode). The four valid processes also returned the correct initial color and all eight warmup colors. TWeb's first R1 attempt failed to detect initial blue within 28 s. Its first R2 attempt detected blue but missed the first warmup red within 3 s. Neither failure produced any timed clicks. Both were repeated with the same schedule in the same order slot. The CSV includes only completed runs. The suffix after the hyphen identifies the attempt. Electron reported GPU process errors around teardown. No startup or shutdown comparison is implied.

With one flush, the median release-to-pixel gap between browsers was 2.40 ms. An extra flush with no sleep left a similar gap (2.51 ms). At requested holds of 2–60 ms the difference was 0.27–0.76 ms, below one polling interval. Both orders show the same broad pattern. A separate flush alone did not reproduce the benefit of time between edges. Prior [wire diagnostics](wire.md) showed that casty normally waits for picker and press responses. A real hold can overlap that work, but the timing sweep also changes repaint phase. It cannot assign the entire difference to those two responses.

In both browsers the first timed click was in the 2 ms group in R1 and the 16 ms group in R2. For example, R1 click 3 took 28.55 ms for casty and 44.04 ms for TWeb from release. These observations remain in the data. With 28 clicks, P95 is the second largest and can hide a single slow click. Use the separate startup experiment below to examine this transition.

## First six clicks

Run eight additional casty processes with the same local page and polling method, replacing modes with six entries of same. Start after observing the initial blue marker. Keep all six clicks. Clicks 1 and 2 would normally be warmups. Click 3 is the first measured click. None of these time browser startup or the initial blue paint. Each row below is a separate order statistic over eight processes. P95 at this sample size is the maximum.

| Click | Color | Press to pixel, median / max ms | Release to pixel, median / max ms |
|---|---|---:|---:|
| 1 | red | 37.17 / 40.84 | 36.75 / 40.44 |
| 2 | blue | 53.20 / 54.63 | 53.18 / 54.60 |
| 3 | red | 28.63 / 30.86 | 28.61 / 30.82 |
| 4 | blue | 20.12 / 20.70 | 20.09 / 20.68 |
| 5 | red | 19.96 / 20.78 | 19.93 / 20.73 |
| 6 | blue | 20.10 / 21.17 | 20.08 / 21.14 |

### Why reuse starts on click 4

The color probe overlooks a change in the words “Latency test”. Consecutive presses at this location arrive within the 400 ms multi-click window in lib/input.js. The click count rises to two, then three and stays capped at three. The selection grows over two successive clicks. In all three separate traced processes, the sequence was identical.

| Click | Candidate PNGs in order, bytes | Output | Full RGB and PNG comparison |
|---|---|---|---|
| Initial | blue 11158 | full | original background and text |
| 1 | red 11140 | full | first red |
| 2 | red 11482, blue 11501 | full, patch | both differ from their original colors' frames in the first word |
| 3 | blue 11512, red 11502 | patch, patch | selection extends to the rest of the line |
| 4 | blue 11512 | place one crop | matches the intermediate blue on click 3 |
| 5 | red 11502 | place one crop | matches the final red on click 3 |
| 6 | blue 11512 | place one crop | matches click 4 |

In the 792 × 576 source image, the first returning blue differs from the initial blue within [79,137) × [46,67). The next blue differs from the initial within [79,167) × [46,67). Both have the same blue sample. The discrepancy exists in decoded pixels, ruling out a pure encoding difference. A saved return frame exists from click 2, but the exact data check in prepareFrame fails through click 3. On clicks 4–6 the key matches, shared memory is confirmed and frame-sent reports reuse with zero payload.

Click 2 has a newly seeded worker by the blue candidate. The interval between this candidate and sending its patch was 27–28 ms, consistent with first comparison overhead. Worker startup was not timed independently. On click 3 the intermediate blue arrived 6–7 ms after the release request and the target red arrived at 13–16 ms. Its patch went out at 15–17 ms. On click 4 the only candidate arrived at 8 ms and placement went out at 8–9 ms. Thus attributing the entire click 3 penalty to patch computation would overstate it. The target frame itself arrived later.

### Selection control

Repeat with only `user-select:none` added to the local page's #target rule. In three more traces there was one candidate per click. The first returning blue matched the original blue and the second red matched the first red, both byte for byte and pixel for pixel. Full-image placement reuse began on click 2 in all three runs. No worker was present at candidate entry throughout these runs.

Three separate untraced processes with this CSS gave release-to-pixel medians of 25.29, 20.18, 20.11, 19.67, 19.68 and 19.34 ms for clicks 1–6. All probes matched. This small, later control supports selection as the cause of the extra frames and the delayed reuse transition. It cannot isolate every component of cold latency. For a steady-state comparison, report the transition separately and allow at least three warmup clicks on this fixture. Keep selectable text when testing real multi-click behavior. No inference about TWeb's internal cache follows from these casty traces.

### Reproducing the diagnostics

The sample prefixes first and plain denote untraced original and selection-disabled runs. Trace and select (lowercase in the CSV) denote the corresponding diagnostic runs. Keep these out of all untraced timings. For each diagnostic, set CASTY_TRACE_MOUSE=1 and CASTY_TRACE_DIR to a fresh directory. Add the following temporary Node preload via `node --import ./hook.mjs` before the casty entry point. The hook instruments the module in memory. Its synchronous writes perturb timing.

```js
import { registerHooks } from 'node:module'
import { writeFileSync } from 'node:fs'
let id=0
globalThis.saveTrialPng=(data)=>{
  const index=++id
  writeFileSync(process.env.CASTY_TRACE_DIR+'/'+index+'.png', Buffer.from(data,'base64'))
  return index
}
registerHooks({
 load(url,context,nextLoad){
   const res=nextLoad(url,context)
   if (!url.endsWith('/lib/kitty.js')) return res
   const s=res.source.toString()
   const key='function prepareFrame(data, scrolled, queued = false) {'
   if(!s.includes(key))throw Error('marker')
   const add=`
  traceMouse('trial-candidate', { index: globalThis.saveTrialPng(data), identical:data===lastFrameData, scrolled:!!scrolled, disabled:!!_dedupDisabled, unanswered, hasReturn:!!returnFrame, match:data===returnFrame?.data, crops:returnFrame?.crops?.length??-1, overlays:overlays.length, shmConfirmed, reuseFailed, worker:!!worker, seeded, fullLatency });`
   return {...res,source:s.replace(key,key+add)}
 }
})
```

For [placement records](placements.csv), increment click on pointer-send mouseReleased. Pair each trial-candidate with the following frame-sent in these traces. Times are integer ms relative to that release request inside casty. Compare saved PNG bytes and Pillow RGB images against all earlier candidates in the same process. Record the first equal frame number in each prior column, leaving misses blank. Use ImageChops.difference(...).getbbox() for the bounds and (198,192) for source color. Crops is the saved return crop count with −1 for absent or full, distinguished by has_return. Match is exact data equality. Worker and seeded are entry flags. Classify reused output before checking patch. Discard raw images after comparison.
