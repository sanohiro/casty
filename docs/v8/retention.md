# Repeating crops and repeating frames

[Full Japanese report](retention.ja.md) · [Reproduction](../../test/README.md#retention-and-receiver-controls) · [Raw data](data/retention/) · [Earlier Intel trial](adaptive-x64.md)

Apple M1, Node 24.1.0 and 26.15.1, experimental source eaa2ced. All variants
run in temporary checkouts. Keep adoption open pending native Intel replication
and evidence that these patterns occur after normal sender deduplication.

## Worker measurements

Each entry gives Node 24 / 26 median paired round-trip changes across eight
rotations after two warmups. Each rotation checks coordinates and patch bytes
for 23 comparisons against a seed. Each group includes its own PR #103
two-state reference. The four-state version estimates the period from the
last four center samples and checks width and every byte before reuse.
It can retain four raw and compressed pairs per slot.

| Photo | Up to four states | Also cache exact frame results |
|---|---:|---:|
| Still | +0.1 / −0.6% | +3.8 / +3.6% |
| Two states | +0.8 / −0.3% | −41.9 / −41.1% |
| Three states | −20.2 / −24.3% | −19.1 / −23.9% |
| Four states | −17.7 / −22.0% | −17.0 / −21.5% |
| Two to three | −8.2 / −10.7% | −21.6 / −22.5% |
| New every frame | +0.5 / −0.3% | +2.3 / +1.2% |

The exact frame cache shares a prefix, checks the complete suffix and replays
cloned patches only against the same base and geometry. It considers local
256–768 KiB candidates and retains up to 16 entries with 3,840 KiB of suffixes
and patches plus the common prefix. The first 256 KiB prefix exceeded the
257,997 common bytes here. Reducing it to 224 KiB and adding a four-byte
sample near the end to the length key reduced overwrites. This threshold
was tuned on the measured corpus. The two-state input repeats an entire
frame every 12 candidates as a consequence of the fixture ordering.

In a 48-frame control, splitting IDAT chunks differently preserved pixels.
Against four-state crops alone, saving immediately cut time by 68.3 / 67.6%
on exact repeats. Requiring a repeated key among 16 candidates before saving
cut time by 44.6 / 44.2%. For distinct encodings with colliding keys, the
latter still cost 1.9 / 1.4%. When the key also changed, the difference
was −0.1 / −0.2%.

In 21 other synthetic scenes the four-state cache added no crop hits over
two states. Both reused 22 crops across two ad scenes. Exact hits came
only from consecutive duplicates in the article scene that the sender
normally skips. Deferring insertion cut cumulative suffix and patch copies
from 27.6 / 27.7 MB to 0.19 MB each. These are forced comparisons and
exclude prefix copies and allocation overhead.

## Receiver and scheduling

For the original two-state trial, all 144 commands and PNG payloads matched
after replacing random shared-memory names. Replaying them without the Worker
at 30 Hz gave 400 / 401 ms of parser CPU in duplicate controls. Replaying the
first Node 24 rotation's two recorded schedules gave 399 / 406 ms across four
rotations. The earlier large difference did not consistently reproduce.
Moving writes from ahead of time to immediately before sending gave 400 / 398 ms.
Adding 3 or 5 ms of synthetic sender load gave 383 or 374 ms of parser CPU.
The cause remains open. These measurements do not identify core placement
or clock frequency. Median absolute scheduling error ranged from 0.54 to 0.74 ms.

Normal scheduling in six synthetic scenes at 30 Hz used kitty 0.45.0's headless
parser over shared memory. Median combined sender and parser CPU across three
rotations fell from 1327 / 1286 ms at b077496 to 1212 / 1154 ms with four
states and 1165 / 1125 ms with exact reuse too. Inflations fell from 144 to
129 with exact reuse. Mean per-scene p95 parser reply latency changed from
11.22 / 11.52 to 11.29 / 11.04 ms. Median output count was 144, with some
runs at 140 or 141. Separate lockstep runs verified 864 reconstructed outputs.
This excludes GPU presentation, Chrome and SSH.

## V8 findings

Separate Worker profiles show two-state inflation samples falling from
556 / 454 to 297 / 251 with exact reuse. For four states, deflate samples
fell from 233 / 244 to 72 / 79 with crop retention alone.

Early TurboFan replaced four byte loads with one 32-bit load for DataView
on both builds, but the helper grew by 440 / 488 bytes. Normal compilation
showed neither a standalone TurboFan lookupCrop nor inlining into crop.
Changing a single probe per crop moved paired timings by −0.9 to +0.6%.
Initializing pause up front retained the same Maglev wrong-map and missing
property feedback deoptimizations in the four-state version. Neither
source change showed a repeatable general gain.
