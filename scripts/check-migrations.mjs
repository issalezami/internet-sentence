// Migrations already applied to the live database must never change, and new ones are numbered in order.
// worker/migrations/applied.sha256 lists the applied files with their hashes; add a line after applying a new one.
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const dir = 'worker/migrations';
const problems = [];
const applied = readFileSync(`${dir}/applied.sha256`, 'utf8').trim().split('\n').map((l) => l.trim().split(/\s+/));
for (const [hash, file] of applied) {
  let now;
  try { now = createHash('sha256').update(readFileSync(`${dir}/${file}`)).digest('hex'); } catch { problems.push(`${file}: deleted`); continue; }
  if (now !== hash) problems.push(`${file}: changed after it was applied to the live database — add a new migration instead`);
}
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
files.forEach((f, i) => {
  const n = Number(f.slice(0, 4));
  if (!/^\d{4}_[a-z0-9_]+\.sql$/.test(f)) problems.push(`${f}: name must be NNNN_words.sql`);
  if (n !== i + 1) problems.push(`${f}: expected number ${String(i + 1).padStart(4, '0')}`);
});
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log(`migrations ok: ${files.length} files, ${applied.length} applied and unchanged`);
