#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import { execute } from './engine.mjs';
import { assertInstalledVersion, classify, compare, fixturePath, hash, loadCorpus, percentile, sourceIdentity } from './lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const specs = {
  baseline: { player: 'swf2es-player-baseline', codegen: 'swf2es-codegen-baseline', version: '0.1.63' },
  candidate: { player: '@swf2es/player', codegen: '@swf2es/codegen', version: '0.1.66' },
};
const { values } = parseArgs({ options: {
  cache: { type: 'string' }, out: { type: 'string' }, engine: { type: 'string', default: 'node' },
  version: { type: 'string', default: 'both' }, browser: { type: 'string' },
} });
if (!values.cache || !values.out || !['node', 'chromium', 'both'].includes(values.engine) || !['baseline', 'candidate', 'both'].includes(values.version)) {
  throw new Error('Usage: node corpus.mjs --cache <reviewed-synthetic-cache> --out <report.json> [--engine node|chromium|both] [--version baseline|candidate|both] [--browser <executable>]');
}
const manifest = JSON.parse(await fs.readFile(path.join(here, 'corpus-manifest.json')));
for (const [role, s] of Object.entries(specs)) {
  if (s.version !== manifest[role].version) throw Error('Corpus version registry drift');
  await assertInstalledVersion(s.player, s.version); await assertInstalledVersion(s.codegen, s.version);
}
const cases = await loadCorpus(path.resolve(values.cache), manifest);
const versions = values.version === 'both' ? ['baseline', 'candidate'] : [values.version];
const report = {
  schema: 1, task: 'CFN-526', kind: 'synthetic-AVM1-semantic-corpus',
  environment: { node: process.version, platform: process.platform, arch: process.arch, cpus: os.cpus()[0]?.model },
  referenceKind: manifest.referenceKind, frameBudget: 100,
  assertions: 'Exact trace and request multisets, including duplicates; archived projector records have no reliable total order.',
  limitations: ['No newly executed Flash reference', 'Not a playable-game certificate', 'Semantic runs have audio disabled; no visual claims', 'Versions use stock published npm closures'],
  manifestSha256: hash(await fs.readFile(path.join(here, 'corpus-manifest.json'))),
  lockSha256: hash(await fs.readFile(path.join(here, 'package-lock.json'))),
  toolIdentity: await sourceIdentity(['corpus.mjs', 'engine.mjs', 'lib.mjs']),
  results: [], engines: [],
};
function add(engine, version, fixture, observed) {
  report.results.push({ engine, version: specs[version].version, role: version, id: fixture.id, issue: fixture.issue,
    inputSha256: fixture.inputSha256, ...compare(observed, fixture.oracle), observed,
    logicalMs: { p50: percentile(observed.logicalMs, .5), p95: percentile(observed.logicalMs, .95), p99: percentile(observed.logicalMs, .99) } });
}

async function nodeRun(role) {
  const s = specs[role], { Avm1, Player } = await import(s.player), { createCodegen } = await import(s.codegen);
  const started = performance.now();
  const wasm = await fs.readFile(require.resolve(`${s.codegen}/codegen.wasm`));
  const codegen = await createCodegen(await WebAssembly.compile(wasm));
  report.engines.push({ engine: 'node', role, version: s.version, status: 'PASS', codegenWasmSha256: hash(wasm), codegenInitMs: performance.now() - started });
  for (const fixture of cases) {
    const read = async input => {
      const key = fixturePath(input, fixture.name), bytes = fixture.files.get(key);
      return { status: bytes ? 200 : 404, headers: [], bytes: bytes ? new Uint8Array(bytes) : null };
    };
    add('node', role, fixture, await execute({ Avm1, Player, codegen, read, name: fixture.name }));
  }
}

async function browserRun(role) {
  const { build } = await import('esbuild');
  const { chromium } = await import('playwright-core');
  const s = specs[role];
  const bundle = await build({ stdin: { contents: `
    import {Avm1,Player} from ${JSON.stringify(s.player)};
    import {createCodegen} from ${JSON.stringify(s.codegen)};
    import {execute} from './engine.mjs';
    const ready = WebAssembly.compileStreaming(fetch('/codegen.wasm')).then(createCodegen);
    window.runCorpusCase = async name => execute({Avm1,Player,codegen:await ready,name,read:async input=>{
      const url=new URL(input); if(url.origin!==location.origin||!url.pathname.startsWith('/'+name+'/'))throw Error('outside fixture');
      const response=await fetch(url); return {status:response.status,headers:[],bytes:response.ok?new Uint8Array(await response.arrayBuffer()):null};
    }});`, resolveDir: here }, bundle: true, write: false, target: 'es2022', platform: 'browser' });
  let browser;
  try {
    browser = await chromium.launch({ executablePath: values.browser || process.env.BROWSER_PATH || undefined, headless: true, args: ['--mute-audio'] });
  } catch (error) {
    report.engines.push({ engine: 'chromium', role, status: 'BLOCKED', reason: String(error).split('\n')[0] });
    return;
  }
  try {
    report.engines.push({ engine: 'chromium', role, version: s.version, browser: browser.version(), status: 'PASS' });
    const page = await browser.newPage();
    let current;
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(String(error)));
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'https://fixture.test') return route.abort();
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><script src="/runner.js"></script>' });
      if (url.pathname === '/runner.js') return route.fulfill({ contentType: 'text/javascript', body: Buffer.from(bundle.outputFiles[0].contents) });
      if (url.pathname === '/codegen.wasm') return route.fulfill({ contentType: 'application/wasm', path: require.resolve(`${s.codegen}/codegen.wasm`) });
      let key; try { key = fixturePath(url.href, current?.name); } catch { return route.abort(); }
      const bytes = current.files.get(key);
      return route.fulfill({ status: bytes ? 200 : 404, body: bytes || '' });
    });
    await page.goto('https://fixture.test/');
    await page.waitForFunction(() => typeof window.runCorpusCase === 'function');
    for (const fixture of cases) {
      current = fixture;
      const observed = await page.evaluate(name => window.runCorpusCase(name), fixture.name);
      observed.errors.push(...pageErrors.splice(0));
      add('chromium', role, fixture, observed);
    }
  } finally { await browser.close(); }
}

for (const role of versions) {
  if (values.engine !== 'chromium') await nodeRun(role);
  if (values.engine !== 'node') await browserRun(role);
}
report.comparison = [];
for (const engine of ['node', 'chromium']) for (const fixture of cases) {
  const rows = report.results.filter(r => r.engine === engine && r.id === fixture.id);
  if (rows.length) report.comparison.push({ engine, id: fixture.id, classification: classify(rows.find(r => r.role === 'baseline'), rows.find(r => r.role === 'candidate')) });
}
report.summary = {
  PASS: report.results.filter(r => r.status === 'PASS').length,
  FAIL: report.results.filter(r => r.status === 'FAIL').length,
  BLOCKED: report.engines.filter(r => r.status === 'BLOCKED').length + report.results.filter(r => r.status === 'BLOCKED').length,
};
await fs.mkdir(path.dirname(path.resolve(values.out)), { recursive: true });
await fs.writeFile(values.out, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ report: path.resolve(values.out), ...report.summary }));
// Known semantic differences deliberately remain FAIL. No --accept-known switch.
process.exitCode = report.summary.FAIL ? 1 : report.summary.BLOCKED ? 2 : 0;
