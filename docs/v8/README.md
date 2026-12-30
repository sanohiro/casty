# Reconstructing fewer PNG rows in JavaScript

[日本語](README.ja.md) · [V8 findings](findings.md) · [Decisions](decisions.md) · [Reproduction](../../test/README.md#png-up-replay)

When a horizontal update moves down the page, the PNG Worker can start
from a row it already reconstructed. [PR 119](https://github.com/sanohiro/casty/pull/119)
changes the reconstruction after inflation. It still inflates the PNG
and compares the exact pixels.

|Workload|Observed change vs casty 2.0.1|
|---|---|
|Wide band moving between five positions, M1 and Ryzen 5950X WSL2, Node 24 and 26|Sender and Worker process CPU fell 59–64%. A fixed band stayed within 1%.|
|Same five positions, minimized Kitty on M1, Node 22, 24 and 26|Sender CPU fell 46–56%. Median terminal acknowledgement went from 7.9–9.0 ms to about 4.2 ms.|
|Mixed public pages and video replayed through the Worker on M1|Process CPU fell 0.4–1.6%. Some changes were close to run-to-run variation.|

On Node 24, slow clicks sometimes took longer with minimized Kitty.
In a [normal-window check](https://github.com/sanohiro/casty/blob/61c1077967e45303fa18e31c740a5485d2253594/docs/v8/visible.md) all 864 injected
clicks arrived. Median per-run page p95 was 6 ms for both baseline
copies and the candidate. These timings do not measure physical display
completion or establish a general browsing speedup.

The [research archive](https://github.com/sanohiro/casty/tree/61c1077967e45303fa18e31c740a5485d2253594/docs/v8) holds the [moving bands](https://github.com/sanohiro/casty/blob/61c1077967e45303fa18e31c740a5485d2253594/docs/v8/field.ja.md),
[dynamic replay](https://github.com/sanohiro/casty/blob/61c1077967e45303fa18e31c740a5485d2253594/docs/v8/dynamic.ja.md), comparison scripts, profiles
and rejected experiments. Its application code contains prototypes.
Use the main branch for the shipped implementation.

See [Address bar, tabs and hint mode](ui.md) for the separate JavaScript
measurements of input, rendering and CDP traffic.

[Performance experiments from the OSS index](oss-performance.md)

[Second pass through the OSS index](oss-performance-2.md)

[Further profiles from the OSS index](oss-performance-3.md)

[Frame delivery and input experiments](oss-performance-4.md)

[Capture deadlines and interactive streaming](oss-performance-5.md)

[Wheel input and full-width PNG updates](oss-performance-6.md)

[Editing and drawing in web apps](oss-performance-7.md)

[Chrome damage experiments](chrome-damage.md)

[Frame pacing and pending PNGs](frame-pacing.md)

[Drawing from input through terminal presentation](drawing-pipeline.md)

[Monaco input through terminal presentation](editor-presentation.md)

[Input, capture, video and SSH latency](interactive-latency.md)
