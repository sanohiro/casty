# Starting synchronized output before mouse release

## Hypothesis and scope

Can kitty process the start of a synchronized update while Chrome renders the next local click? Starting DEC 2026 early could overlap terminal latency with browser work. It could also hold unrelated output or shift when kitty repaints. This test isolates the effect in a fixed local page.

Use the [original x64 setup](README.md) at `de4fac351c270e6aadcd4f51456d4ad17047b49d`. Labels in this experiment are local to this file. A is the unmodified 2.1.0 launcher. B is a fresh copy of A with only the two temporary edits below. Both run the native picker check and await the press response. The viewport queue and CDP code are unchanged.

## Reproduction

Follow the main report to export A and generate measure.py. Discard the previous experimental copies before creating this separate B. Insert this helper above beginSync in the temporary B copy of lib/kitty.js.

```js
export function startClickSync() {
  if (syncTimer || tmux) return;
  process.stdout.write(beginSync(true));
}
```

In B's lib/input.js import startClickSync alongside tmux and wrapKitty. In the normal page button release branch, immediately before the existing awaited mouseReleased dispatch at x, y, insert the following.

```js
if (cb === MOUSE_BTN_LEFT && !modifiers && held && !link) startClickSync();
```

The guard avoids rearming a live timer, including resize synchronization. The comparison timer requests a 16 ms timeout. Its callback can run late when the event loop is busy. Normal frame output or cancellation can end it earlier.

Use the same kitty defaults and isolated HOME as in the main report. Run `python3 measure.py --fine --patch --reps 20 casty` with BENCH_CASTY pointing at A, B, B, A in turn. Repeat with `--vary`. For the hold control flush immediately after mouse down, sleep 60 ms with `time.sleep(.060)`, then reset the start time just before mouse up. Use the repeating patch and order A B T B A T, where T uses tweb instead of casty. This measures release to visible pixel and excludes the hold. Use fresh processes, two warmups per process and no tracing for the timings. Compare the exact RGB at (200, 200) with the intended value on every timed click.

## Latency

Each entry is median / nearest-rank P95 in ms. The pooled column uses all 40 timed clicks, including the first measured click in each process. Compare within the same scene. The hold timer begins 60 ms later in the input sequence. The [raw samples](sync.csv) include RGB values. Diagnostic rows are separate from this table.

| Scene | Variant | First | Second | Pooled |
|---|---|---:|---:|---:|
| Repeating patch | A | 20.25 / 21.1 | 20.35 / 21.3 | 20.30 / 21.3 |
| Repeating patch | B | 20.60 / 21.5 | 20.70 / 21.2 | 20.70 / 21.5 |
| Varying patch | A | 20.40 / 21.1 | 20.50 / 21.6 | 20.50 / 21.6 |
| Varying patch | B | 22.60 / 23.5 | 22.55 / 23.5 | 22.60 / 23.5 |
| 60 ms hold | A | 17.55 / 19.0 | 17.70 / 18.1 | 17.65 / 18.8 |
| 60 ms hold | B | 18.30 / 18.8 | 18.40 / 19.0 | 18.40 / 19.0 |
| 60 ms hold | TWeb | 16.85 / 18.0 (retry) | 17.05 / 17.6 | 17.00 / 18.0 |

All 280 timed RGB samples matched. The first TWeb process missed the initial blue marker, so r1 was taken on a fresh display after the other runs. Electron logged a GPU process failure during teardown. The observed A versus TWeb gap with a 60 ms hold was 0.65 ms, below the 1 ms polling interval.

Earlier synchronization failed to lower the median in either order for any of the three scenes. The strongest counterexample is varying color. Both B runs were about 2.1 ms slower than A. The smaller differences on the repeating patch and hold control remain hard to resolve with two runs and 1 ms polling.

## Existing synchronization and timing

Separate runs enabled CASTY_TRACE_MOUSE=1, with a fresh CASTY_TRACE_DIR for each process. The CSV labels these diag. After two warmups, group events at pointer-send for mouseReleased. Take the first sync-end, frame-sent and frame-ack in each group. The following are medians in ms across 20 clicks per row. ACK is a terminal protocol reply, not a physical presentation timestamp.

| Scene | Sync held | Release request to frame submission | Release request to ACK | Frame path |
|---|---:|---:|---:|---|
| B repeating | 8 | 9 | 12 | 19 reused placements, 1 patch |
| B varying | 10 | 10 | 14 | 20 patches |
| A varying | 1 | 9 | 12 | 20 patches |

In each row all 20 intervals ended with a frame. The original varying path already started synchronized output at image comparison. B started it earlier, suppressing the later start because the timer was live. This changed the time spent holding updates from 1–2 ms to 9–11 ms. In these traces frame submission and acknowledgement were both later. The comparison does not isolate kitty scheduling from Chrome or host jitter. The timer expiring before a changed frame does not explain this sample.

## Unchanged-page check

In a separate traced copy I (idle in the CSV), keep B's timer and make every odd click leave the page untouched. On even clicks run the original alternating paint handler. For each odd release, append a terminal marker to the same write as the start sequence. Save the cursor, move to row 1 column 1, set a red or blue truecolor background alternating between trials, print 48 spaces, reset attributes and restore the cursor. This changes terminal text independently of the browser. Poll (200, 8) every millisecond for up to 120 ms. After another 40 ms check the marker again and compare the page pixel at (200, 200) to its pre-click value. Wait 100 ms before the next click. Confirm the next page color with the normal harness. Include the two warmup pairs for this safety check.

The marker appeared in all 22 trials before the next click, in 23.40–32.27 ms from injection (median 28.39 ms). The page pixel stayed unchanged in all 22 checks. The sync ended without a frame 21 times in 15–17 ms, median 16 ms. The second warmup produced a patch and ended synchronization after 11 ms despite an unchanged sample pixel. Each subsequent changed click showed the expected color. See the [individual checks](sync-idle.csv). These results do not establish a hard timeout guarantee under event-loop stalls.

The first release can coincide with a picker, dialog, resize or unrelated terminal update outside this synthetic setup. Beginning the comparison timer early also makes cancellation and cleanup responsible for an interval that can exist without a worker request. This experiment does not test remote terminals or concurrent UI changes. It provides no evidence of a latency gain from moving this start earlier.
