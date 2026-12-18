'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {fixture} = require('./source.cjs');

// #481 freezes the parent of 405d3697. Never derive targets from today's skill,
// the tooltip, or the native fixture that was edited in the same commit.
const baseline = 'eeee735c30a9ee57f6ef27cf55460124c05661df';
const {actor} = fixture();
const rows = [];
for (let level = 1; level <= 10; level++) {
  const strength = 10 * level;
  const expected = {strength, single: strength, triple: strength * 3,
    spent: strength * 4, stanceBonus: 30 * strength / (100 + strength)};
  for (const role of ['player', 'npc']) {
    const {unit, cast} = actor(role);
    assert.equal(cast(level), true, role + ' L' + level + ' 释放失败');
    const shield = unit.shield;
    const capacity = shield.getCapacity();
    const actual = {
      strength: shield.getStrength(),
      stanceBonus: unit.魔法抗性.立场 - unit.魔法抗性.基础,
      single: 150 - shield.absorbDamage(150, false, 1),
      triple: 450 - shield.absorbDamage(450, false, 3),
      spent: capacity - shield.getCapacity(),
    };
    const failed = Object.keys(expected).filter(key => !Number.isFinite(actual[key]) ||
      Math.abs(expected[key] - actual[key]) > (key === 'stanceBonus' ? 1e-9 : 0));
    rows.push({role, level, expected, actual, delta: actual.strength - strength, failed});
  }
}

const failures = rows.filter(row => row.failed.length);
const report = {baseline, revision: process.env.GITHUB_SHA, allowedFailures: 0,
  failedCases: failures.length, rows};
if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + '\n');

const result = failures.length + '/' + rows.length + ' 组偏离，允许偏离 0 组';
const lines = [
  '## 能量盾强度与吸伤 · ' + result, '',
  '基准 `' + baseline.slice(0, 10) + '`。每级分别核对玩家与人形怪，不抵消加强与削弱。',
  '单段输入 150 点，三段合计输入 450 点。立场加成列保留两位小数。', '',
  '|单位|等级|基准强度|实测强度|差值|单段吸收|三段吸收|立场加成|偏离项|',
  '|---|---:|---:|---:|---:|---:|---:|---:|---|',
];
const labels = {strength: '强度', single: '单段', triple: '三段', spent: '容量扣除', stanceBonus: '立场'};
for (const {level, role, expected, actual, delta, failed} of rows) {
  lines.push('|' + [role === 'player' ? '玩家' : '人形怪', level, expected.strength, actual.strength,
    (delta > 0 ? '+' : '') + delta, actual.single, actual.triple, actual.stanceBonus.toFixed(2),
    failed.map(k => labels[k]).join('、') || '通过'].join('|') + '|');
}
const summary = lines.join('\n') + '\n';
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
if (failures.length) {
  if (process.env.GITHUB_ACTIONS) console.error('::error title=能量盾偏离 #481 精算基准::' + result);
  process.exitCode = 1;
}
