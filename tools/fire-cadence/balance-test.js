'use strict';
// Tests XML/source adapters and audit boundaries. No Flash/AVM1 claim.
// node tools/fire-cadence/balance-test.js --repo . --out tmp/fire-cadence-r5-tests.json
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const vm = require('node:vm');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const audit = require('./balance-scan.js');

async function main() {
  const args = process.argv.slice(2), arg = key => args[args.indexOf(key) + 1];
  const repo = path.resolve(args.includes('--repo') ? arg('--repo') : path.join(__dirname, '../..'));
  const out = args.includes('--out') ? path.resolve(arg('--out')) : null;
  const input = JSON.parse(cp.execFileSync(process.env.PYTHON || 'python3', [path.join(__dirname, 'balance-extract.py'), '--repo', repo], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
  const runtime = audit.loadSourceRuntime(repo, input), profiles = input.items.flatMap(audit.effectiveProfiles);
  const registry = JSON.parse(fs.readFileSync(path.join(repo, 'tools/fire-cadence/inventory-lifecycle-review.json')));
  const reviews = registry.reviews;
  const { computeWeaponRow } = await import(pathToFileURL(path.join(repo, 'tools/cf7-balance-tool/packages/core/src/formulas/weapons.ts')).href);
  const sourceMods = new Map(input.mods.map(row => [row.mod.name, row.source]));
  const tests = [];
  let candidateCliReceipt = null;
  function test(name, run) {
    try { run(); tests.push({ name, passed: true }); }
    catch (error) { tests.push({ name, passed: false, error: error.stack }); }
  }
  function info(name, key = 'data') {
    const value = profiles.find(x => x.profile.name === name && x.profileKey === key);
    assert.ok(value, name + '/' + key); return value;
  }
  const calc = (name, mods = [], key = 'data') => runtime.calc(info(name, key).profile, mods);
  const row = (name, mods = [], mode = 'continuous_auto', level = 0, key = 'data') => {
    const i = info(name, key), current = runtime.calc(i.profile, mods);
    const m = audit.modes(current.data).find(x => x.mode === mode && x.level === level);
    assert.ok(m, 'mode exists: ' + mode + '/' + level);
    return audit.buildRow(i, { names: mods, current }, m, computeWeaponRow, sourceMods, reviews);
  };
  test('active XML inventory and every authored profile have unique identity', () => {
    assert.equal(input.items.length, 343); assert.equal(input.inactiveItems.length, 0);
    assert.equal(profiles.filter(x => !x.nativeVariant).length, 380); assert.equal(profiles.length, 381);
    assert.equal(new Set(profiles.map(x => x.profile.name + '/' + x.profileKey)).size, profiles.length);
    assert.equal(input.mods.length, 110); assert.equal(input.subweapons.length, 21);
  });
  test('existing EquipmentIntervalCurveTest real-XML magnetic fixtures', () => {
    const fixtures = [['TTI 2011 Combat Master', 193], ['M1A1SMG', 78], ['M249', 160], ['PKM机枪', 150], ['XM214-CageFrame', 30], ['M134', 300]];
    for (const [name, expected] of fixtures) {
      const original = info(name).profile.data, changed = calc(name, ['磁稳贯穿弹']).data;
      assert.equal(changed.interval, expected, name);
      for (const field of ['power', 'capacity', 'split']) assert.equal(changed[field], original[field], name + '/' + field);
    }
    assert.equal(calc('M134', ['磁稳贯穿弹']).data.bullet, '纵向机枪联弹-次级穿刺子弹');
    assert.equal(calc('雷明登870', ['磁稳贯穿弹']).data.bullet, '横向联弹-次级穿刺子弹');
  });
  test('existing EquipmentIntervalCurveTest slug fixtures preserve integer rounding', () => {
    for (const [name, expected] of [['TTI Gen 12', 228], ['AA12', 252], ['AA12丧尸', 240], ['ZUX197', 520], ['双管白火铳', 677], ['雷明登870急速型', 677], ['雷明登870警用型', 1641]]) {
      const original = info(name).profile.data, changed = calc(name, ['独头弹']).data;
      assert.equal(changed.interval, expected, name);
      assert.equal(changed.power, Math.round(original.power * original.split / 4));
      assert.equal(changed.split, 1); assert.equal(changed.bullet, '自锻独头弹');
      assert.equal(changed.slugHitPowerRetention, 0.75); assert.equal(changed.capacity, original.capacity);
      assert.equal(calc(name).data.interval, original.interval, 'input not mutated');
    }
  });
  test('source TagManager rejects incompatible ammunition and full slots', () => {
    const i = info('TTI 2011 Combat Master'), empty = runtime.calc(i.profile, []);
    assert.equal(runtime.availability(i.raw, i.profile, [], '磁稳贯穿弹', empty), 1);
    const withAmmo = runtime.calc(i.profile, ['灰蛊裂隙弹']);
    assert.equal(runtime.availability(i.raw, i.profile, ['灰蛊裂隙弹'], '磁稳贯穿弹', withAmmo), -8);
    const pierce = info('M60E3');
    assert.equal(runtime.availability(pierce.raw, pierce.profile, [], '磁稳贯穿弹', runtime.calc(pierce.profile, [])), -128);
    const noSlots = JSON.parse(JSON.stringify(empty)); noSlots.data.modslot = 0;
    assert.ok(runtime.availability(i.raw, i.profile, [], '螺丝套件', noSlots) !== 1, 'slot provider cannot self-bootstrap from zero slots');
  });
  test('native slug profile and source-reviewed lifecycle exclusions', () => {
    assert.equal(profiles.filter(x => x.nativeVariant).length, 1);
    const native = profiles.find(x => x.nativeVariant);
    const converted = runtime.calc(native.profile, []);
    assert.equal(converted.data.split, 1); assert.equal(converted.data.bullet, '巴雷特子弹');
    assert.equal(converted.data.slugHitPowerRetention, undefined, 'native slug has no plugin retention override');
    assert.equal(audit.lifecycleStatus(info('M134').profile, reviews).status, 'standard_cadence_model');
    assert.equal(audit.lifecycleStatus(info('XM214-CageFrame').profile, reviews).status, 'runtime_override_order_unknown');
    for (const p of profiles.filter(x => x.profile.lifecycle)) assert.ok(reviews[p.profile.name], 'review exists: ' + p.profile.name);
  });
  test('75/80/100/150 ms cumulative fixed-domain sequences', () => {
    for (const [ms, expected] of [[75, [3,2,2,2,3,2,2,2]], [80, [3,2,3,2,2,3,2,3]], [100, [3,3,3,3,3,3,3,3]], [150, [5,4,5,4,5,4,5,4]]]) {
      assert.deepEqual(audit.cadence(ms, true).sequence.slice(0, 8), expected, String(ms));
    }
    assert.equal(audit.cadence(75, true, 60).newSpanFrames, 133);
    assert.equal(audit.cadence(75, true, 60).oldSpanFrames, 177);
  });
  test('minimum taps retain old binary64 division order at frame boundaries', () => {
    for (const ms of [33.333333333333336, 66.66666666666667, 100, 150, 300 * 0.95, 2850 * 1.5]) {
      const expected = Math.max(1, Math.ceil(ms / (1000 / 30))), plan = audit.cadence(ms, false, 10);
      assert.equal(plan.oldFrames, expected); assert.ok(plan.sequence.every(x => x === expected));
      assert.equal(plan.newRate, plan.oldRate); assert.equal(plan.newSpanFrames, plan.oldSpanFrames);
    }
    const boundary = audit.cadence(100 / 3, true);
    assert.equal(boundary.oldFrames, 1); assert.equal(boundary.units, 1000001);
    assert.equal(boundary.sequence[0], 2, 'fixed-point ceiling intentionally separate from old division');
  });
  test('fractional representation, invalid input, and submission cap stay explicit', () => {
    for (const invalid of [NaN, Infinity, -Infinity, 0, -1, 2000001]) assert.equal(audit.cadence(invalid, true), null);
    for (const ms of [0.001, 15, 25]) {
      const plan = audit.cadence(ms, true, 60); assert.equal(plan.newRate, 30);
      assert.ok(plan.sequence.every(x => x === 1)); assert.equal(plan.newSpanFrames, 59);
    }
    for (const ms of [70, 75.1, 150 * (1.5 - 0.25 / 9), 4275, 2000000]) {
      const plan = audit.cadence(ms, true); assert.equal(plan.units, Math.ceil(ms * 30000));
      assert.ok(plan.quantizationErrorMs >= 0 && plan.quantizationErrorMs < 1 / 30000);
    }
  });
  test('M134 inventory capacity is 60 commits; split is a HUD/projectile multiplier', () => {
    const value = row('M134');
    assert.equal(value.fullMagazineCommits, 60); assert.equal(value.inventoryAmmoUnitsPerCommit, 1);
    assert.equal(value.displayAmmoMultiplier, 5); assert.equal(value.projectileCountPerCommit, 5);
    assert.equal(value.oldFirstMagazineSpanFrames, 295); assert.equal(value.newFirstMagazineSpanFrames, 266);
    assert.equal(value.oldDerivedProjectileRate, 30); assert.ok(Math.abs(value.newDerivedProjectileRate - 100/3) < 1e-12);
  });
  test('XM214 and XL2 special budgets do not receive fictional exact runtime values', () => {
    for (const name of ['XM214-CageFrame', 'XL2 死亡激光枪']) {
      const value = row(name); assert.equal(value.newDerivedSubmissionRate, null); assert.equal(value.inventoryAmmoUnitsPerCommit, null);
      assert.equal(value.fullMagazineCommits, null); assert.equal(value.newDpsWithWorkbookReload, null);
      assert.ok(value.standardEnvelopeNewRate > 0);
    }
  });
  test('legal M24 ray + GS1 exceeds old 127-frame wheel domain', () => {
    const value = row('M24SWS', ['辉光射线弹'], 'gunslinger_hold', 1);
    assert.equal(value.theoreticalIntervalMs, 4275); assert.equal(value.oldScheduleFrames, 129);
    assert.equal(value.newScheduleSequence.split(',').slice(0, 4).join(','), '129,128,128,128');
    assert.equal(value.legacyDelayInRange, false); assert.equal(value.oldDerivedSubmissionRate, null);
    assert.equal(value.sustainedFireChangePct, null); assert.equal(value.oldDpsWithWorkbookReload, null);
  });
  test('official workbook formula imported unchanged; reload is an explicit modelling anchor', () => {
    const value = row('PKM机枪'), i = info('PKM机枪');
    const formal = computeWeaponRow(audit.formulaInput(i.profile, i.balance, i.profile.data.interval));
    assert.equal(value.workbookAverageDps, formal.averageDPS); assert.equal(value.workbookCycleDamage, formal.cycleDamage);
    assert.equal(value.workbookReloadMs, 900);
    assert.ok(value.finiteMagazineCadenceGainPct < value.sustainedFireChangePct);
    assert.match(value.reloadModel, /not measured/);
  });
  test('gunslinger multipliers equal actual ShootCore method bodies for every supported level', () => {
    const helper = require(path.join(repo, 'tools/cf6-soldier-assets/offline/as2-source.js'));
    const source = fs.readFileSync(path.join(repo, 'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/ShootCore.as'), 'utf8')
      .replace(/\b(?:public|private)\s+static\s+function\s+(\w+)\s*\(/g, (_, name) => '\n' + name + '=function(');
    const context = vm.createContext({ isNaN });
    for (const name of ['calcGunslingerTapMultiplier', 'calcGunslingerHoldMultiplier']) {
      vm.runInContext(name + '=' + helper.eraseTypes(helper.functionBody(source, name)), context);
    }
    for (const mode of audit.modes({ singleshoot: true }).filter(x => x.level)) {
      const expected = mode.continuous ? context.calcGunslingerHoldMultiplier(mode.level) : context.calcGunslingerTapMultiplier(mode.level);
      assert.equal(mode.multiplier, expected, mode.mode + '/' + mode.level);
    }
  });
  function withDescendantReviewRepo(run) {
    const proof = audit.verifyLifecycleReview(repo, input, registry);
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cfn-balance-review-'));
    const git = (args, extra = {}) => cp.execFileSync('git', args, { cwd: scratch, encoding: 'utf8', stdio: 'pipe', ...extra }).trim();
    try {
      git(['init', '--quiet', '--initial-branch=candidate']);
      const objectPath = cp.execFileSync('git', ['rev-parse', '--git-path', 'objects'], { cwd: repo, encoding: 'utf8' }).trim();
      fs.mkdirSync(path.join(scratch, '.git/objects/info'), { recursive: true });
      fs.writeFileSync(path.join(scratch, '.git/objects/info/alternates'), path.resolve(repo, objectPath).replaceAll('\\', '/') + '\n');
      const tree = git(['rev-parse', registry.reviewedBaseline + '^{tree}']);
      const head = git(['-c', 'user.name=CFN balance review test', '-c', 'user.email=cfn-balance-review-test@invalid',
        'commit-tree', tree, '-p', registry.reviewedBaseline], {
        input: 'Deterministic candidate descendant review fixture\n',
        env: { ...process.env, GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z' },
      });
      git(['update-ref', 'HEAD', head]);
      fs.copyFileSync(path.join(repo, '.gitattributes'), path.join(scratch, '.gitattributes'));
      for (const rel of Object.keys(proof.verifiedSourceSha256)) {
        const target = path.join(scratch, rel); fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(path.join(repo, rel), target);
      }
      run(scratch, { ...input, head }, proof, git);
    } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
  }
  test('production lifecycle binding accepts an actual candidate descendant commit with unchanged evidence', () => {
    withDescendantReviewRepo((candidate, candidateInput, original, git) => {
      assert.notEqual(candidateInput.head, registry.reviewedBaseline);
      assert.equal(git(['rev-parse', 'HEAD^']), registry.reviewedBaseline);
      const proof = audit.verifyLifecycleReview(candidate, candidateInput, registry);
      assert.equal(proof.currentHead, candidateInput.head);
      assert.equal(proof.reviewedBaseline, registry.reviewedBaseline);
      assert.deepEqual(proof.verifiedSourceSha256, original.verifiedSourceSha256);
      assert.ok(proof.registrations['M249初始化'].targetSource.endsWith('/M249BeltAnimation.as'));
      assert.equal(proof.registrations['打桩机M7初始化'].source, 'scripts/逻辑/装备函数/打桩机M7.as');
    });
  });
  test('production lifecycle binding verifies Git checkout EOL conversion without admitting changed bytes', () => {
    withDescendantReviewRepo((candidate, candidateInput, original, git) => {
      const rel = Object.keys(original.verifiedSourceSha256).find(p => p.endsWith('/Dual870Controller.as'));
      assert.ok(rel);
      git(['config', 'core.autocrlf', 'true']);
      const blob = registry.reviewedBaseline + ':' + rel;
      const checkoutBytes = cp.execFileSync('git', ['cat-file', '--filters', blob], { cwd: candidate });
      assert.ok(checkoutBytes.includes(Buffer.from('\r\n')));
      const source = path.join(candidate, rel);
      fs.writeFileSync(source, checkoutBytes);
      const verified = audit.verifyLifecycleReview(candidate, candidateInput, registry);
      assert.ok(verified.checkoutLineEndings[rel]);
      assert.equal(verified.verifiedSourceSha256[rel], verified.checkoutLineEndings[rel].checkoutSha256);
      fs.appendFileSync(source, '\r\n// different source\r\n');
      assert.throws(() => audit.verifyLifecycleReview(candidate, candidateInput, registry), /binding changed since frozen baseline/);
    });
  });
  test('production lifecycle binding rejects changed static alias source, XML callbacks and absent baseline', () => {
    withDescendantReviewRepo((candidate, candidateInput, proof) => {
      const alias = proof.registrations['M249初始化'].targetSource;
      const original = fs.readFileSync(path.join(candidate, alias));
      fs.appendFileSync(path.join(candidate, alias), '\n// changed review source\n');
      assert.throws(() => audit.verifyLifecycleReview(candidate, candidateInput, registry), /binding changed since frozen baseline/);
      fs.writeFileSync(path.join(candidate, alias), original);
      const xml = input.items.find(x => x.item.name === 'M134').source;
      const bytes = fs.readFileSync(path.join(candidate, xml));
      fs.writeFileSync(path.join(candidate, xml), bytes.toString('utf8').replaceAll('M134周期', 'M249周期'));
      const changedInput = { ...candidateInput, items: JSON.parse(JSON.stringify(candidateInput.items).replaceAll('"M134周期"', '"M249周期"')) };
      assert.throws(() => audit.verifyLifecycleReview(candidate, changedInput, registry), /binding changed since frozen baseline/);
      fs.writeFileSync(path.join(candidate, xml), bytes);
      assert.throws(() => audit.verifyLifecycleReview(candidate, candidateInput,
        { ...registry, reviewedBaseline: '0'.repeat(40) }), /frozen baseline object unavailable/);
    });
  });
  if (args.includes('--candidate-cli')) test('actual full scanner CLI runs from a candidate descendant checkout', () => {
    withDescendantReviewRepo((candidate, candidateInput) => {
      const closure = new Set([...Object.keys(input.sourceSha256),
        'tools/cf6-soldier-assets/offline/as2-source.js',
        ...['balance-scan.js', 'balance-extract.py', 'balance-test.js', 'inventory-lifecycle.py', 'inventory-lifecycle-review.json']
          .map(name => 'tools/fire-cadence/' + name)]);
      for (const rel of closure) {
        const target = path.join(candidate, rel); fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(path.join(repo, rel), target);
      }
      const output = path.join(candidate, 'tmp/actual-candidate-cli');
      const stdout = cp.execFileSync(process.execPath, [path.join(candidate, 'tools/fire-cadence/balance-scan.js'),
        '--repo', candidate, '--out', output], { cwd: os.tmpdir(), encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
      const receipt = JSON.parse(stdout), summary = JSON.parse(fs.readFileSync(path.join(output, 'summary.json')));
      assert.equal(receipt.head, candidateInput.head); assert.equal(receipt.rows, 171082);
      assert.equal(summary.lifecycleReviewBinding.reviewedBaseline, registry.reviewedBaseline);
      assert.equal(summary.lifecycleReviewBinding.currentHead, candidateInput.head);
      candidateCliReceipt = { head: receipt.head, reviewedBaseline: registry.reviewedBaseline,
        rows: receipt.rows, files: Object.keys(summary.outputSha256).length,
        outputSha256: summary.outputSha256, avm1Executed: false };
    });
  });
  const result = { head: input.head, evidence: 'SOURCE_BACKED_PLAIN_DATA_TESTS_ONLY', avm1Executed: false,
    passed: tests.filter(x => x.passed).length, failed: tests.filter(x => !x.passed).length, candidateCliReceipt, tests };
  if (out) { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n'); }
  console.log(JSON.stringify(result, null, 2));
  if (result.failed) process.exitCode = 1;
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
