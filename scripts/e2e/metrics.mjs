// Ignore the trailing partial write when sampling a running process.
export function traceEvents(text) {
  return text.slice(0, text.lastIndexOf('\n') + 1).split('\n').filter(Boolean).map(line => JSON.parse(line));
}

export function stats(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const n = sorted.length;
  return {
    samples: n, missed: values.length - n,
    median: n ? (sorted[(n - 1) >> 1] + sorted[n >> 1]) / 2 : null,
    p95: n >= 20 ? sorted[Math.ceil(n * .95) - 1] : null,
    p99: n >= 100 ? sorted[Math.ceil(n * .99) - 1] : null,
    max: sorted.at(-1) ?? null,
  };
}

// Sender timings only. The terminal may still be decoding or drawing.
export function frameTimings(events) {
  const sent = events.filter(e => e.event === 'frame-sent');
  const ages = events.filter(e => e.event === 'cast-frame' && e.ageMs >= 0);
  return {
    intervalMs: stats(sent.slice(1).map((e, i) => e.at - sent[i].at)),
    castAgeMs: stats(ages.map(e => e.ageMs)),
    queueMs: stats(sent.map(e => e.queueMs)),
    prepareMs: stats(sent.map(e => e.prepareMs)),
    ackMs: stats(events.filter(e => e.event === 'frame-ack').map(e => e.wait)),
  };
}
