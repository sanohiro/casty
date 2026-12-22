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
