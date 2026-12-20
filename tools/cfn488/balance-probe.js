'use strict';
// Frozen production XP/SP bodies run under a Node adapter. Policy B is an oracle,
// not an AVM1 or candidate-integration claim. No data/balance tables are changed.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const cp = require('child_process');
const crypto = require('crypto');
const assert = require('assert');
const repo = path.resolve(__dirname, '../..');
const baseline = '9ea2a04af6b508eedc337e793954f28b1d137cc8';
const sourcePath = 'scripts/引擎/引擎_lsy_等级与经验值.as';
const source = cp.execFileSync('git', ['show', baseline + ':' + sourcePath], {cwd:repo, encoding:'utf8'});
const executable = source.replace(/^\uFEFF/, '').replace(/:\s*(Number|String|Object|Boolean|Void|Array|MovieClip)\b/g, '');
const E = level => Math.floor(13 * level ** 4 + 500);

function environment(spec) {
  const counts = {recovery:0, effect:0, strongSave:0};
  const hero = {等级:spec.level, hp:31, mp:7, _x:0, _y:0};
  const root = {等级:spec.level, 经验值:spec.xp, 技能点数:0, 基础身价值:1000, 身价:spec.level * 1000,
    出战宠物id库:[], 难度等级:spec.difficulty || 1, isChallengeMode:() => spec.challenge === true,
    存档系统:{dirtyMark:false}, 玩家信息界面:{刷新经验值显示(){}, 刷新hp显示(){}, 刷新mp显示(){}, 主角经验值显示界面:{}}};
  const context = {_root:root, TargetCacheManager:{findHero:() => hero},
    EffectSystem:{Effect(){counts.effect++;}}, trace(){},
    org:{flashNight:{arki:{scene:{BookRunService:{playerLevelCapReached:() => spec.modeCap != null && root.等级 >= spec.modeCap}},
      item:{PlayerAssetTransaction:{requestStrongSave(){counts.strongSave++;}}},
      unit:{Action:{Regeneration:{LevelUpRecovery:{refresh(actor, level){
        counts.recovery++; actor.等级 = level; return {playEffect:true};
      }}}}}}}}};
  vm.runInNewContext(executable, context, {timeout:1000, filename:sourcePath});
  root.等级限制 = spec.cap || 100;
  return {root, counts, hero};
}

function reachable(root, spec) {
  let level = root.等级;
  const cap = Math.min(root.等级限制, spec.modeCap || Infinity);
  while (level < cap && root.经验值 >= root.根据等级得升级所需经验(level)) level++;
  return level;
}

function run(spec, policy) {
  const {root, counts, hero} = environment(spec);
  const initialXp = root.经验值;
  if (policy !== 'immediate') root.主角是否升级 = () => {};
  for (let i=0; i<spec.kills; i++) {
    const actual = root.等级;
    // B feeds an effective level only to the real XP formula/cap. The adapter
    // restores the committed level before any gameplay consumer can read it.
    if (policy === 'deferred_effective') root.等级 = reachable(root, spec);
    root.经验值计算(spec.enemyXp, spec.enemyXp, spec.enemyLevel, 60);
    if (policy !== 'immediate') root.等级 = actual;
  }
  const actualBefore = root.等级;
  const theoretical = reachable(root, spec);
  const spBefore = root.技能点数;
  let spBoundary = 0;
  for (let level=actualBefore+1; level<=theoretical; level++) spBoundary += root.根据等级计算获得技能点(level);
  return {policy, experience:root.经验值, gainedExperience:root.经验值-initialXp,
    actualLevelBeforeBoundary:actualBefore, reachableLevelBeforeBoundary:theoretical,
    skillPointsBeforeBoundary:spBefore, skillPointsAfterBoundary:spBefore+spBoundary,
    finalWorth:theoretical*1000, combatRecoveryCalls:counts.recovery, combatEffects:counts.effect,
    boundaryRecoveryCalls:0, strongSaveCalls:counts.strongSave, actorLevelBeforeBoundary:hero.等级};
}

const cases = [
  {id:'low_level_farming', level:1, xp:0, enemyLevel:1, enemyXp:2500, kills:1000},
  {id:'threshold_crossing', level:40, xp:E(40)-100, enemyLevel:39, enemyXp:10000, kills:100},
  {id:'high_difficulty_farming', level:40, xp:E(40)-100, enemyLevel:20, enemyXp:10000, kills:500, difficulty:2.5},
  {id:'multi_level_awards', level:1, xp:0, enemyLevel:50, enemyXp:50000000, kills:5},
  {id:'global_cap', level:99, xp:E(99)-100, enemyLevel:95, enemyXp:1000000, kills:100},
  {id:'recruit_cap_model', level:19, xp:E(19)-100, enemyLevel:15, enemyXp:1000000, kills:25, modeCap:20},
  {id:'legal_high_level_low_xp', level:35, xp:0, enemyLevel:35, enemyXp:1000, kills:50},
  {id:'already_pending_switch_counterexample', level:40, xp:40000000, enemyLevel:20, enemyXp:10000, kills:100, pendingStart:true}
];
const results = cases.map(spec => {
  const immediate = run(spec, 'immediate');
  const actual = run(spec, 'deferred_actual');
  const effective = run(spec, 'deferred_effective');
  if (!spec.pendingStart) {
    assert.strictEqual(effective.experience, immediate.experience, spec.id + ' XP parity');
    assert.strictEqual(effective.reachableLevelBeforeBoundary, immediate.actualLevelBeforeBoundary, spec.id + ' level parity');
    assert.strictEqual(effective.skillPointsAfterBoundary, immediate.skillPointsBeforeBoundary, spec.id + ' natural SP parity');
  }
  assert.strictEqual(effective.actualLevelBeforeBoundary, spec.level, spec.id + ' no premature level');
  assert.strictEqual(effective.combatRecoveryCalls, 0, spec.id + ' no deferred healing');
  return {input:spec, immediate, deferredActual:actual, deferredEffective:effective,
    actualXpGainDifference:actual.gainedExperience-immediate.gainedExperience,
    actualXpGainRatio:immediate.gainedExperience ? actual.gainedExperience/immediate.gainedExperience : null,
    effectiveXpDifference:effective.experience-immediate.experience};
});
assert(results.some(row => row.actualXpGainDifference > 0), 'negative control exposes actual-level farming incentive');
assert(results.find(row => row.input.pendingStart).effectiveXpDifference !== 0, 'pending initial state invalidates naive parity claim');
const report = {schema:'cfn488.balance-probe.v1', baseline,
  sourcePath, sourceSha256:crypto.createHash('sha256').update(source).digest('hex'),
  evidenceKind:'production-AS2-function-body-in-Node-with-policy-adapter',
  defaultFormulaChanged:false, results,
  conclusions:[
    'Effective-level B preserves XP, final level and natural SP for coherent starting states under identical kill sequences.',
    'B must start its threshold walk at the actual committed level, preserving high-level low-XP temporary actors.',
    'A retains lower-level XP rates and accrues XP beyond the point where immediate mode reaches its cap.',
    'A pre-existing pending-XP save is a counterexample to unconditional B-vs-immediate equality at policy switching.',
    'Default formula multiplies difficulty again in the player-overlevel branch. This probe preserves that behavior.',
    'The policy adapter does not test production scene wiring, actor lifetime, or actual recovery/effect implementation.'
  ]};
const outputIndex = process.argv.indexOf('--output');
if (outputIndex >= 0) fs.writeFileSync(process.argv[outputIndex+1], JSON.stringify(report, null, 2)+'\n');
console.log(JSON.stringify({pass:true, scenarios:results.length, baseline, results:results.map(r => ({
  id:r.input.id, immediateXp:r.immediate.experience, deferredActualXp:r.deferredActual.experience,
  deferredEffectiveXp:r.deferredEffective.experience, actualGainRatio:r.actualXpGainRatio,
  immediateLevel:r.immediate.actualLevelBeforeBoundary, deferredLevel:r.deferredEffective.actualLevelBeforeBoundary,
  reachableLevel:r.deferredEffective.reachableLevelBeforeBoundary,
  immediateRecovery:r.immediate.combatRecoveryCalls
}))}, null, 2));
