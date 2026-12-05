// E2: latency and memory of the production server under concurrent load (local, loopback).
import { readFileSync } from 'node:fs';
const [base, pid] = [process.argv[2], process.argv[3]];
const rss = () => Number(readFileSync(`/proc/${pid}/status`, 'utf8').match(/VmRSS:\s+(\d+)/)[1]) / 1024;
async function run(path, total, concurrency) {
  const lat = []; let next = 0, errors = 0, peak = rss();
  const timer = setInterval(() => { peak = Math.max(peak, rss()); }, 20);
  const t0 = performance.now();
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (next < total) { next++; const t = performance.now();
      try { const r = await fetch(base + path); await r.arrayBuffer(); if (r.status >= 500) errors++; } catch { errors++; }
      lat.push(performance.now() - t); }
  }));
  const secs = (performance.now() - t0) / 1000; clearInterval(timer); lat.sort((a, b) => a - b);
  const q = (p) => +lat[Math.floor(p * (lat.length - 1))].toFixed(2);
  return { path, total, concurrency, rps: Math.round(total / secs), p50: q(0.5), p95: q(0.95), p99: q(0.99), errors, peakRssMB: +peak.toFixed(1) };
}
const out = { idleRssMB: +rss().toFixed(1), runs: [] };
for (const [p, c] of [['/api/health', 10], ['/api/health', 100], ['/', 100], ['/client-metadata.json', 100]]) out.runs.push(await run(p, 5000, c));
out.afterRssMB = +rss().toFixed(1);
console.log(JSON.stringify(out, null, 1));
