// E1: disk per indexed result and leaderboard query latency (better-sqlite3, the production driver).
import { openResultsDatabase } from '../../../dist-server/lib/db/index.js';
import { statSync, rmSync } from 'node:fs';
const file = process.argv[2]; rmSync(file, { force: true }); rmSync(file + '-wal', { force: true });
const db = openResultsDatabase(file);
const PLAYERS = 1000, DAYS = 30;
const did = (i) => `did:plc:${i.toString(36).padStart(24, 'x')}`;
const day = (d) => new Date(Date.UTC(2026, 10, 1 + d)).toISOString().slice(0, 10);
const t0 = performance.now();
for (let d = 0; d < DAYS; d++) for (let p = 0; p < PLAYERS; p++) {
  db.upsertResult({ did: did(p), puzzleDate: day(d), puzzleId: `mini-${day(d)}`, timeSeconds: 30 + (p * 7 + d) % 300,
    revealCount: p % 3, checkCount: p % 2, completedAt: `${day(d)}T19:20:30.123Z`,
    uri: `at://${did(p)}/io.github.cse-210-group-09.xword.result/${day(d)}`,
    cid: 'bafyrei' + (p * 31 + d).toString(36).padStart(52, 'a') });
}
const insertMs = performance.now() - t0;
db.close();
const bytes = statSync(file).size + (statSync(file + '-wal', { throwIfNoEntry: false })?.size ?? 0);
const db2 = openResultsDatabase(file);
const lat = (n) => { const xs = []; for (let r = 0; r < 200; r++) { const follows = Array.from({ length: n }, (_, i) => did((i * 13 + r) % (PLAYERS * 2))); const t = performance.now(); db2.getResultsForDate(day(r % DAYS), follows); xs.push(performance.now() - t); } xs.sort((a, b) => a - b); return { p50: +xs[100].toFixed(3), p95: +xs[190].toFixed(3), max: +xs[199].toFixed(3) }; };
const out = { rows: PLAYERS * DAYS, bytes, bytesPerRow: Math.round(bytes / (PLAYERS * DAYS)), insertMsPerRow: +(insertMs / (PLAYERS * DAYS)).toFixed(4),
  leaderboardQueryMs: { follows100: lat(100), follows1000: lat(1000), follows5000: lat(5000) } };
console.log(JSON.stringify(out, null, 1));
