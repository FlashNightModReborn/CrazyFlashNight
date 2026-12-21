#!/usr/bin/env node
'use strict';
// CFN-532 isolated research. Execute frozen AS2 method bodies with explicit
// display/emitter ports. This is NOT Flash, collision settlement, or AVM1 timing.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const PREFIX = 'scripts/类定义/org/flashNight/';
const SHOOT = PREFIX + 'arki/unit/Action/Shoot/';
const SKILL = 'scripts/逻辑/单位函数/单位函数_雾人_手枪搓招指令.as';
const SEED = 0x53205320;
const SOURCES = [
  SHOOT + 'ShootCore.as', SHOOT + 'WeaponFireCore.as', SHOOT + 'WeaponAmmoRuntime.as',
  SHOOT + 'FireCadenceState.as', SHOOT + 'TacticalAimController.as',
  PREFIX + 'arki/unit/UnitComponent/Initializer/EventComponent/FireEventComponent.as', SKILL
];

function run({gameRoot, seed = SEED, caseFilter = null}) {
  if (!gameRoot || !path.isAbsolute(gameRoot)) throw new Error('--game-root must be an absolute path');
  const {setup} = require(path.join(gameRoot, 'tools/cfn-107/test-tactical-fire.js'));
  const {loadClass} = require(path.join(gameRoot, 'tools/fire-cadence/timer-source.js'));
  const {functionBody, eraseTypes} = require(path.join(gameRoot, 'tools/cf6-soldier-assets/offline/as2-source.js'));
  const cases = [];
  let state = seed >>> 0;
  function random() { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state; }
  function fixture(interval = 150) {
    const e = setup({interval});
    const {c, r, u, m} = e;
    loadClass(c, path.join(gameRoot, SHOOT, 'WeaponAmmoRuntime.as'), 'WeaponAmmoRuntime', ['ItemUtil']);
    for (const slot of ['长枪', '手枪', '手枪2']) {
      u[slot + '属性'].overload = {};
      u[slot + '属性'].clipname = 'transaction-probe';
      u[slot + '属性'].bullet = '普通子弹';
      u[slot + '属性'].split = 1;
      u[slot].value.ammoState = {v:1, capacity:u[slot + '弹匣容量'], chamber:0,
        ghost:0, reward:0, paidNormal:u[slot + '弹匣容量'], paidChamber:0,
        reserve:0, reserveName:'transaction-probe'};
    }
    e.events = [];
    e.counts = {debits:0, emitCalls:0, spreadPort:0, solveCalls:0};
    const consume = c.WeaponAmmoRuntime.consume;
    c.WeaponAmmoRuntime.consume = function(...args) {
      e.events.push('debit'); e.counts.debits++; return consume(...args);
    };
    const position = c.WeaponFireCore.updateMuzzlePosition;
    c.WeaponFireCore.updateMuzzlePosition = function(...args) {
      e.events.push('muzzle'); return position(...args);
    };
    const aim = c.WeaponFireCore.applyAimingLogic;
    c.WeaponFireCore.applyAimingLogic = function(...args) {
      e.events.push('aim'); return aim(...args);
    };
    c.WeaponSpreadRuntime.applyShot = () => {e.counts.spreadPort++; e.events.push('spread-port');};
    const emit = r.子弹区域shoot传递;
    r.子弹区域shoot传递 = function(...args) {
      e.counts.emitCalls++; e.events.push('emit-port'); return emit(...args);
    };
    m.子弹属性.子弹种类 = '普通子弹';
    m.子弹属性.子弹威力 = 100;
    e.begin();
    e.tip = m.枪.枪.装扮.枪口位置;
    e.lane = () => c.ShootCore.getCadence(u, c.ShootCore.primaryParams);
    e.fire = guard => c.WeaponFireCore.executeShot(u, '长枪', e.tip, m.子弹属性, guard);
    e.snapshot = () => ({shot:u.长枪.value.shot,
      paidNormal:u.长枪.value.ammoState.paidNormal, emissions:e.emissions.length,
      recoil:e.feedback.length, debits:e.counts.debits, spreadPort:e.counts.spreadPort,
      lastFrame:e.lane().lastFrame, due:e.lane().due, busy:e.lane().busy,
      intentA:u.动作A, attackTarget:u.攻击目标});
    return e;
  }
  function test(id, fn) {
    if (caseFilter && id !== caseFilter) return;
    try { cases.push({id, status:'PASS', evidence:fn()}); }
    catch (error) { cases.push({id, status:'FAIL', error:error.stack}); }
  }
  function installSkill(e) {
    const source = fs.readFileSync(path.join(gameRoot, SKILL), 'utf8')
      .replace(/_root\.技能函数\.([\w\u0080-\uffff]+)\s*=\s*function\s*\(/g,
        (_, name) => '\n' + name + '=function(');
    e.r.技能函数 = {};
    for (const name of ['预备技能枪槽', '技能枪槽余弹', '技能枪槽弹药足够',
      '发射技能枪弹', '手枪搓招单持允许']) {
      e.r.技能函数[name] = vm.runInContext('(' + eraseTypes(functionBody(source, name)) + ')', e.c,
        {filename:SKILL + ':' + name});
    }
    return e.r.技能函数;
  }

  test('T01-ordinary-actual-transaction-order', () => {
    const e = fixture(); e.u.动作A = true;
    assert.equal(e.fire(), true);
    assert.deepEqual(e.events, ['debit', 'muzzle', 'aim', 'spread-port', 'emit-port']);
    assert.equal(e.snapshot().shot, 1); assert.equal(e.counts.debits, 1);
    assert.equal(e.emissions.length, 1); assert.equal(e.feedback.length, 1);
    assert.equal(e.u.长枪.value.ammoState.paidNormal, 999999);
    return {events:e.events, after:e.snapshot(), emitter:'fixture port: one observed round'};
  });
  test('T02-predebit-guard-refusal', () => {
    const e = fixture(); e.u.动作A = true;
    const before = e.snapshot(); let calls = 0;
    assert.equal(e.fire(() => {calls++; return false;}), false);
    assert.deepEqual(e.snapshot(), before); assert.deepEqual(e.events, []);
    return {guardCalls:calls, before, after:e.snapshot(), preservedIntent:true};
  });
  test('T03-negative-control-postdebit-drop', () => {
    const e = fixture(); e.u.动作A = true;
    // Deliberately bad candidate: a late aim decision suppresses only emission.
    // Production executeShot/processShot/consume/finishCadence are unmodified.
    const sourceAim = e.c.WeaponFireCore.applyAimingLogic;
    e.c.WeaponFireCore.applyAimingLogic = (...args) => {
      sourceAim(...args); args[2].__researchDenied = true;
    };
    const emit = e.r.子弹区域shoot传递;
    e.r.子弹区域shoot传递 = (props, receipt) => {
      if (props.__researchDenied) { e.events.push('dropped-after-debit'); return undefined; }
      return emit(props, receipt);
    };
    const returned = e.fire();
    const debitEmissionMismatch = e.counts.debits !== e.emissions.length;
    assert.equal(returned, true); assert.equal(e.counts.debits, 1);
    assert.equal(e.emissions.length, 0); assert.equal(e.feedback.length, 0);
    assert.equal(e.lane().lastFrame, 0); assert.equal(debitEmissionMismatch, true);
    return {negativeControl:'KILLED', detector:'debits != observed emitted transactions',
      returned, events:e.events, after:e.snapshot(), debitEmissionMismatch};
  });
  test('T04-unguarded-same-frame-retry-exposure', () => {
    const e = fixture(); let calls = 0;
    for (let i = 0; i < 100; i++) assert.equal(e.fire(() => {calls++; return false;}), false);
    assert.equal(calls, 100); assert.equal(e.counts.debits, 0); assert.equal(e.lane().lastFrame, -1);
    return {requests:100, gameFrames:1, expensiveGuardCalls:calls,
      after:e.snapshot(), finding:'finishCadence(false) discards phase; it does not throttle retries'};
  });
  test('T05-research-bounded-retry', () => {
    const e = fixture();
    // Research-only per-actor cap. No result reuse across frames or identities.
    // It may decline a newly feasible later request in this same frame.
    const stamps = new WeakMap();
    function boundedGuard() {
      const frame = e.r.server.gameFrame;
      if (!Number.isSafeInteger(frame) || frame < 0 || stamps.get(e.u) === frame) return false;
      stamps.set(e.u, frame); e.counts.solveCalls++; return false;
    }
    let requests = 0;
    for (let frame = 0; frame < 600; frame++) {
      e.r.server.gameFrame = frame;
      const count = 1 + random() % 32;
      for (let i = 0; i < count; i++) { requests++; assert.equal(e.fire(boundedGuard), false); }
    }
    assert.equal(e.counts.solveCalls, 600); assert.equal(e.counts.debits, 0);
    assert.equal(e.emissions.length, 0);
    return {requests, gameFrames:600, solveCalls:e.counts.solveCalls,
      maximumSolvesPerActorFrame:1, after:e.snapshot(), productionIntegration:'NOT_RUN',
      boundedApproximationLoss:'a later feasible same-frame request is deferred'};
  });
  for (const interval of [150, 300]) test('T06-cadence-pair-' + interval + 'ms', () => {
    function simulate(addGuard) {
      const e = fixture(interval);
      if (addGuard) e.u.长枪射击 = (tip, props) => e.c.WeaponFireCore.executeShot(
        e.u, '长枪', tip, props, () => true);
      e.f.start(); e.tick(90); e.f.release();
      return {shots:e.u.shots, after:e.snapshot(), recoil:e.feedback.length};
    }
    const baseline = simulate(false), guard = simulate(true);
    assert.deepEqual(guard, baseline);
    const plans = [...new Set(baseline.shots.map(s => s.planned))].sort((a,b) => a-b);
    assert.deepEqual(plans, interval === 150 ? [4, 5] : [9]);
    assert.equal(baseline.after.shot, baseline.shots.length);
    return {intervalMs:interval, plannedFrames:plans, baseline, candidate:guard,
      addedTransactions:[], lostTransactions:[],
      scope:'source cadence and ordinary debit only; not M134 chain assembly or settlement'};
  });
  test('T07-prepared-pose-retired', () => {
    const e = fixture();
    e.m.prepareStandardShotPose = () => {e.m.__gunPoseToken.retired = true;};
    e.f.start();
    assert.equal(e.counts.debits, 0); assert.equal(e.emissions.length, 0);
    return {after:e.snapshot(), sourceGuard:'ShootCore preparedPoseToken retirement'};
  });
  test('T08-pause-reload-death-blocks', () => {
    const rows = [];
    for (const reason of ['pause', 'reload', 'death']) {
      const e = fixture();
      if (reason === 'pause') e.r.暂停 = true;
      if (reason === 'reload') e.m.换弹标签 = true;
      if (reason === 'death') e.u.hp = 0;
      e.f.start();
      assert.equal(e.counts.debits, 0, reason); assert.equal(e.emissions.length, 0, reason);
      rows.push({reason, after:e.snapshot()});
    }
    return rows;
  });
  test('T09-reload-keeps-positive-cooldown', () => {
    const e = fixture(); e.f.start(); assert.equal(e.emissions.length, 1);
    const due = e.lane().due;
    e.c.ShootCore.stopForReload(e.u); e.m.换弹标签 = true; e.tick();
    e.m.换弹标签 = false; e.f.start();
    assert.equal(e.emissions.length, 1); assert.equal(e.lane().due, due);
    return {firstShotFrame:0, attemptedRestartFrame:e.r.server.gameFrame, due,
      emissions:e.emissions.length, after:e.snapshot()};
  });
  test('T10-dead-lock-target-does-not-cancel-fire-intent', () => {
    const e = fixture(); e.u.动作A = true; e.target.hp = 0;
    assert.equal(e.fire(), true); assert.equal(e.counts.debits, 1);
    assert.equal(e.emissions.length, 1); assert.equal(e.u.攻击目标, 'target');
    return {after:e.snapshot(), targetHP:0,
      finding:'automatic aiming resets/falls back; an existing keyboard shot is not target-authorized'};
  });
  test('T11-multistrike-actual-single-mode-gate', () => {
    const e = fixture(), fn = installSkill(e), rows = [];
    for (const mode of ['手枪', '手枪2', '双枪', '长枪', '空手']) {
      const allowed = fn.手枪搓招单持允许(mode);
      assert.equal(allowed, mode === '手枪' || mode === '手枪2'); rows.push({mode, allowed});
    }
    return {actualSourceGate:rows, entireSkillAvailability:'other equipment/learning/ownership gates are not bypassed'};
  });
  test('T12-skill-emitter-before-debit', () => {
    const rows = [];
    for (const accepted of [false, true]) {
      const e = fixture(), fn = installSkill(e);
      const slot = fn.预备技能枪槽(e.u, '手枪'); let emitCalls = 0;
      e.r.子弹区域shoot传递 = () => {emitCalls++; e.events.push('skill-emit-port'); return accepted ? {} : undefined;};
      const result = fn.发射技能枪弹({子弹威力:100, shootX:0, shootY:0, shootZ:0}, e.u, '手枪', slot, 3);
      assert.equal(result, accepted); assert.equal(emitCalls, 1);
      assert.equal(e.u.手枪.value.shot, accepted ? 3 : 0);
      assert.deepEqual(e.events, accepted ? ['skill-emit-port','debit','debit','debit'] : ['skill-emit-port']);
      rows.push({accepted, result, emitCalls, debits:e.counts.debits, events:e.events,
        pistolShot:e.u.手枪.value.shot});
    }
    return {rows, ordinarySkillTransactionEquivalent:false};
  });
  test('T13-skill-invalid-slot-and-coordinate-guard', () => {
    const rows = [];
    for (const reason of ['replaced-weapon', 'changed-bullet', 'nonfinite-coordinate', 'fractional-cost']) {
      const e = fixture(), fn = installSkill(e), slot = fn.预备技能枪槽(e.u, '手枪');
      const props = {子弹威力:100, shootX:0, shootY:0, shootZ:0}; let cost = 1, emits = 0;
      if (reason === 'replaced-weapon') e.u.手枪 = {value:{shot:0}};
      if (reason === 'changed-bullet') e.u.手枪属性.bullet = 'other';
      if (reason === 'nonfinite-coordinate') props.shootX = NaN;
      if (reason === 'fractional-cost') cost = 1.5;
      e.r.子弹区域shoot传递 = () => {emits++; return {};};
      assert.equal(fn.发射技能枪弹(props, e.u, '手枪', slot, cost), false);
      assert.equal(emits, 0); assert.equal(e.counts.debits, 0);
      rows.push({reason, emits, debits:e.counts.debits});
    }
    return rows;
  });
  test('T14-already-facing-source-auto-reverse', () => {
    const e = fixture();
    e.u._x=0; e.u.方向='右'; e.u.动作A=true;
    e.target._x=30; e.target._y=0; e.tip._x=100; e.tip._y=0;
    // The fixture's display transforms are identity: the physical bore points +X.
    // The selected target is in front of the actor but behind this actual tip.
    assert.equal(e.fire(), true);
    const bullet=e.emissions[0];
    const forwardDot=bullet.速度X;
    assert.equal(bullet.shootX,100); assert.ok(forwardDot<0);
    assert.equal(e.u.方向,'右'); assert.equal(e.u.攻击目标,'target');
    return {actorX:0, facing:'右', boreAxis:[1,0], muzzle:[100,0], targetX:30,
      velocity:[bullet.速度X,bullet.速度Y], forwardDot, after:e.snapshot(),
      scope:'real aiming source with identity display ports; native pose and collision NOT_RUN'};
  });
  if (caseFilter && !cases.length) throw new Error('Unknown --case ' + caseFilter);
  return {schema:'CFN-532-transactions-v1', frozenCommit:'7dec25f1acabc77ae7a2dad04075d83f9700a5bf',
    evidenceLevel:'AS2_SOURCE_METHODS_EXECUTED_IN_NODE_WITH_EXPLICIT_PORTS', seed:seed >>> 0,
    replay:'node docs/reports/CFN-532/research/transactions.cjs --game-root <absolute-source-root> --out <absolute-result.json> --seed ' + (seed >>> 0),
    executed:['ShootCore preparation and cadence', 'WeaponFireCore.executeShot/updateMuzzlePosition/applyAimingLogic',
      'FireEventComponent.processShot', 'WeaponAmmoRuntime.ensure/consume', 'actual skill gate and skill emitter transaction'],
    fixturePorts:['display hierarchy and coordinate transforms', 'event dispatch transport', 'bullet emitter/round receipt',
      'spread runtime instrumentation (no source RNG)', 'inventory and reload collaborators'],
    notRun:['BulletFactory chain assembly', 'BulletQueueProcessor settlement', 'map.hitTest native shapes',
      'real MovieClip display/pose', 'Flash player', 'AVM1 frame time', 'native RNG sequence'],
    sources:SOURCES.map(relative => {const bytes=fs.readFileSync(path.join(gameRoot, relative));
      return {path:relative, bytes:bytes.length, sha256:crypto.createHash('sha256').update(bytes).digest('hex')};}),
    cases, summary:{cases:cases.length, passed:cases.filter(c=>c.status==='PASS').length,
      failed:cases.filter(c=>c.status==='FAIL').length,
      negativeControlsKilled:cases.filter(c=>c.status==='PASS' && c.evidence.negativeControl==='KILLED').length}};
}

function main() {
  const args = process.argv.slice(2), options = {};
  for (let i=0;i<args.length;i+=2) {
    const key=args[i], value=args[i+1];
    if (!['--game-root','--out','--seed','--case'].includes(key) || value == null) throw new Error('Invalid arguments');
    options[key]=value;
  }
  if (!options['--game-root'] || !options['--out']) throw new Error('Required: --game-root <absolute path> --out <absolute json>');
  if (!path.isAbsolute(options['--out'])) throw new Error('--out must be absolute');
  const seed = options['--seed'] == null ? SEED : Number(options['--seed']);
  if (!Number.isSafeInteger(seed) || seed<0 || seed>0xffffffff) throw new Error('--seed must be an unsigned 32-bit integer');
  const report = run({gameRoot:options['--game-root'], seed, caseFilter:options['--case']});
  fs.mkdirSync(path.dirname(options['--out']), {recursive:true});
  fs.writeFileSync(options['--out'], JSON.stringify(report, null, 2) + '\n');
  process.stdout.write(JSON.stringify(report.summary) + '\n');
  if (report.summary.failed) process.exitCode = 1;
}
if (require.main === module) {
  try { main(); } catch (error) { console.error(error.stack); process.exitCode=1; }
}
module.exports = {run};
