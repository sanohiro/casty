# Isolated left-click latency on Linux x64

This experiment uses synthetic local pages only. The shortcuts in the temporary copies intentionally discard correctness checks. No production code is changed.

**Correction.** In the original four variants, pointer-send marks an application request. The viewport queue serializes mouse commands in all four. The original experiment did not test overlapping CDP writes. See the [wire follow-up](wire.md) for the separate experiment.

See also the [early synchronized output trial](sync.md), which keeps both input checks intact.

The [button timing study](phase.md) compares the unchanged product with TWeb and isolates text selection during warmup.

## Question

How much of the gap to TWeb can be explained by checking for a native picker before mouse down and waiting for Chrome to acknowledge mouse down before sending mouse up? In the [original harness](../../../scripts/e2e/compare.py) both button edges are flushed together. A user can hold a button long enough for both operations to finish before release.

## Setup

- Ryzen 9 5950X, Pengwin WSL2 x86-64, kernel 6.18.58.1-microsoft-standard-WSL2. Node 24.18.0, ws 8.23.4, explicit Chrome Headless Shell 159.0.8154.59.
- Direct kitty 0.41.1, config NONE, 800 × 600 on dedicated Xvfb 1200 × 900 × 24. No tmux or SSH. New HOME and local HTTP page per run. No changes to user preferences.
- TWeb 0.1.57 with Electron 43.2.0, headless Ozone, default adaptive frame rate, GPU and sandbox disabled for the local reference as in the [previous comparison](../../../test/README.md#example-measurements).
- Export commit `de4fac351c270e6aadcd4f51456d4ad17047b49d` (2.1.0) as A. B bypasses nativePickerOpen, C stops awaiting a plain left press in the input handler while CDP still serializes both commands, D combines both. All still request the release and await its response. T denotes TWeb.

## Design

Run `--fine --patch --reps 20` once per process in orders ABDC, BCAD, CDBA, DACB. Each variant occupies each position once and each directed transition occurs once within rounds. TWeb follows rounds one and three. Drop the first two clicks of each run. The harness waits 240–260 ms between the previous observed change and the next injected click. It polls the kitty X window at (200, 200) every millisecond for the new color. Times include input delivery and terminal painting, excluding startup and physical monitor scanout.

Retain the RGB value of the pixel that satisfied the original red/blue threshold. Check each timed sample against the exact expected color, alternating ff2200 and 0088ff. This checks one location and the order of changes. It cannot detect every wrong pixel, incorrect event targeting or extra events. P95 uses the nearest rank, e.g. the 19th sorted observation out of 20. A run is the independent unit for comparing variants. Clicks within a run share process and scheduling state.

## Primary results

A bypass of the picker check saved about 0.9 ms with the original press handling. Releasing the queue immediately after submitting the press had little effect. Even the fastest condition had a higher pooled median than TWeb. All 320 timed casty clicks and 40 timed TWeb clicks matched the exact expected RGB at the sample point. The first TWeb process failed to show the initial blue marker within 28 seconds. A fresh display after round four supplied its replacement, labeled r1 in the data.

The [individual samples](samples.csv) include times and RGB values. Each cell shows median / P95 in milliseconds. The last column recomputes both over all clicks, keeping the first timed click and all outliers. TWeb is a reference with half as many valid runs and no balanced position in the four-way design.

| Variant | Round 1 | Round 2 | Round 3 | Round 4 | Pooled |
|---|---:|---:|---:|---:|---:|
| A original | 19.50 / 21.3 | 19.70 / 20.1 | 19.45 / 20.0 | 19.45 / 19.8 | 19.50 / 21.3 |
| B skip picker check | 18.60 / 19.6 | 18.80 / 19.6 | 18.60 / 20.4 | 18.50 / 19.2 | 18.60 / 20.4 |
| C skip caller wait | 19.15 / 19.8 | 19.40 / 19.7 | 19.90 / 20.7 | 19.25 / 19.9 | 19.40 / 20.7 |
| D both | 18.65 / 20.0 | 18.80 / 19.4 | 18.65 / 19.6 | 19.00 / 19.6 | 18.80 / 20.0 |
| T reference | 17.30 / 17.6 (retry) | — | 18.20 / 18.7 | — | 17.40 / 18.6 |

Within each round, subtract the original median from the experimental median. B saved 0.90, 0.90, 0.85 and 0.95 ms. C saved 0.35, 0.30, −0.45 and 0.20 ms. Averaging the two picker contrasts (B−A and D−C) across rounds gives −0.775 ms. The corresponding press contrasts (C−A and D−B) average +0.025 ms. The interaction D−B−C+A ranged from −0.40 to +0.70 ms. These are descriptive contrasts. Four rounds and 1 ms polling give little support for a sub-millisecond interaction.

An important exception is the first measured click after the two warmups. A took 26.6, 25.3, 26.5 and 31.0 ms. B took 33.5, 32.7, 32.6 and 32.5 ms. Removing those four observations leaves both pooled medians unchanged. A faster typical click does not guarantee a faster first transition. Investigate when placement reuse first becomes available before drawing conclusions about the tail.

## Reproduction

Use a fresh directory outside the checkout. The CSV uses patch for the primary runs, vary for unique colors, fast for shorter delays, phase for the early press and trace for diagnostics. Install ws 8.23.4 in that directory and put the exported tree under A. With Python 3, generate the disposable copies and the measurement harness as follows.

```python
from pathlib import Path
from shutil import copytree
for name in 'BCD':
    copytree('A',name)
    p=Path(name,'lib/input.js')
    s=p.read_text()
    if name in 'BD':
        check='try { pickerOpen = await client.nativePickerOpen?.(); } catch {}'
        assert s.count(check)==1
        s=s.replace(check,'pickerOpen = false;')
    if name in 'CD':
        press="await dispatchMouse(client, 'mousePressed', x, y, button, lastClickCount, pressedButtons, modifiers);"
        assert s.count(press)==1
        s=s.replace(press,"""const sent = """+press[6:]+"""
            if (cb === MOUSE_BTN_LEFT && !modifiers && pressedButtons === mask) {
              void sent.catch(() => {});
            } else await sent;""")
    p.write_text(s)
p=Path('A/scripts/e2e/compare.py').read_text()
p=p.replace('                return\n            time.sleep(.001','                return pixel & 0xffffff\n            time.sleep(.001')
p=p.replace('        times = []','        times = []\n        pixels = []')
p=p.replace('                wait(i % 2 == 0, 3)','                rgb = wait(i % 2 == 0, 3)')
p=p.replace('        rate = None','            pixels.append(rgb)\n        rate = None')
p=p.replace('return times[2:], rate','return times[2:], rate, pixels[2:]').replace('data, rate = run','data, rate, pixels = run').replace('samplesMs=data','samplesMs=data, pixels=pixels')
Path('measure.py').write_text(p)
```

Use the same X11 environment for each run. Set SHELL_PATH to the absolute path of the test browser. With Node 24.18.0 on PATH, run from the parent of A.

```bash
for order in ABDC BCAD CDBA DACB; do
  for ((i=0; i<4; i++)); do
    variant=${order:i:1}
    BENCH_CASTY="node $PWD/$variant/bin/casty.js --headless-shell $SHELL_PATH" \
      python3 measure.py --fine --patch --reps 20 casty
  done
  if [[ $order == ABDC || $order == CDBA ]]; then
    python3 measure.py --fine --patch --reps 20 tweb
  fi
done
```

## Controls

Each control used A, D, T then T, D, A on the same second display as the replacement TWeb reference. Each variant contributed two valid runs of 20 clicks per condition. No traces ran during those measurements. The first two controls measure from the injection of the press. The final control measures from release and excludes the intervening hold. Use the following adjustments separately to measure.py.

- **Vary** adds `--vary`. Click number n, starting at 1 including the warmups, uses green (73 × n) modulo 256 with the same red/blue alternation. Every timed click generates a new color.
- **Short delays** adds `'-o', 'input_delay=1', '-o', 'repaint_delay=3'` after `'--config', 'NONE'` in the kitty command. This applies only to the launched window. Changes in CPU demand were not measured.
- **Early press** inserts `lib.XFlush(display)`, `time.sleep(.008)` and `start = time.monotonic()` immediately before `button(display, 1, 0, 0)`. The down event can reach Chrome while the button is held. This is an 8 ms requested sleep without real-time scheduling guarantees. It also changes the phase of release relative to the terminal repaint cycle. It cannot isolate these two effects.

| Condition, pooled median / P95 ms | A original | D both | TWeb |
|---|---:|---:|---:|
| Vary | 20.20 / 21.0 | 19.20 / 20.1 | 17.20 / 17.7 |
| Short delays | 17.90 / 19.1 | 16.90 / 17.8 | 15.40 / 16.0 |
| Early press, release to pixel only | 17.40 / 18.0 | 17.40 / 18.0 | 16.80 / 17.5 |

All 360 timed control pixels matched exactly. For TWeb the second vary and short-delay attempts missed the first warmup red marker. Each was replaced once after the early-press runs, labeled r2. Electron also logged GPU process errors during teardown on some runs. The table measures completed clicks, excluding startup and teardown reliability.

With unique colors D saved 1.0 ms over A and still trailed TWeb by 2.0 ms. Shorter terminal delays helped all three. Giving the press an 8 ms head start erased the A versus D difference and reduced the A versus TWeb gap to 0.6 ms, below the polling interval. A key part of the measured disadvantage depends on both edges arriving together. Delaying release artificially would add to total click duration and is not a speedup.
## Timing diagnostics

Run the four variants once each in order A, B, C, D with ordinary terminal delays on the repeating patch. Set CASTY_TRACE_MOUSE=1 and a fresh CASTY_TRACE_DIR per process. In the disposable copies wrap the Runtime.evaluate call inside client.nativePickerOpen in lib/browser.js with a performance.now() interval. After the call log its duration via traceMouse('picker-time', { duration }). In the Python harness save time.time_ns()/1e6 just before the click timer and again after appending the latency, before recording RGB. Write the pair to a separate file outside the timed section.

Drop the two warmups. Match each wall clock interval to the mouse-report for the press, pointer-send and pointer-done for mousePressed and mouseReleased, last cast-frame before frame-sent and the frame-sent itself. Allow 1 ms for timestamp rounding. Count frames with reused=true. Report means over 20 clicks. The trace uses millisecond wall timestamps except for the picker interval. Small values are approximate. The trace and extra clock reads can affect timing, so these runs stay separate.

| Mean interval in ms | A | B | C | D |
|---|---:|---:|---:|---:|
| Mouse report to press request | 1.50 | 0.15 | 1.40 | 0.05 |
| Picker query within that interval | 1.21 | — | 1.19 | — |
| Press request to release request | 1.05 | 1.95 | 0.00 | 0.40 |
| Release request to its response | 1.00 | 0.95 | 2.05 | 2.30 |
| Mouse report to release response, subtotal | 3.55 | 3.05 | 3.45 | 2.75 |
| Release response to screencast frame | 6.50 | 6.40 | 6.70 | 6.55 |
| Frame to output submission | 0.15 | 0.25 | 0.20 | 0.30 |
| Output submission to visible pixel | 10.11 | 10.34 | 10.02 | 10.14 |

For C and D, all 20 release requests per variant reached pointer-send before the corresponding pointer-done for the press. For A and B none did. C moved the release request earlier by about 1 ms compared with A. Waiting for that request included the remaining press time in the viewport queue. The picker interval also overstates the end-to-end gain. In every trace only the first timed click lacked placement reuse. The other 19 used it. That makes the first transition worth measuring separately from steady-state reuse. It does not prove why the first click was slower in B. All 80 diagnostic RGB values matched.

The output-to-pixel interval includes terminal scheduling and the polling observer. It does not identify a bottleneck unique to casty. There is no matching internal trace for TWeb here. To distinguish queueing from repaint phase, sweep the press lead from 0 to 16 ms in randomized order and record both press-to-pixel and release-to-pixel with the same clock, including the first transition. For the picker, test whether a reliable native popup signal can avoid a query in a subset of cases. Keep the query when state is unknown, including after navigation and focus changes. Measure false negatives on native date inputs, shadow roots, iframes and script-opened pickers.

## Input failure controls

These input-layer mocks replace client.send and therefore omit the entire CDP queue. With nativePickerOpen returning true, A and C sent Escape down/up only. B and D sent mousePressed and mouseReleased to the page. With a press rejecting after 50 ms, A and B sent the press alone. C and D had already called the mock with a release before rejection. This does not measure WebSocket ordering. This demonstrates changed dispatch semantics. It does not establish that a real page received a click after a rejected press.

Save this as risk.mjs beside A and run `node risk.mjs A popup` and `node risk.mjs A reject`, repeating for B, C and D.

```js
import { EventEmitter } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
const [v,scenario]=process.argv.slice(2)
const {startInputHandling}=await import('./'+v+'/lib/input.js')
const write=process.stdout.write.bind(process.stdout)
process.stdout.write=()=>true
process.stdin.setRawMode=()=>{}
const calls=[]
const client=new EventEmitter()
client.nativePickerOpen=async()=>scenario==='popup'
client.send=async(method,p)=>{
 if(method.startsWith('Input.'))calls.push([p.type,p.key])
 if(scenario==='reject'&&p.type==='mousePressed'){
   await delay(50)
   calls.push(['reject'])
   throw new Error('injected failure')
 }
 return {result:{}}
}
startInputHandling(client,10,20,1,{},()=>{},()=>{})
process.stdin.emit('data','\x1b[<0;5;5M\x1b[<0;5;5m')
await delay(150)
write(JSON.stringify({v,scenario,calls})+'\n')
process.exit()
```

## Safety and interpretation

A native popup may close before the page sees a pointer event. Skipping the check can activate a control underneath. A press that fails after its caller returns can bypass pressed-button cleanup and release ownership bookkeeping. The shortcut suppresses rejected promises solely for this experiment. A failed press, tab change, dialog, navigation, drag or touch gesture needs separate validation. Neither shortcut is a proposed implementation.
