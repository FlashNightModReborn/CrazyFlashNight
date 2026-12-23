'use strict';
// Isolated replay of the exact #552 baseline test bodies and candidate gates.
// Only foreground inputs are copied; production files and Git refs are read-only.
// node docs/issue-552/repro-foreground.cjs [repo-root] [baseline-ref]
// Optional FOREGROUND_DOTNET runs the already-built portable Host on the extra room.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { execFileSync } = require('node:child_process');
const root = path.resolve(process.argv[2] || path.join(__dirname, '../..'));
const base = process.argv[3] || '2065e89fcb9cc604909cf5cbd7c1443b0edd8b40';
const output = path.join(root, 'tmp/issue552/foreground-repro');
fs.mkdirSync(output, { recursive: true });
const requireAt = createRequire(path.join(root, 'tools/map-foreground/test.cjs'));
function load(file, ref, sourceRoot = root, exports = '{}') {
  const tests = [];
  const text = ref ? execFileSync('git', ['show', `${ref}:${file}`], { cwd: root, encoding: 'utf8' }) : fs.readFileSync(path.join(root, file), 'utf8');
  const source = text.replace(/const (ROOT|PROJECT) = path\.resolve\(__dirname, '\.\.\/\.\.'\);/, (_, name) => `const ${name} = ${JSON.stringify(sourceRoot)};`);
  const req = name => name === 'node:test' ? ((name, ...args) => tests.push({ name, fn: args.at(-1) })) : requireAt(name);
  const helpers = new Function('require', '__dirname', 'module', source + '\nreturn ' + exports)(req, path.join(root, 'tools/map-foreground'), { exports: {} });
  return { tests, helpers };
}
const current = load('tools/map-foreground/test.cjs', null, root, '{projectFixture, configureAdditionalRoom, write, assertLegacyRaster}').helpers;
const { build, compareOutputs, writeOutputs } = requireAt('./pipeline.cjs');
const report = { baseline: base, evidence: 'isolated XML/SVG -> production generator -> exact test callback replay; no native pixels', cases: [] };
async function run(label, fn, expected) {
  let passed = true, error;
  const start = performance.now();
  try { await fn(); } catch (e) { passed = false; error = e.message; }
  report.cases.push({ label, expected, passed, ms: Math.round(performance.now() - start), ...(error ? { error } : {}) });
  assert.equal(passed, expected, `${label}: unexpected verdict`);
}
async function main() {
  const f = current.projectFixture();
  try {
    const added = current.configureAdditionalRoom(f);
    // On the frozen baseline this selects 深入禁区 room 4; future inputs may choose another free room.
    const result = await build({ root: f.root });
    const out = path.join(f.root, 'data/environment/foreground');
    writeOutputs(result, out, compareOutputs(result, out));
    report.addedRoom = added;
    for (const file of [
      'scripts/类定义/org/flashNight/gesh/depth/WorldDepthSpace.as',
      'scripts/类定义/org/flashNight/arki/scene/SceneManager.as',
      'scripts/类定义/org/flashNight/arki/scene/Cf6MapMechanism.as',
      'tools/cf6-map-runtime/Cf6MapMechanism.as.txt',
      'scripts/类定义/org/flashNight/arki/render/Sam4ProjectileTrail.as',
      'scripts/类定义/org/flashNight/arki/scene/StaticForegroundCache.as',
      'flashswf/levels/地图-军阀基地/LIBRARY/地图-军阀基地.xml',
      'data/environment/foreground/retained-cache.json'
    ]) current.write(f.root, file, fs.readFileSync(path.join(root, file)));
    const old = load('tools/map-foreground/test-retained-order.cjs', base, f.root);
    const next = load('tools/map-foreground/test-retained-order.cjs', null, f.root);
    await run('baseline: legal fifth room fails fixed whole-table assertion', () => old.tests.find(t => t.name.startsWith('protected: four optional')).fn(), false);
    await run('candidate: every retained-order callback accepts legal fifth room', async () => {
      for (const t of next.tests) await t.fn({ diagnostic() {} });
    }, true);
    const dotnet = process.env.FOREGROUND_DOTNET;
    if (dotnet) await run('candidate: real portable Host replays generated five-room catalog', () => {
      const log = execFileSync(dotnet, ['run', '--no-build', '--project', path.join(root, 'launcher/tests/MapForeground.Portable/MapForeground.Portable.csproj'), '--', f.root], { encoding: 'utf8', timeout: 90000 });
      fs.writeFileSync(path.join(output, 'portable-additional-room.log'), log);
      assert.match(log, /"failed":0/);
    }, true);
    await run('candidate: formal regeneration closes five-room outputs', async () => assert.deepEqual(compareOutputs(await build({ root: f.root }), out), []), true);
  } finally { f.cleanup(); }
  const art = current.projectFixture();
  try {
    const file = art.source.atlas.legacySvg;
    const original = fs.readFileSync(path.join(art.root, file), 'utf8');
    current.write(art.root, file, original.replace(/#[0-9a-fA-F]{6}/, c => c.toLowerCase() === '#215f93' ? '#931521' : '#215f93'));
    const result = await build({ root: art.root });
    const old = load('tools/map-foreground/test.cjs', base, art.root);
    await run('baseline: legal editable SVG color fails historical PNG golden', () => old.tests.find(t => t.name.startsWith('known legacy SVG')).fn(), false);
    await run('candidate: current source pixels remain independent after color edit', () => current.assertLegacyRaster(art.root, result), true);
  } finally { art.cleanup(); }
  fs.writeFileSync(path.join(output, 'before-after.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
}
main().catch(error => { console.error(error); console.log(JSON.stringify(report, null, 2)); process.exitCode = 1; });
