'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const {fixture, keys, buffId, config} = require('./source.cjs');
const {actor, context, allocation, table} = fixture();
const payment = ['能量电池', 1, 'skill_cost', 'energy_shield'];
const plain = value => JSON.parse(JSON.stringify(value));

test('外围配置变化待裁决，与 #481 强度及吸伤精算分别报告', () => {
  assert.deepEqual(config, {id: '57', Name: '能量盾', Type: '科技', UnlockLevel: '10',
    MaxLevel: '10', UnlockSP: '30', UpgradeSP: '20', CD: '60000', MP: '100'},
  'CONFIG_POLICY_REVIEW: data/skills/skills.xml 技能57的外围配置与既有巡检不同；'
    + '这不是 #481 强度/吸伤精算偏离的证据。配置范围待 #552 裁决，当前仍阻断。'
    + '复跑：node --test tools/energy-shield/behavior.test.cjs；精算：node tools/energy-shield/baseline.cjs');
});

test('人形怪预战配置，缺 MP 和已激活时不重复提名', () => {
  assert.deepEqual(plain(context.AIEnvironment.getPreBuffMarks().能量盾),
    {priority: 1, global: false, buffId: null});
  const skills = table.filter(s => s.技能名 === '能量盾');
  assert.deepEqual(plain(skills), [{技能名: '能量盾', 点数: 20, 冷却: 60, 消耗: 50,
    限制: 10, 距离min: 100, 距离max: 400, 类型: '增益', 功能: '防护'}]);
  const {unit, cast} = actor('npc');
  unit.已学技能表 = skills;
  function offers() {
    const out = [];
    // Fresh strategy each time to exclude its independent polling cooldown.
    const strategy = new context.PreBuffStrategy({evalDepth: 4, preBuffDistMult: 1.5});
    strategy.collect({self: unit, frame: 100, targetValid: true, nowMs: 80000,
      xDist: 300, xdistance: 100, zDist: 0}, {}, out, {});
    return out.map(row => [row.name, row.type]);
  }
  unit.mp = 49;
  assert.deepEqual(offers(), []);
  unit.mp = 50;
  assert.deepEqual(offers(), [['能量盾', 'preBuff']]);
  assert.equal(cast(10), true);
  assert.deepEqual(offers(), []);
  unit.buffManager.update(1170);
  unit.buffManager.update(1);
  assert.deepEqual(offers(), [['能量盾', 'preBuff']]);
});

test('倒地、缺电池、预检后扣费失败与无效宿主不产生效果或攻击', () => {
  for (const role of ['player', 'npc']) {
    const {unit, eligible, log} = actor(role);
    unit.倒地 = true;
    assert.equal(eligible(), false);
    assert.deepEqual([log.queries, log.payments], [[], []]);
  }
  for (const missing of ['battery', 'buffManager', '魔法抗性']) {
    const {unit, eligible, cast, log} = actor('player');
    assert.equal(eligible(), true);
    assert.equal(log.batteries, 1);
    if (missing === 'battery') {
      log.batteries = 0;
      assert.equal(eligible(), false);
      assert.equal(unit.__skillResourceAttempt.reason, 'item');
    } else delete unit[missing];
    assert.equal(cast(10), false);
    assert.deepEqual(log.payments, missing === 'battery' ? [payment] : []);
    assert.equal(unit.shield.getShieldCount(), 0);
    if (unit.buffManager) assert.equal(unit.buffManager.getActiveBuffCount(), 0);
    assert.equal(log.shots.length, 0);
  }
});

test('释放中再次扣费失败不刷新计时、不叠盾、不追加攻击', () => {
  const {unit, log, cast} = actor('player');
  assert.equal(cast(1), true);
  unit.buffManager.update(30);
  unit.shield.update(30);
  const capacity = unit.shield.getCapacity();
  assert.equal(cast(10), false);
  assert.deepEqual(log.payments, [payment, payment]);
  assert.equal(log.shots.length, 1);
  assert.equal(unit.shield.getShieldCount(), 1);
  assert.equal(unit.shield.getCapacity(), capacity);
  assert.equal(unit.buffManager.getBuffById(buffId).getPrimaryTimer().getRemaining(), 600);
  checkResists(unit, 67);
});

function checkResists(unit, value) {
  for (const key of keys) assert.equal(unit.魔法抗性[key], value, key);
  assert.equal(unit.魔法抗性.人类, 11);
  assert.equal(unit.魔法抗性.首领, undefined);
}

// Per fresh cast with eight existing attributes. Count source-class constructions,
// including the BuffManager copies of the eight PodBuffs, not Node wall time.
const limits = {PodBuff: 16, MetaBuff: 1, TimeLimitComponent: 1, Shield: 1};
for (const role of ['player', 'npc']) {
  for (let level = 1; level <= 10; level++) {
    test(role + ' L' + level + ' 扣费、攻击、八抗、逐帧衰减和对象分配', () => {
      const player = role === 'player';
      const hp = player ? 1000 : 3479;
      const {unit, log, eligible, cast} = actor(role, hp);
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
      const capacity = (hp + 1000) * (10 + level);
      const buff = buffManager.getBuffById(buffId);
      assert.equal(buffManager.getAllMetaBuffs().length, 1);
      assert.equal(buff.getChildBuffCount(), 8);
      assert.equal(buff.hudInfo.role, 'eres');
      assert.deepEqual(plain(buff.hudInfo.source), {kind: 'skill', key: '能量盾'});
      const timer = buff.getPrimaryTimer();
      assert.equal(timer.getTotal(), frames);
      assert.equal(timer.getRemaining(), frames);
      checkResists(unit, 35 + 30 + 2 * level);
      assert.equal(shield.getShieldCount(), 1);
      assert.equal(shield.getType(), 'decaying');
      assert.equal(shield.getCapacity(), capacity);
      assert.equal(shield.getRechargeRate(), -capacity / frames);
      for (let remaining = frames - 1; remaining >= 0; remaining--) {
        shield.update(1);
        buffManager.update(1);
        const error = Math.abs(shield.getCapacity() - capacity * remaining / frames);
        assert.ok(error < 1e-7, '剩余 ' + remaining + ' 帧容量偏差 ' + error);
        if (remaining === 1) {
          assert.equal(timer.getRemaining(), 1);
          checkResists(unit, 35 + 30 + 2 * level);
        }
      }
      checkResists(unit, 35);
      // Floating-point residue and expired MetaBuff cleanup may take one more tick.
      shield.update(1);
      buffManager.update(1);
      assert.equal(shield.getShieldCount(), 0);
      assert.equal(unit.魔法抗性.立场, undefined);
      assert.equal(buffManager.getAllMetaBuffs().length, 0);
      assert.equal(log.messages.filter(m => m === '能量盾效果结束').length, player ? 1 : 0);
      for (const [type, limit] of Object.entries(limits)) {
        const count = (allocation[type] || 0) - (before[type] || 0);
        assert.ok(count <= limit, type + ' 分配 ' + count + ' 次，上限 ' + limit);
      }
    });
  }
}

test('小额伤害全吸收，绕盾不扣容量，提前破盾不移除限时抗性', () => {
  const {unit, cast} = actor('player');
  assert.ok(cast(10));
  const {shield} = unit;
  assert.equal(shield.absorbDamage(100, true, 1), 100);
  assert.equal(shield.getCapacity(), 40000);
  assert.equal(shield.absorbDamage(10, false, 1), 0);
  assert.equal(shield.getCapacity(), 39990);
  shield.consumeCapacity(39987);
  assert.equal(shield.absorbDamage(10, false, 1), 7);
  assert.equal(shield.getShieldCount(), 0);
  assert.equal(unit.魔法抗性.立场, undefined);
  checkResists(unit, 85);
});
