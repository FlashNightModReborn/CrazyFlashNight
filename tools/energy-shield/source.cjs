'use strict';
// Execute the production AS2 methods with the repository's source runner.
// Inventory, messages and the two XFL frame transitions are fixture ports.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {ROOT, createRuntime} = require('../cfn-396/as2-source-runtime');
const {functionBody, eraseTypes} = require('../cf6-soldier-assets/offline/as2-source');

const xml = JSON.parse(execFileSync(process.platform === 'win32' ? 'python' : 'python3',
  ['-X', 'utf8', path.join(__dirname, 'inputs.py')], {encoding: 'utf8'}));
const keys = ['基础', '热', '冷', '电', '波', '蚀', '毒', '冲'];
const buffId = '技能_能量盾抗性';

function read(file) {
  const text = fs.readFileSync(path.join(ROOT, 'scripts/逻辑/单位函数/单位函数_' + file + '.as'), 'utf8');
  return text.replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    (_, literal) => literal || ' ');
}

function fixture() {
  const {context, load, plain, allocation} = createRuntime();
  const root = context._root;
  context.IShield = value => value;
  for (const name of [
    'component/Damage/MagicDamageTypes', 'skill/SkillResourceService',
    'unit/UnitComponent/Initializer/BuffManagerInitializer',
    'unit/UnitAI/core/AIEnvironment', 'unit/UnitAI/combat/strategies/PreBuffStrategy',
    ...['ShieldIdAllocator', 'ShieldUtil', 'BaseShield', 'Shield', 'ShieldSnapshot',
      'ShieldStack', 'AdaptiveShield'].map(name => 'component/Shield/' + name),
  ]) load('scripts/类定义/org/flashNight/arki/' + name + '.as');

  function execute(source, filename) {
    return vm.runInContext(source, context, {filename});
  }
  function bind(source, name) {
    const escaped = name.replaceAll('.', '\\.');
    const pattern = new RegExp('^\\s*_root\\.' + escaped + '\\s*=\\s*function\\s*\\(', 'gm');
    assert.equal([...source.matchAll(pattern)].length, 1, '需要唯一定义 ' + name);
    const body = functionBody(source.replace(pattern, 'member=function('), 'member');
    execute('_root.' + name + '=' + eraseTypes(body, ['MetaBuff', 'Shield']), name);
  }
  const skills = read('lsy_主角技能');
  const template = read('fs_aka_玩家模板迁移');
  root.控制目标 = 'player';
  root.技能函数 = {释放条件: {}};
  root.护盾函数 = {};
  root.主角函数 = {};
  bind(skills, '技能函数.释放条件.能量盾');
  root.技能函数.释放条件.新能量盾 = root.技能函数.释放条件.能量盾;
  bind(skills, '技能函数.能量盾释放');
  bind(skills, '技能函数.新能量盾释放');
  bind(read('fs_护盾函数'), '护盾函数.添加衰减护盾');
  bind(read('fs_护盾函数'), '护盾函数.添加临时护盾');
  execute(skills.match(/^\s*_root\.技能函数\.预战buff标记.*$/gm).join('\n'), '预战buff标记');
  execute(template.match(/var\s+人形怪技能表\s*=[\s\S]*?_root\.主角函数\.人形怪技能表\s*=\s*人形怪技能表\s*;/)[0],
    '人形怪技能表');

  const fire = xml.shot.trim().match(/^onClipEvent\s*\(\s*load\s*\)\s*(\{[\s\S]*\})$/);
  assert.ok(fire, '能量盾攻击点缺少 load 脚本');
  const newFire = xml.newShot.trim().match(/^onClipEvent\s*\(\s*load\s*\)\s*(\{[\s\S]*\})$/);
  assert.ok(newFire, '新能量盾攻击点缺少 load 脚本');
  const castFrame = execute('(function(_parent){var 开盾许可;\n' + xml.cast +
    '\nreturn 开盾许可;})', '能量盾释放帧');
  const attackFrame = execute('(function(_parent){var 子弹属性;\n' + fire[1] + '\n})', '能量盾攻击点');
  const newCastFrame = execute('(function(_parent){var 开盾许可;\n' + xml.newCast +
    '\nreturn 开盾许可;})', '新能量盾释放帧');
  const newAttackFrame = execute('(function(_parent){var 子弹属性;\n' + newFire[1] + '\n})', '新能量盾攻击点');

  function actor(role, hp = 1000, skill = '能量盾') {
    const unit = plain({_name: role, hp, hp满血值: hp, mp: 50, 倒地: false, __skillResourceAttempt: {},
      魔法抗性: {人类: 11, ...Object.fromEntries(keys.map(k => [k, 35]))}});
    unit.shield = context.AdaptiveShield.createDormant('test');
    unit.shield.setOwner(unit);
    context.BuffManagerInitializer.reset(unit);
    const log = {batteries: role === 'player' ? 1 : 0, queries: [], payments: [], shots: [], messages: []};
    root.singleContain = (name, n) => {
      log.queries.push([name, n]);
      return log.batteries >= n ? {} : null;
    };
    root.singleSubmit = (name, n, details) => {
      log.payments.push([name, n, details.source, details.reason]);
      if (log.batteries < n) return false;
      log.batteries -= n;
      return true;
    };
    root.发布消息 = message => log.messages.push(message);
    root.子弹属性初始化 = () => ({});
    root.子弹区域shoot传递 = shot => log.shots.push(shot);
    const isNew = skill === '新能量盾';
    const eligible = () => root.技能函数.释放条件[skill].call(unit);
    function cast(level) {
      unit.技能等级 = level;
      const allowed = (isNew ? newCastFrame : castFrame)(unit);
      (isNew ? newAttackFrame : attackFrame)({开盾许可: allowed});
      return allowed;
    }
    return {unit, log, eligible, cast};
  }
  return {actor, context, allocation, table: root.主角函数.人形怪技能表};
}

module.exports = {fixture, keys, buffId: '技能_能量盾抗性', newBuffId: '技能_新能量盾抗性', config: xml.config,
  newConfig: xml.newConfig};
