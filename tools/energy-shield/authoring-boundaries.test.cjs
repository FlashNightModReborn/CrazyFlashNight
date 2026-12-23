'use strict';
// Faults stay in child-process memory. Never edit the skill, XML or shared runner.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const test = require('node:test');
const root = path.resolve(__dirname, '../..');

function run(source) {
  const env = {...process.env, GITHUB_ACTIONS: '', GITHUB_STEP_SUMMARY: ''};
  // Nested node:test must emit its own TAP, not the parent runner's IPC stream.
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, ['--test-reporter=tap', '-e', source], {
    cwd: root, encoding: 'utf8', timeout: 60000,
    env,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null, 'counterexample must finish, not time out');
  return {...result, text: result.stdout + result.stderr};
}

test('外围 UnlockSP 变化不误归因于 #481 精算，但待决配置仍阻断', () => {
  const change = "require('./tools/energy-shield/source.cjs').config.UnlockSP = '31';";
  const precision = run(change + "require('./tools/energy-shield/baseline.cjs');");
  assert.equal(precision.status, 0, precision.text);
  assert.match(precision.text, /0\/20 组偏离，允许偏离 0 组/);
  const behavior = run(change + "require('./tools/energy-shield/behavior.test.cjs');");
  assert.equal(behavior.status, 1, behavior.text);
  assert.match(behavior.text, /CONFIG_POLICY_REVIEW/);
  assert.match(behavior.text, /UnlockSP/);
  // One identified policy failure; every independent behavior scenario still runs.
  assert.match(behavior.text, /# fail 1\b/);
});

test('真实强度源码偏离仍被独立 #481 基准逐级拒绝', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'cf7-shield-boundary-'));
  const evidence = path.join(temp, 'precision.json');
  try {
    const changed = run(`
      const fs = require('node:fs');
      const path = require('node:path');
      const assert = require('node:assert/strict');
      const read = fs.readFileSync;
      const target = path.resolve('scripts/逻辑/单位函数/单位函数_lsy_主角技能.as');
      let injected = false;
      fs.readFileSync = function(file, ...args) {
        const value = read.call(this, file, ...args);
        if (typeof file === 'string' && path.resolve(file) === target && typeof value === 'string') {
          const before = 'var 护盾强度:Number = 10 * 技能等级;';
          assert.ok(value.includes(before), 'fault injection target disappeared');
          injected = true;
          return value.replace(before, 'var 护盾强度:Number = 11 * 技能等级;');
        }
        return value;
      };
      process.argv[2] = ${JSON.stringify(evidence)};
      require('./tools/energy-shield/baseline.cjs');
      assert.equal(injected, true);
    `);
    assert.equal(changed.status, 1, changed.text);
    const report = JSON.parse(fs.readFileSync(evidence, 'utf8'));
    assert.equal(report.allowedFailures, 0);
    assert.equal(report.rows.length, 20);
    assert.equal(report.failedCases, 20);
    for (const row of report.rows) {
      assert.equal(row.expected.strength, 10 * row.level);
      assert.equal(row.actual.strength, 11 * row.level);
      assert.ok(row.failed.includes('strength'));
    }
  } finally {
    fs.rmSync(temp, {recursive: true, force: true});
  }
});
