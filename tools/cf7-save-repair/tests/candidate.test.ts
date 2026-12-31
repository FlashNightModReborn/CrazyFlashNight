// Synthetic files only. Invoke the real TypeScript entry points in fresh processes.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { exportCandidate, readBusinessCopy } from '../src/candidate.js';

const snapshot = {
  version: '3.0', lastSaved: '2026-04-15 15:03:28',
  inventory: { 装备栏: { 上装装备: { name: '黑色�夫装' } } },
  '4': ['闪现'],
  '5': [['闪现', 1, false, '武术', true], ['闪现', 4, true, '武术', true]],
  ext: { foreign: { message: 'a : "str" \\ slash', _store: 'business value' },
    bookshelf: { active: { id: 'prior' } }, settingsReceipt: { v: 1 } },
};
// A damaged header is never authenticated by this tool or included in the candidate.
const original = JSON.stringify({ _store: { slot: 'old', digest: 'unverified�' }, ...snapshot });
let root: string, source: string, output: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'cf7-repair-'));
  source = join(root, 'saves', 'test.json');
  output = join(root, 'review');
  mkdirSync(dirname(source));
  writeFileSync(source, original);
  mkdirSync(join(root, 'launcher', 'data'), { recursive: true });
  writeFileSync(join(root, 'launcher', 'data', 'save_repair_dict.json'), JSON.stringify({
    schemaVersion: 1, items: ['黑色功夫装'], skills: [], mods: [], enemies: [], hairstyles: [],
    taskChains: [], stages: [],
  }));
});
afterEach(() => {
  if (dirname(resolve(root)) !== resolve(tmpdir()) || !basename(root).startsWith('cf7-repair-')) throw new Error('unexpected fixture path');
  rmSync(root, { recursive: true });
});

function cli(kind: 'text' | 'skills', ...extra: string[]) {
  const entry = kind === 'text' ? 'src/index.ts' : 'src/skill-duplicate-repair.ts';
  const flags = kind === 'text' ? ['--project-root', root] : [];
  return spawnSync(process.execPath, ['--import', 'tsx', entry, source, ...flags, ...extra], {
    cwd: resolve(import.meta.dirname, '..'), encoding: 'utf8', timeout: 15000, windowsHide: true,
  });
}
function unchanged() {
  expect(readFileSync(source, 'utf8')).toBe(original);
  expect(readdirSync(dirname(source))).toEqual(['test.json']);
}

for (const kind of ['text', 'skills'] as const) describe(kind, () => {
  it('keeps dry-run and old --apply completely read-only', () => {
    const scan = cli(kind);
    expect(scan.status, scan.stderr).toBe(0);
    expect(scan.stdout).not.toContain('unverified�');
    unchanged();
    const apply = cli(kind, '--apply', '--export-dir', output, '--keep-row', '1', '--confirm', 'DUPLICATE-SKILL-ROWS');
    expect(apply.status).toBe(1);
    expect(apply.stderr).toContain('--apply');
    expect(existsSync(output)).toBe(false);
    unchanged();
  }, 30000);
  it('exports only the requested repair to a separate review candidate', () => {
    const extra = kind === 'text' ? [] : ['--keep-row', '1', '--confirm', 'DUPLICATE-SKILL-ROWS'];
    const run = cli(kind, '--json', '--export-dir', output, ...extra);
    expect(run.status, run.stderr).toBe(0);
    const published = JSON.parse(run.stdout);
    expect(published).toMatchObject({ status: 'unverified_candidate', hostImportRequired: true, removedStore: true });
    expect(published.candidatePath).toBe(join(output, 'candidate.json'));
    expect(JSON.parse(readFileSync(published.reportPath, 'utf8')).status).toBe('unverified_candidate');
    const expected = structuredClone(snapshot);
    if (kind === 'text') expected.inventory.装备栏.上装装备.name = '黑色功夫装';
    else expected['5'][0] = ['', 0, false, '', true];
    expect(JSON.parse(readFileSync(published.candidatePath, 'utf8'))).toEqual(expected);
    unchanged();
  }, 20000);
  it('refuses exports in the save tree', () => {
    const extra = kind === 'text' ? [] : ['--keep-row', '0', '--confirm', 'DUPLICATE-SKILL-ROWS'];
    const run = cli(kind, '--export-dir', join(dirname(source), 'candidate'), ...extra);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('protected_export_path');
    unchanged();
  }, 20000);
});

it('keeps the explicit skill confirmation and per-group choice', () => {
  const run = cli('skills', '--export-dir', output, '--keep-row', '1');
  expect(run.status).toBe(1);
  expect(run.stderr).toContain('DUPLICATE-SKILL-ROWS');
  expect(cli('skills', '--export-dir', output, '--confirm', 'DUPLICATE-SKILL-ROWS').status).toBe(1);
  expect(existsSync(output)).toBe(false);
  unchanged();
}, 30000);

it('refuses automatic removal of extensions used by Host import review', () => {
  const damaged = original.replace('prior', 'pr�or');
  writeFileSync(source, damaged);
  const run = cli('text', '--export-dir', output);
  expect(run.status).toBe(1);
  expect(run.stderr).toContain('manual_review_required');
  expect(readFileSync(source, 'utf8')).toBe(damaged);
  expect(existsSync(output)).toBe(false);
}, 20000);

it.each(['SAVES', '.history', '.runtime-handoff', 'SettingsWriteJournal', '#SharedObjects'])(
  'refuses reserved path %s before creating it',
  name => {
    const path = join(root, 'launcher', name);
    expect(() => exportCandidate(readBusinessCopy(source), path, {})).toThrow(/protected_export_path/);
    expect(existsSync(path)).toBe(false);
    unchanged();
  },
);
it('refuses pre-existing output and active archive directories', () => {
  mkdirSync(output);
  const file = join(output, 'candidate.json');
  writeFileSync(file, 'original');
  const copy = readBusinessCopy(source);
  expect(() => exportCandidate(copy, output, {})).toThrow(/export_directory_exists/);
  expect(readFileSync(file, 'utf8')).toBe('original');
  writeFileSync(join(output, '.writer.lock'), 'owner');
  expect(() => exportCandidate(copy, join(output, 'second'), {})).toThrow(/protected_export_path/);
  unchanged();
});
it('refuses linked parents even under unrelated names', () => {
  symlinkSync(dirname(source), output, process.platform === 'win32' ? 'junction' : 'dir');
  expect(() => exportCandidate(readBusinessCopy(source), join(output, 'bypass'), {})).toThrow(/export_parent|aliased_export/);
  unchanged();
});
it('refuses stale input or restored proof', () => {
  const copy = readBusinessCopy(source);
  copy.snapshot._store = {};
  expect(() => exportCandidate(copy, output, {})).toThrow(/bound_snapshot/);
  delete copy.snapshot._store;
  writeFileSync(source, original + '\n');
  expect(() => exportCandidate(copy, output, {})).toThrow(/stale_input/);
  expect(existsSync(output)).toBe(false);
});
it('preserves ordinary business data from UTF-8 BOM input without creating store metadata', () => {
  writeFileSync(source, '\uFEFF' + JSON.stringify(snapshot));
  const copy = readBusinessCopy(source);
  expect(copy.snapshot).toEqual(snapshot);
  expect(copy.removedStore).toBe(false);
});
it.each(['{"a":1,"a":2}', '{"ext":{"a":1,"\\u0061":2}}', '[]', 'null', '{"v":1e999}', '{"v":9007199254740993}'])(
  'rejects ambiguous or lossy input %s',
  raw => {
    writeFileSync(source, raw);
    expect(() => readBusinessCopy(source)).toThrow();
    expect(readFileSync(source, 'utf8')).toBe(raw);
  },
);
