'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { randomUUID, createHash } = require('node:crypto');
const { scenario } = require('./scenario.cjs');

function fixture(d, variant, now, critical = false) {
  const kit = d.inventory.装备栏,
    pack = d.inventory.背包;
  assert(
    d[1][18] == null && !d[5].some((row) => row[0] === '战术目镜'),
    'need an empty third shortcut and no tactical scope'
  );
  const learn = (name, level, category) => {
    if (d[5].some((row) => row[0] === name)) return;
    const i = d[5].findIndex((row) => row[0] === '');
    assert(i >= 0, 'need empty skill cells');
    d[5][i] = [name, level, true, category, true];
  };
  learn('战术目镜', 10, '被动&主动');
  learn('多重打击', 1, '被动');
  if (critical && Array.isArray(d[0])) {
    d[0][3] = 1;
    d[0][4] = 0;
    d[0][8] = 1000;
  }
  d[1][18] = '战术目镜';
  let idx = 0;
  while (idx < 32 && pack[idx] != null) idx++;
  assert(idx < 32, 'need space for ammunition');
  pack[idx] = { name: '机枪通用弹药', value: 300, lastUpdate: now };
  for (const key of ['长枪', '手枪', '手枪2']) {
    const rifle = key === '长枪';
    kit[key] = {
      name: rifle ? 'M134' : 'Glock 18',
      lastUpdate: now,
      value: { level: 1, mods: rifle && variant === 'pierce'
        ? ['磁稳贯穿弹', ...(critical ? ['烈性火药', '小型液晶屏'] : [])]
        : [], shot: 0, reloadCount: 0 },
    };
    if (rifle) Object.assign(kit[key].value, { subweaponShot: 0, subweaponReloadCount: 0 });
  }
  return d;
}

async function run([project, seedSlot, variant, profile]) {
  assert(
    project &&
      seedSlot &&
      ['normal', 'pierce'].includes(variant) &&
      ['short', 'full', 'contact', 'crit'].includes(profile) &&
      (profile !== 'crit' || variant === 'pierce'),
    'node drive.cjs <game-root> <agent-seed> normal|pierce short|full|contact|crit'
  );
  const root = path.resolve(project),
    load = (mod) => require(path.join(root, 'tools', mod));
  const G = load('workbench-live-e2e/kshop/generic-opener'),
    C = load('workbench-live-e2e/lib/clone-save-guard');
  const R = load('workbench-live-e2e/lib/runtime-guard'),
    A = load('cf7-agent/harness-orchestrator');
  load('cf7-agent/player-save-guard').assertAgentSlot(seedSlot);
  const appData = path.resolve(process.env.APPDATA),
    ownedBaseRelative = 'tmp/workbench-live-e2e/cfn531';
  const id = randomUUID().replaceAll('-', '').slice(0, 14),
    slot = 'cf7_agent_531_' + id;
  const pointer = JSON.parse(fs.readFileSync(path.join(root, 'tmp/runtime-dev/active.v1.json'), 'utf8'));
  const candidateRoot = path.resolve(root, pointer.candidateRelativePath);
  assert.equal(path.dirname(candidateRoot), path.join(root, 'tmp/runtime-candidates/v2'));
  assert.equal(
    path.resolve(A.resolveRuntimeExecutable(root, 'isolated_candidate').deploymentRoot),
    candidateRoot
  );
  const runDir = path.join(root, ownedBaseRelative, 'session-' + id);
  const reportPath = path.join(runDir, 'summary.json');
  const runId = Date.now();
  const client = load('cf7-agent/harness-mcp').createMcpServer({ projectRoot: root });
  const inputs = () =>
    Object.fromEntries(
      [
        'scripts/asLoader.swf',
        'scripts/asLoaderLogic.swf',
        'scripts/asLoaderShared.swf',
        'scripts/asLoader.settings-compat.json',
        'flashswf/arts/new/瓦巴杰克.swf',
        'flashswf/arts/things0.swf',
      ].map((n) => [
        n,
        createHash('sha256')
          .update(fs.readFileSync(path.join(root, n)))
          .digest('hex'),
      ])
    );
  const report = {
    schema: 'cf7-gym-scope.v1',
    runId,
    variant,
    profile,
    events: [],
    candidate: path.basename(candidateRoot),
    inputs: inputs(),
    passed: false,
  };
  fs.mkdirSync(path.dirname(runDir), { recursive: true });
  fs.mkdirSync(runDir);
  const record = (...msg) => {
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
    console.log(...msg);
  };
  const call = async (method, args = {}) => {
    const res = await client.dispatchTool('cf7_' + method, args);
    if (!res || res.ok === false || res.success === false) throw Error(method + ' ' + (res?.error || 'failed'));
    return res;
  };
  let lock, collateralBefore;
  const { identity, preparation } = R.resolveCandidateIdentityBeforeMutation({
    root,
    candidateRoot,
    assertNoRuntime: G.assertNoLauncherBeforeMutation,
    prepareClone() {
      lock = C.acquireCloneLock({ root, slot, runDir, ownedBaseRelative });
      try {
        assert(!fs.readdirSync(path.join(root, 'saves')).some((n) => n.startsWith(slot)));
        collateralBefore = G.captureSaveUniverse(root, appData, slot);
        return C.prepareDedicatedClone({
          root,
          slot,
          appData,
          runDir,
          ownedBaseRelative,
          lock,
          seedSlot,
          targetSlot: slot,
          validateSeed: G.isValidSaveData,
          validateTarget: G.isValidSaveData,
          transformId: 'cfn531-' + variant + (profile === 'crit' ? '-crit' : ''),
          transformJson(d) {
            fixture(d, variant, Date.now(), profile === 'crit');
            d.lastSaved = G.formatLocalSaveTimestamp();
            return d;
          },
        });
      } catch (err) {
        C.releaseCloneLock(lock);
        throw err;
      }
    },
  });
  let entered = false,
    completed = false;
  try {
    record('gym-session', id);
    G.assertNoLauncherBeforeMutation();
    const start = await call('session_start', {
      slot,
      runtimeMode: 'isolated_candidate',
      allowHeadlessFallback: true,
      bootTimeoutMs: 65000,
      enterTimeoutMs: 85000,
    });
    entered = true;
    assert.equal(start.slot, slot);
    assert.equal(start.runtimeMode, 'isolated_candidate');
    assert.equal(
      path.resolve(start.runtimeIdentity.processPath).toLowerCase(),
      path.resolve(identity.processPath).toLowerCase()
    );
    for (const k of ['coreSha256', 'buildIdentity', 'payloadClosure']) {
      assert.equal(start.runtimeIdentity[k]?.toUpperCase(), identity[k].toUpperCase(), k);
      report[k] = identity[k];
    }
    report.pid = start.corePid;
    record('verified candidate', report.pid);
    const meter = path.join(__dirname, 'observe-cost.ps1');
    if (fs.existsSync(meter)) {
      const child = require('node:child_process').spawn(
        'powershell.exe',
        ['-NoProfile', '-File', meter, '-CorePid', String(report.pid), '-RunDir', runDir],
        { windowsHide: true, stdio: 'ignore' }
      );
      child.on('error', () => {
        report.meterUnavailable = true;
      });
      child.unref();
    }
    await scenario(call, slot, report, record, variant);
    assert.deepEqual(inputs(), report.inputs);
    completed = true;
  } catch (e) {
    report.failure = e.message.substring(0, 150);
    record('stopped', report.failure);
    throw e;
  } finally {
    try {
      if (entered) {
        try {
          await call('world_act', { act: 'release_all' });
        } catch (_) {
          report.releaseUnconfirmed = true;
        }
        const exit = await call('session_save_and_exit', { timeoutMs: 45000 });
        report.exitAudit = { exited: exit.exitedCleanly, shadow: exit.saveAndExitResult?.shadowConfirmed,
          protected: exit.playerSaveIntegrity?.ok, changes: exit.playerSaveIntegrity?.violations?.length };
        report.playerSaveIntegrity = exit.playerSaveIntegrity;
        assert(exit.exitedCleanly && exit.saveAndExitResult?.shadowConfirmed && exit.playerSaveIntegrity?.ok);
        report.protectedFiles = exit.playerSaveIntegrity.checkedFiles;
        report.exitedCleanly = true;
      } else if (client.orchestrator.activeSession) {
        await client.orchestrator.shutdownSession({ forceOnTimeout: false });
      }
      G.assertNoLauncherBeforeMutation();
      const end = G.releaseGenericClone({ preparation, collateralBefore, appData, lock });
      assert(end.release.backupsVerified && end.release.targetEnd.slot === slot);
      assert.equal(preparation.targetBefore.artifacts.length, 0);
      G.assertNoLauncherBeforeMutation();
      assert(load('cf7-agent/save-manager').deleteAgentSave({ projectRoot: root, slot }).ok);
      assert(!fs.existsSync(path.join(root, 'saves', slot + '.json')));
      report.cloneDisposed = true;
      report.passed = completed && report.exitedCleanly === true && !report.releaseUnconfirmed;
    } finally {
      record('complete', report.passed, 'clone disposed', report.cloneDisposed);
    }
  }
  assert(report.passed);
}
module.exports = { run, fixture };
if (require.main === module)
  run(process.argv.slice(2)).catch((err) => {
    console.error(err.stack);
    process.exitCode = 1;
  });
