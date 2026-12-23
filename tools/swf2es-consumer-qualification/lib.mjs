import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';

export const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export const sorted = values => [...values].sort();
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export async function sourceIdentity(files) {
  return Object.fromEntries(await Promise.all(files.map(async name => [name, hash(await readFile(new URL(name, import.meta.url)))])));
}
export async function assertInstalledVersion(name, expected) {
  const entry = createRequire(import.meta.url).resolve(name);
  const metadata = JSON.parse(await readFile(path.resolve(path.dirname(entry), '../package.json')));
  if (metadata.version !== expected) throw new Error(`Installed ${name} is ${metadata.version}, expected ${expected}`);
  return metadata;
}
export function compare(observed, oracle) {
  if (!oracle) return { status: 'BLOCKED', reason: 'missing-oracle' };
  if (observed.errors?.length) return { status: 'FAIL', firstDifference: { field: 'errors', actual: observed.errors } };
  for (const field of ['GET', 'lines']) {
    const expected = sorted(oracle[field] || []), actual = sorted(observed[field] || []);
    const index = expected.findIndex((value, i) => value !== actual[i]);
    if (index !== -1 || expected.length !== actual.length) {
      const at = index === -1 ? Math.min(expected.length, actual.length) : index;
      return { status: 'FAIL', firstDifference: { field, sortedIndex: at, expected: expected[at] ?? null, actual: actual[at] ?? null } };
    }
  }
  return { status: 'PASS' };
}
export function classify(baseline, candidate) {
  if (!baseline || !candidate || baseline.status === 'BLOCKED' || candidate.status === 'BLOCKED') return 'missing-evidence';
  if (baseline.status === 'PASS' && candidate.status === 'FAIL') return 'regression';
  if (baseline.status === 'FAIL' && candidate.status === 'PASS') return 'fixed';
  return candidate.status === 'FAIL' ? 'still-divergent' : 'unchanged-pass';
}
export function percentile(values, p) {
  if (!values.length) return null;
  const v = [...values].sort((a, b) => a - b);
  return v[Math.ceil(p * v.length) - 1];
}
export function slope(values) {
  if (values.length < 2) return 0;
  const n = values.length, mx = (n - 1) / 2, my = values.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += (i - mx) * (values[i] - my); den += (i - mx) ** 2; }
  return num / den;
}

/** Verify fixture and oracle bytes; reject stale/unreviewed inputs before execution. */
export async function loadCorpus(cache, manifest) {
  const cases = [];
  const realCache = await realpath(cache);
  for (const entry of manifest.archives) {
    const dir = path.join(realCache, entry.id), files = new Map();
    for (const item of entry.files) {
      const p = await realpath(path.join(dir, item.path));
      if (!p.startsWith(realCache + path.sep)) throw new Error('Fixture escaped cache');
      const bytes = await readFile(p);
      if (bytes.length !== item.bytes || hash(bytes) !== item.sha256) throw new Error(`Unreviewed fixture: ${entry.id}/${item.path}`);
      files.set(item.path, bytes);
    }
    const oracle = JSON.parse(files.get(entry.reference));
    const other = entry.additionalReference ? JSON.parse(files.get(entry.additionalReference)) : null;
    for (const name of entry.cases) {
      if (other && compare(other[name], oracle[name]).status !== 'PASS') throw new Error(`Conflicting historical oracles: ${entry.id}/${name}`);
      const allowed = new Map([...files].filter(([p]) => p.startsWith(`cases/${name}/`)).map(([p, bytes]) => [p.slice(`cases/${name}`.length), bytes]));
      cases.push({ id: `${entry.id}/${name}`, archive: entry.id, issue: entry.issue, name, oracle: oracle[name], files: allowed, inputSha256: hash(allowed.get('/main.swf')) });
    }
  }
  return cases;
}

/** This resolver cannot read a path the reviewed manifest did not name. */
export function fixturePath(input, name, origin = 'https://fixture.test') {
  const u = new URL(input);
  if (u.origin !== origin || u.username || u.password || u.search || u.hash || !u.pathname.startsWith(`/${name}/`)) throw new Error('URL outside exact fixture');
  const key = u.pathname.slice(name.length + 1);
  if (decodeURIComponent(key) !== key || key.includes('\\')) throw new Error('Encoded fixture path refused');
  return key;
}
