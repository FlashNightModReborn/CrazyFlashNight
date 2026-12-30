'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const {fixture, keys, newBuffId, newConfig} = require('./source.cjs');
const {actor, context, allocation, table} = fixture();
const payment = ['能量电池', 1, 'skill_cost', 'energy_shield'];
const plain = value => JSON.parse(JSON.stringify(value));

test('新能量盾技能配置', () => {
  assert.deepEqual(newConfig, {id: '100', Name: '新能量盾', Type: '科技', UnlockLevel: '10',
    MaxLevel: '10', UnlockSP: '35', UpgradeSP: '25', CD: '60000', MP: '100'});
});

test('新能量盾预战配置，缺 MP 和已激活时不重复提名', () => {
  assert.deepEqual(plain(context.AIEnvironment.getPreBuffMarks().新能量盾),
    {priority: 1, global: false, buffId: null});
  assert.deepEqual(plain(table.filter(s => s.技能名 === '新能量盾')),
    [{技能名: '新能量盾', 点数: 20, 冷却: 60, 消耗: 50, 限制: 10,
      距离min: 100, 距离max: 400, 类型: '增益', 功能: '防护'}]);
  assert.equal(table.some(s => s.技能名 === '能量盾'), false);
  const newSkill = table.find(s => s.技能名 === '新能量盾');
  const {unit, cast} = actor('npc', 1000, '新能量盾');
  unit.mp = 49;
  assert.equal(context.AIEnvironment.canOfferSkill(unit, newSkill), false);
  unit.mp = 50;
  assert.equal(context.AIEnvironment.canOfferSkill(unit, newSkill), true);
  assert.equal(cast(10), true);
  assert.equal(context.AIEnvironment.canOfferSkill(unit, newSkill), false);
  // 抗性计时与限时盾同帧结束，清理完成后可再次提名。
  const frames = (19 + 10 * 2) * 30;
  for (let i = 0; i < frames; i++) {
    unit.shield.update(1);
    unit.buffManager.update(1);
  }
  assert.equal(unit.shield.getShieldCount(), 0);
  assert.equal(unit.魔法抗性.基础, 35);
  unit.buffManager.update(1);
  assert.equal(unit.buffManager.getAllMetaBuffs().length, 0);
  assert.equal(context.AIEnvironment.canOfferSkill(unit, newSkill), true);
});

test('倒地、缺电池、缺宿主要求与无效宿主不产生效果或攻击', () => {
  for (const role of ['player', 'npc']) {
    const {unit, eligible, log} = actor(role, 1000, '新能量盾');
    unit.倒地 = true;
    assert.equal(eligible(), false);
    assert.deepEqual([log.queries, log.payments], [[], []]);
  }
  for (const missing of ['battery', 'buffManager', '魔法抗性', 'shield']) {
    const {unit, eligible, cast, log} = actor('player', 1000, '新能量盾');
    assert.equal(eligible(), true);
    if (missing === 'battery') {
      log.batteries = 0;
      assert.equal(eligible(), false);
      assert.equal(unit.__skillResourceAttempt.reason, 'item');
    } else delete unit[missing];
    assert.equal(cast(10), false);
    assert.deepEqual(log.payments, missing === 'battery' ? [payment] : []);
    if (unit.shield) assert.equal(unit.shield.getShieldCount(), 0);
    if (unit.buffManager) assert.equal(unit.buffManager.getActiveBuffCount(), 0);
    assert.equal(log.shots.length, 0);
  }
});

test('释放中再次扣费失败不刷新计时、不叠盾、不追加攻击', () => {
  const {unit, log, cast} = actor('player', 1000, '新能量盾');
  assert.equal(cast(10), true);
  assert.equal(cast(10), false);
  assert.deepEqual(log.payments, [payment, payment]);
  assert.equal(log.shots.length, 1);
  assert.equal(unit.shield.getShieldCount(), 1);
  assert.equal(unit.shield.getCapacity(), 8000);
  assert.equal(unit.shield.getStrength(), 50);
  assert.equal(unit.buffManager.getBuffById(newBuffId).getPrimaryTimer().getRemaining(), 1170);
});

function checkResists(unit, value) {
  for (const key of keys) assert.equal(unit.魔法抗性[key], value, key);
  assert.equal(unit.魔法抗性.人类, 11);
  assert.equal(unit.魔法抗性.首领, undefined);
}

const limits = {PodBuff: 16, MetaBuff: 1, TimeLimitComponent: 1, Shield: 1};
for (const role of ['player', 'npc']) {
  for (let level = 1; level <= 10; level++) {
    test(role + ' L' + level + ' 新能量盾：扣费、八抗、8000不衰减限时盾与强度', () => {
      const player = role === 'player';
      const {unit, log, eligible, cast} = actor(role, 1000, '新能量盾');
      const {shield, buffManager} = unit;
      const before = {...allocation};
      assert.equal(eligible(), true);
      assert.deepEqual(log.queries, player ? [['能量电池', 1]] : []);
      assert.deepEqual(log.payments, []);
      assert.equal(cast(level), true);
      assert.deepEqual(log.payments, player ? [payment] : []);
      assert.equal(log.batteries, 0);
      assert.deepEqual(log.shots.map(shot => shot.子弹种类), ['能量盾']);
      const frames = (19 + 2 * level) * 30;
      const strength = 30 + 2 * level;
      const buff = buffManager.getBuffById(newBuffId);
      assert.equal(buffManager.getAllMetaBuffs().length, 1);
      assert.equal(buff.getChildBuffCount(), 8);
      assert.equal(buff.hudInfo.role, 'eres');
      assert.deepEqual(plain(buff.hudInfo.source), {kind: 'skill', key: '新能量盾'});
      const timer = buff.getPrimaryTimer();
      assert.equal(timer.getTotal(), frames);
      assert.equal(timer.getRemaining(), frames);
      checkResists(unit, 35 + 30 + 2 * level);
      assert.equal(shield.getShieldCount(), 1);
      assert.equal(shield.getType(), 'temporary');
      assert.equal(shield.getDuration(), frames);
      assert.equal(shield.getCapacity(), 8000);
      assert.equal(shield.getStrength(), strength);
      assert.equal(shield.getRechargeRate(), 0);
      for (let remaining = frames - 1; remaining >= 1; remaining--) {
        shield.update(1);
        buffManager.update(1);
        assert.equal(shield.getShieldCount(), 1);
        assert.equal(shield.getCapacity(), 8000);
        assert.equal(shield.getDuration(), remaining);
        assert.equal(timer.getRemaining(), remaining);
        checkResists(unit, 35 + 30 + 2 * level);
      }
      // 第 frames 帧：限时盾与抗性同时到期。
      shield.update(1);
      buffManager.update(1);
      assert.equal(shield.getShieldCount(), 0);
      assert.equal(shield.getCapacity(), 0);
      assert.equal(unit.魔法抗性.立场, undefined);
      checkResists(unit, 35);
      assert.equal(log.messages.filter(m => m === '新能量盾效果结束').length, player ? 1 : 0);
      // 到期 MetaBuff 随后清理。
      buffManager.update(1);
      assert.equal(buffManager.getAllMetaBuffs().length, 0);
      for (const [type, limit] of Object.entries(limits)) {
        const count = (allocation[type] || 0) - (before[type] || 0);
        assert.ok(count <= limit, type + ' 分配 ' + count + ' 次，上限 ' + limit);
      }
    });
  }
}

test('新能量盾 L10 固定容量 8000、强度 50 与限时 1170 帧', () => {
  const {unit, cast} = actor('player', 1000, '新能量盾');
  assert.ok(cast(10));
  assert.equal(unit.shield.getType(), 'temporary');
  assert.equal(unit.shield.getDuration(), 1170);
  assert.equal(unit.shield.getCapacity(), 8000);
  assert.equal(unit.shield.getStrength(), 50);
  // 单次吸伤仍受护盾强度节流。
  assert.equal(unit.shield.absorbDamage(7999, false, 1), 7949);
  assert.equal(unit.shield.getCapacity(), 7950);
});

test('小额伤害全吸收，绕盾不扣容量，提前破盾移除护盾并提示但保留限时抗性', () => {
  const {unit, log, cast} = actor('player', 1000, '新能量盾');
  assert.ok(cast(10));
  const {shield} = unit;
  assert.equal(shield.absorbDamage(100, true, 1), 100);
  assert.equal(shield.getCapacity(), 8000);
  assert.equal(shield.absorbDamage(10, false, 1), 0);
  assert.equal(shield.getCapacity(), 7990);
  shield.consumeCapacity(7990 - 3);
  assert.equal(shield.absorbDamage(10, false, 1), 7);
  assert.equal(shield.getShieldCount(), 0);
  assert.equal(log.messages.filter(m => m === '新能量盾效果结束').length, 1);
  checkResists(unit, 85);
});
