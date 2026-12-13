// Latency of the main routes on a LOCAL server only (wrangler dev). Refuses any other host.
// Usage: node scripts/load-local.mjs http://127.0.0.1:8788 3000 20
const [base = 'http://127.0.0.1:8788', total = '3000', conc = '20'] = process.argv.slice(2);
const host = new URL(base).hostname;
if (!['127.0.0.1', 'localhost'].includes(host)) { console.error('local servers only'); process.exit(1); }
const routes = [
  ['sentence', '/api/sentence?limit=50', 1], ['stats', '/api/stats', 1], ['poll', '/api/sentence?since=0&limit=50', 6],
  ['chunk', '/api/chunk/0', 1], ['overview', '/api/overview', 1], ['config', '/api/config', 1],
];
const bag = routes.flatMap(([n, p, w]) => Array(w).fill([n, p]));
const lat = {};
let sent = 0, errors = 0;
async function lane() {
  while (sent < Number(total)) {
    const [name, path] = bag[sent++ % bag.length];
    const t0 = performance.now();
    try { const r = await fetch(base + path); await r.arrayBuffer(); if (!r.ok) errors++; } catch { errors++; }
    (lat[name] ??= []).push(performance.now() - t0);
  }
}
const t0 = performance.now();
await Promise.all(Array.from({ length: Number(conc) }, lane));
const secs = (performance.now() - t0) / 1000;
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return +s[Math.min(s.length - 1, Math.floor(p / 100 * s.length))].toFixed(1); };
const all = Object.values(lat).flat();
const out = { requests: all.length, errors, rps: +(all.length / secs).toFixed(0), all: { p50: pct(all, 50), p95: pct(all, 95), p99: pct(all, 99) },
  routes: Object.fromEntries(Object.entries(lat).map(([k, a]) => [k, { p50: pct(a, 50), p95: pct(a, 95), p99: pct(a, 99) }])) };
console.log(JSON.stringify(out));
