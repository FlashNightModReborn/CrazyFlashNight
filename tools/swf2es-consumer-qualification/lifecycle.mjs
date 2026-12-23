#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { execute } from './engine.mjs';
import { assertInstalledVersion, compare, fixturePath, hash, loadCorpus, percentile, slope, sourceIdentity } from './lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), require = createRequire(import.meta.url);
const { values } = parseArgs({ options: { cache: { type: 'string' }, out: { type: 'string' }, rounds: { type: 'string', default: '10' },
  worker: { type: 'boolean', default: false }, role: { type: 'string', default: 'both' }, case: { type: 'string' }, observe: { type: 'string', default: 'both' } } });
const rounds = Number(values.rounds);
if (!values.cache || !values.out || !Number.isInteger(rounds) || rounds < 10 || rounds > 100) throw new Error('Use --cache <path> --out <json> --rounds 10..100');
const manifest = JSON.parse(await fs.readFile(path.join(here, 'corpus-manifest.json')));
const corpus = await loadCorpus(values.cache, manifest);
const workloadIds = ['09-stroke/stroke', '08-closure/scope-visible', '05-attach-movie/attach'];
if (!['both', 'baseline', 'candidate'].includes(values.role) || !['both', 'on', 'off'].includes(values.observe) || values.case && !workloadIds.includes(values.case)) throw Error('Invalid worker selection');
const workloads = workloadIds.filter(id => !values.case || id === values.case).map(id => corpus.find(c => c.id === id));
const report = { schema: 1, kind: 'isolated-manual-AVM1-lifecycle', environment: { node: process.version, platform: process.platform, arch: process.arch, cpu: os.cpus()[0]?.model },
  toolIdentity: await sourceIdentity(['lifecycle.mjs', 'engine.mjs', 'lib.mjs']),
  rounds, frameBudget: 100, audio: 'disabled', renderer: 'none; separate headless slice validates real CPU rendering',
  isolation: 'Synthetic hash-locked inputs, explicit in-memory fixture resolver, no file/network/navigation/storage host permissions',
  forbiddenMeasuresUsed: [], ownersUnavailable: ['Windows process-tree private commit', 'GPU', 'decoded audio PCM'],
  limitations: ['RSS is not Windows private commit', 'No forced collection or context loss', 'A positive finite-window slope does not establish a leak', 'Ten rounds and tiny fixtures do not qualify long CF7 sessions'], samples: [], summaries: [], negativeControl: null };
const roles = [
  { role: 'baseline', version: '0.1.63', player: 'swf2es-player-baseline', codegen: 'swf2es-codegen-baseline' },
  { role: 'candidate', version: '0.1.66', player: '@swf2es/player', codegen: '@swf2es/codegen' },
];
// Separate OS processes avoid the baseline's retained heap, package imports and
// earlier workloads contaminating the candidate's memory/latency samples.
if (!values.worker) {
  const childDir = path.join(path.dirname(path.resolve(values.out)), 'lifecycle-groups');
  await fs.mkdir(childDir, { recursive: true });
  const controls = [];
  for (const spec of roles) for (let i = 0; i < workloadIds.length; i++) for (const observation of ['off', 'on']) {
    const resultPath = path.join(childDir, `${spec.role}-${i}-${observation}.json`);
    await promisify(execFile)(process.execPath, [fileURLToPath(import.meta.url), '--worker', '--role', spec.role, '--case', workloadIds[i], '--observe', observation,
      '--cache', path.resolve(values.cache), '--out', resultPath, '--rounds', String(rounds)], { timeout: 60000 });
    const child = JSON.parse(await fs.readFile(resultPath));
    report.samples.push(...child.samples); report.summaries.push(...child.summaries);
    if (child.negativeControl) controls.push(child.negativeControl);
  }
  report.processIsolation = 'One OS process per version/workload/observation group; groups run sequentially';
  report.negativeControl = { status: controls.every(c => c.status === 'PASS') ? 'PASS' : 'FAIL', groups: controls };
  report.status = report.summaries.every(s => s.status === 'PASS') && report.negativeControl.status === 'PASS' ? 'PASS' : 'FAIL';
  report.lockSha256 = hash(await fs.readFile(path.join(here, 'package-lock.json')));
  await fs.writeFile(values.out, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ report: path.resolve(values.out), status: report.status, samples: report.samples.length, processGroups: report.summaries.length }));
  process.exit(report.status === 'PASS' ? 0 : 1);
}
for (const spec of roles.filter(r => values.role === 'both' || r.role === values.role)) {
  await assertInstalledVersion(spec.player, spec.version); await assertInstalledVersion(spec.codegen, spec.version);
  const { Avm1, Player, nativeMemory } = await import(spec.player);
  const { createCodegen } = await import(spec.codegen);
  const wasm = await WebAssembly.compile(await fs.readFile(require.resolve(`${spec.codegen}/codegen.wasm`)));
  for (const fixture of workloads) {
    for (const observe of [false, true].filter(v => values.observe === 'both' || v === (values.observe === 'on'))) {
      const initAt = performance.now(), codegen = await createCodegen(wasm), initMs = performance.now() - initAt;
      const group = [];
      for (let round = 0; round < rounds; round++) {
        const read = async input => {
          const key = fixturePath(input, fixture.name), bytes = fixture.files.get(key);
          return { status: bytes ? 200 : 404, headers: [], bytes: bytes ? new Uint8Array(bytes) : null };
        };
        const before = process.memoryUsage(), start = performance.now();
        const result = await execute({ Avm1, Player, codegen, read, name: fixture.name, observe });
        const elapsedMs = performance.now() - start;
        // Yield an ordinary task; no request to collect or compact the VM.
        await new Promise(resolve => setImmediate(resolve));
        const after = process.memoryUsage();
        const sample = { role: spec.role, version: spec.version, id: fixture.id, inputSha256: fixture.inputSha256, round,
          phase: round === 0 ? 'first-instance-shared-module' : 'warm-instance', observe, initMs: round === 0 ? initMs : 0,
          elapsedMs, before, after, nativeWasmBytes: typeof nativeMemory === 'function' ? nativeMemory() : null,
          codegenWasmBytes: codegen.memoryBytes(), heldActions: codegen.heldActions(), result,
          lifecycleStatus: result.destroyed && !result.errors.length && codegen.heldActions().held === 0 ? 'PASS' : 'FAIL',
          semantics: compare(result, fixture.oracle).status };
        group.push(sample); report.samples.push(sample);
      }
      report.summaries.push({ role: spec.role, version: spec.version, id: fixture.id, observe,
        status: group.every(s => s.lifecycleStatus === 'PASS') ? 'PASS' : 'FAIL',
        totalMs: { p50: percentile(group.slice(1).map(s => s.elapsedMs), .5), p95: percentile(group.slice(1).map(s => s.elapsedMs), .95), p99: percentile(group.slice(1).map(s => s.elapsedMs), .99) },
        slopesBytesPerRound: Object.fromEntries(['rss', 'heapUsed', 'external', 'arrayBuffers'].map(key => [key, slope(group.map(s => s.after[key]))])),
        codegenHighWaterBytes: Math.max(...group.map(s => s.codegenWasmBytes)),
        heldAfterDestroy: group.map(s => s.heldActions.held),
      });
    }
  }
  if (spec.role === 'candidate') {
    const codegen = await createCodegen(wasm), players = [], before = codegen.heldActions().held;
    try {
      for (let i = 0; i < 3; i++) {
        const avm = new Avm1(codegen, { url: 'https://fixture.test/stroke/main.swf', realTime: null, audio: null, print: () => {}, fileHost: null, navigate: null });
        const p = new Player(new Uint8Array(corpus.find(c => c.id === workloadIds[0]).files.get('/main.swf')), null, avm);
        players.push(p); await p.start();
      }
      const heldWithLiveOwners = codegen.heldActions().held;
      for (const p of players) p.destroy();
      const heldAfterDestroy = codegen.heldActions().held;
      report.negativeControl = { description: 'Three intentionally retained live players, then ordinary destroy; public compiler owner counter must discriminate', before, heldWithLiveOwners, heldAfterDestroy,
        status: heldWithLiveOwners === 3 && before === 0 && heldAfterDestroy === 0 ? 'PASS' : 'FAIL' };
    } finally { for (const p of players) if (!p.destroyed) p.destroy(); }
  }
}
report.status = report.summaries.every(s => s.status === 'PASS') && (!report.negativeControl || report.negativeControl.status === 'PASS') ? 'PASS' : 'FAIL';
report.lockSha256 = hash(await fs.readFile(path.join(here, 'package-lock.json')));
await fs.mkdir(path.dirname(path.resolve(values.out)), { recursive: true });
await fs.writeFile(values.out, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ report: path.resolve(values.out), status: report.status, samples: report.samples.length, negativeControl: report.negativeControl }));
process.exitCode = report.status === 'PASS' ? 0 : 1;
