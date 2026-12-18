'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const {fixture, config} = require('./source.cjs');

const EXPECTED_STRENGTH = 50;
const {actor} = fixture();

test('能量盾 10 级护盾强度为 50', () => {
  assert.equal(config.id, '57');
  assert.equal(config.Name, '能量盾');
  assert.equal(config.MaxLevel, '10');
  assert.equal(Number(config.MaxLevel), 10);
  for (const role of ['player', 'npc']) {
    const {unit, cast} = actor(role);
    assert.equal(cast(10), true, role + ' 10级释放失败');
    assert.equal(unit.shield.getStrength(), EXPECTED_STRENGTH, role + ' 10级护盾强度');
  }
});
