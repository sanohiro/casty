# When to skip PNG recompression

[日本語](adaptive-trial.ja.md) · [Reproduction](../../test/README.md#adaptive-crop-trial) · [Data](data/adaptive-trial/) · [M1 follow-up](return.md)

**Hold adoption.** The Worker gets faster with a stationary or alternating photo. The gain has yet to justify the cost across workloads with normal queueing and the receiver included.

The research branch combines two changes against casty 2.0.1 at b077496. Large inline writes recycle a buffer only after successful synchronous writes. For file and shared memory updates with multiple crops, reuse an encoded PNG after matching the width and every byte. These paths use different transports. Their savings cannot be added.

For crops of 16–256 KiB per slot, retain a second entry when the middle four bytes match the sample two observations ago. After four successive misses release both entries. Resume saving on the eighth observation or earlier on a matching sample. These counts are experimental. Input PNG inflation continues.

## Apple M1 results

Node 24.1.0 and 26.15.1. Eight rotations of baseline, single entry and trial produced byte-identical patches on [24](data/adaptive-trial/trial24/worker.jsonl) and [26](data/adaptive-trial/trial26/worker.jsonl). Median paired changes in Worker round-trip time from baseline to trial follow.

| Photo while a separate marker moves | 24 | 26 |
|---|---:|---:|
| Stationary | −24.0% | −30.7% |
| A→B→A | −21.7% | −26.5% |
| A→B→C→A | +1.1% | −0.6% |
| Two states then three | −12.3% | −15.4% |
| Always changing | −0.5% | +0.7% |

Stationary, alternating and switching won 8/8 pairs each on both builds. A separate shared memory test through kitty 0.45.0 checked 576 outputs against source pixels across six scenes, 24 frames, two implementations and two Node builds.

Across four rotations of those scenes at 30 Hz, median sender CPU went from 1394 to 1314 ms on 24 and 1257 to 1213 ms on 26. Parser CPU went from 538 to 622 ms and 585 to 667 ms. Combined CPU went from 1931 to 1935 ms and 1849 to 1880 ms. Each metric was aggregated separately. Median output counts were 144 for both on 24 and 142.5 to 141.5 on 26. The cause of the receiver difference remains open.

## Inline output

The pseudo-terminal test checked output hashes. Sender CPU per roughly 1 MiB went from 3.072 to 3.011 ms on [24](data/adaptive-trial/tty24.jsonl) and 3.036 to 2.981 ms on [26](data/adaptive-trial/tty26.jsonl). Elapsed time went from 7.372 to 7.347 ms and 7.167 to 7.169 ms. Medians across four rotations. Check input latency over SSH and the cost of retaining up to 8 MiB.

## How often did reuse occur in 21 scenes?

We ran two 24 Hz rotations including articles, ads, feeds, games and videos. The one-ad and two-ad scenes saved 11 crop encodes each in every rotation on both versions. The other 19 had no hits. Frequency on live sites remains unknown.

| Baseline to trial | Median outputs | Combined CPU ms | Mean scene p50 ms | Mean scene p95 ms |
|---|---:|---:|---:|---:|
| [24](data/adaptive-trial/trial24/) | 472→473 | 8128→8228 | 15.78→15.91 | 24.93→26.22 |
| [26](data/adaptive-trial/trial26/) | 474→473 | 6847→6855 | 13.02→12.97 | 21.23→20.20 |

Unequal output counts and two rotations leave small differences unresolved. We reran both rotations of the seven additional scenes on 24 after an interruption. In separate profiles with the stationary photo, compression samples fell from [229](data/adaptive-trial/trial24/base.jsonl) to [17](data/adaptive-trial/trial24/trial.jsonl) on 24 and from [243](data/adaptive-trial/trial26/base.jsonl) to [12](data/adaptive-trial/trial26/trial.jsonl) on 26. Inflation still accounted for 549/690 and 452/586 trial samples. Sample counts alone cannot establish elapsed time.

Next, isolate the receiver with identical payloads and timing. The [Intel x64 replication](adaptive-x64.md) covers this combined trial separately from earlier single-policy runs.
