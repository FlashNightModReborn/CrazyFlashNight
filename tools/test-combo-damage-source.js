#!/usr/bin/env node
"use strict";

// Executes production AS2 damage statements / XFL CDATA in a narrow JS scope.
// This proves source-formula coverage, not AVM1 attachMovie/load ordering or hits.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const cp = require("node:child_process");

const root = path.resolve(__dirname, "..");
const assetRoot = "flashswf/arts/new/things0_skills/LIBRARY/容器/技能容器/";
const logicPath = "scripts/逻辑/单位函数/单位函数_lsy_主角技能.as";
const huofengRulesPath = "scripts/类定义/org/flashNight/arki/unit/Action/Huofeng/HuofengRules.as";
const read = p => fs.readFileSync(path.join(root, p), "utf8").replace(/^\uFEFF/, "");
const logic = read(logicPath);
const files = [logicPath, huofengRulesPath, ...["一瞬千击", "径庭拳-黑闪", "觉醒震地"].map(n => assetRoot + "技能容器-" + n + ".xml")];
const inputFiles = [...files, ...["龟派气功", "龙斩", "六连", "空间斩"].map(n => assetRoot + "技能容器-" + n + ".xml")];
const sourceHashes = Object.fromEntries(inputFiles.map(p => [p, crypto.createHash("sha256").update(fs.readFileSync(path.join(root, p))).digest("hex")]));
assert.equal(fs.readFileSync(path.join(root, logicPath)).subarray(0, 3).toString("hex"), "efbbbf", "AS2 frame script must retain BOM");

function blocks(name) {
  const text = read(assetRoot + "技能容器-" + name + ".xml");
  const result = [];
  for (const layer of text.matchAll(/<DOMLayer\b([^>]*)>([\s\S]*?)<\/DOMLayer>/g)) {
    const layerName = /\bname="([^"]+)"/.exec(layer[1])[1];
    for (const frame of layer[2].matchAll(/<DOMFrame\b([^>]*)>([\s\S]*?)<\/DOMFrame>/g)) {
      const index = Number(/\bindex="(\d+)"/.exec(frame[1])[1]);
      for (const script of frame[2].matchAll(/<script><!\[CDATA\[([\s\S]*?)\]\]><\/script>/g)) {
        result.push({ layer: layerName, frame: index, body: script[1], name });
      }
    }
  }
  return result;
}

function functionBody(name) {
  const marker = "_root.技能函数." + name + " = function(";
  const start = logic.indexOf(marker);
  assert.ok(start >= 0, "production function " + name);
  const next = logic.indexOf("\n_root.技能函数.", start + marker.length);
  const text = logic.slice(start, next < 0 ? logic.length : next).trim();
  return text.slice(text.indexOf("{") + 1, text.lastIndexOf("}"));
}

function clipBody(body) {
  if (/^\s*onClipEvent\s*\(\s*load\s*\)/.test(body)) return body.slice(body.indexOf("{") + 1, body.lastIndexOf("}"));
  return body;
}

// The multiplier is a test input at the damage boundary. Identity/lifecycle is
// covered by ComboExecution's separate production tests, never by this adapter.
function setup(stats, skill, count, options = {}) {
  const unit = JSON.parse(JSON.stringify(stats));
  const man = {
    _parent: unit, 觉醒地震子弹威力: undefined, 震血攻击: undefined,
    径庭拳许可: options.divergent === true, 跳帧许可: false,
    循环次数: options.cycle || 0, 循环百分比消耗: Math.min(Math.ceil(unit.mp满血值 * 0.01), 200),
    子弹属性: { 子弹威力: 0 }, localToGlobal() {},
    testExecution: { skill, multiplier: 1 + count * 0.01 }
  };
  const shots = [];
  const calls = [];
  const rootAdapter = {
    技能函数: {
      连携技能倍率(container, expected) {
        assert.equal(container, man, "damage producer must pass its execution container");
        calls.push(expected);
        return man.testExecution.skill === expected ? man.testExecution.multiplier : 1;
      },
      震血攻击() {}
    },
    子弹属性初始化() { return { 固伤: 0, 百分比伤害: 0, 血量上限击溃: 0 }; },
    子弹区域shoot传递(bullet) { shots.push({ ...bullet }); },
    子弹区域shoot(...a) {
      shots.push({ 声音: a[0], 霰弹值: a[1], 子弹散射度: a[2], 发射效果: a[3], 子弹种类: a[4],
        子弹威力: a[5], 子弹速度: a[6], Z轴攻击范围: a[7], 击中地图效果: a[8], 发射者: a[9],
        shootX: a[10], shootY: a[11], shootZ: a[12], 子弹敌我属性: a[13], 击倒率: a[14],
        击中后子弹的效果: a[15], 击退初速度: a[16] });
    },
    成功率() { return true; },
    gameworld: { globalToLocal() {} }
  };
  const child = { _parent: man, _x: 25, _y: 40, area: {}, 子弹属性: {}, localToGlobal() {} };
  return { unit, man, child, rootAdapter, shots, calls };
}

function execute(body, state, receiver, args = {}) {
  const context = { _root: state.rootAdapter, scope: receiver, Math, ...args };
  const source = clipBody(body).replace(/\b(var\s+[\w\u3400-\u9fff]+)\s*:\s*(?:MovieClip|Object|Number|Boolean|String)\b/g, "$1");
  const script = "(function(){with(scope){\n" + source + "\n}}).call(scope)";
  vm.runInNewContext(script, context, { timeout: 1000 });
}

function close(actual, expected, label) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= Math.max(1, Math.abs(expected)) * 1e-12,
    label + ": " + actual + " != " + expected);
}
function otherFields(shot) { const result = { ...shot }; delete result.子弹威力; return JSON.parse(JSON.stringify(result)); }
const fixtures = [
  { _name: "hero", 内力: 64, 空手攻击力: 75, 技能等级: 1, hp: 1500, hp攻击加成: 35, mp攻击加成: 29, mp满血值: 1800, 重量: 30, 体重: 70, Z轴坐标: 40, 被动技能: { 内力爆发: { 启用: true, 等级: 4 } } },
  { _name: "hero", 内力: 275, 空手攻击力: 1000, 技能等级: 10, hp: 55000, hp攻击加成: 240, mp攻击加成: 180, mp满血值: 50000, 重量: 170, 体重: 90, Z轴坐标: 40, 被动技能: { 内力爆发: { 启用: true, 等级: 10 } } },
  { _name: "hero", 内力: 100, 空手攻击力: 0, 技能等级: 5, hp: 800, hp攻击加成: 0, mp攻击加成: 0, mp满血值: 1000, 重量: 0, 体重: 50, Z轴坐标: 40, 被动技能: { 内力爆发: { 启用: false, 等级: 0 } } }
];

let damageChecks = 0;
const samples = [];
function checkProducer(label, skill, body, formula, options = {}, receiver = "child", args = {}) {
  for (let fi = 0; fi < fixtures.length; fi++) {
    const baseline = setup(fixtures[fi], skill, 0, options);
    execute(body, baseline, baseline[receiver], args);
    assert.equal(baseline.shots.length, 1, label + " baseline emitted exactly one sample");
    const original = formula(fixtures[fi], options);
    close(baseline.shots[0].子弹威力, original, label + " independent formula");
    for (const count of [0, 1, 20]) {
      const state = setup(fixtures[fi], skill, count, options);
      execute(body, state, state[receiver], args);
      assert.equal(state.shots.length, 1, label + " one sample");
      close(state.shots[0].子弹威力, original * (1 + count * 0.01), label + " " + count + " stacks");
      assert.deepEqual(otherFields(state.shots[0]), otherFields(baseline.shots[0]), label + " non-power fields");
      assert.deepEqual(state.unit, baseline.unit, label + " unit attributes/resources");
      assert.deepEqual(state.calls, [skill], label + " multiplier consumed once");
      if (fi === 0) samples.push({ label, count, power: state.shots[0].子弹威力 });
      damageChecks++;
    }
  }
}

const instant = blocks("一瞬千击").filter(b => /子弹威力\s*=/.test(b.body));
assert.equal(instant.length, 3, "instant strike: first frame, follow-up, derived projectile");
for (const block of instant) {
  const derived = block.body.includes('子弹种类 = "一瞬千击多次"');
  const formula = derived
    ? s => (s.空手攻击力 / 10 + 100) * (1 + s.技能等级) + s.mp攻击加成
    : s => s.内力 * (1 + s.技能等级) + s.空手攻击力 / 10 + s.mp攻击加成;
  checkProducer("instant:" + block.layer + ":" + block.frame, "一瞬千击", block.body, formula);
}
assert.ok(instant.some(b => b.frame === 0), "first-frame producer remains in inventory");

const divergent = blocks("径庭拳-黑闪").filter(b => /子弹威力\s*=/.test(b.body));
assert.equal(divergent.length, 4, "divergent fist: four script blocks, final block has two branches");
for (const block of divergent) {
  const scale = block.frame < 6 ? 1 : 1.2;
  checkProducer("divergent:" + block.frame, "径庭拳/黑闪", block.body,
    s => ((s.空手攻击力 + s.内力) * (3 + s.技能等级) + s.mp攻击加成) * scale,
    { divergent: true });
  if (block.frame === 8) checkProducer("black-flash:8", "径庭拳/黑闪", block.body, s => Math.pow(s.内力, 2.5));
}

const quake = blocks("觉醒震地");
const cache = quake.filter(b => b.body.includes("觉醒地震子弹威力 ="));
assert.equal(cache.length, 1, "quake computes one cache");
assert.equal(cache[0].frame, 0, "quake cache samples first frame");
const consumers = quake.filter(b => b.body.includes("_parent.觉醒地震子弹威力"));
assert.equal(consumers.length, 28, "all quake cached consumers");
for (let fi = 0; fi < fixtures.length; fi++) {
  for (const count of [0, 1, 20]) {
    const state = setup(fixtures[fi], "觉醒震地", count);
    execute(cache[0].body, state, state.man);
    const s = fixtures[fi];
    const expected = (s.内力 * (17 + 4.9 * s.技能等级) + s.空手攻击力 / 5 + s.hp攻击加成 + s.mp攻击加成) * (1 + count * 0.01);
    close(state.man.觉醒地震子弹威力, expected, "quake complete cache formula");
    assert.deepEqual(state.calls, ["觉醒震地"], "quake cache consumes multiplier once");
    // Later stats change; cache/projectile power must retain the first sample.
    state.unit.内力 = 99999;
    state.unit.空手攻击力 = 88888;
    for (const block of consumers) {
      execute(block.body, state, state.child);
      close(state.shots.at(-1).子弹威力, expected, "quake cached " + block.layer + ":" + block.frame);
      damageChecks++;
    }
    assert.equal(state.calls.length, 1, "cached consumers must not multiply again");
    if (fi === 0) samples.push({ label: "quake:28-cached-segments", count, power: expected });
  }
}

function boundDamageBody(name) {
  const body = functionBody(name);
  assert.match(body, /var unit:MovieClip = this\._parent;/, name + " must resolve the actual skill container");
  assert.doesNotMatch(body, /(?<!\.)_parent\./, name + " cannot read the boot-frame scope");
  return body;
}

const beamBody = boundDamageBody("龟派气功攻击");
assert.match(beamBody, /if\(this\.循环次数 > 0\)/, "beam cycle belongs to the skill container");
assert.doesNotMatch(beamBody, /(?<!\.)循环百分比消耗/, "beam loop cost belongs to the skill container");
for (const cycle of [0, 1, 9]) for (const stage of [1, 2, 3]) {
  checkProducer("beam:cycle" + cycle + ":stage" + stage, "龟派气功", beamBody, s => {
    const passive = s.被动技能.内力爆发;
    const extension = cycle > 0 ? Math.min(Math.ceil(s.mp满血值 / 100), 200) * (20 + 3 * s.技能等级 + (passive.启用 ? 2 * passive.等级 : 0)) : 0;
    const full = s.内力 * (10 + 3.5 * s.技能等级) + s.空手攻击力 / 5 + s.hp攻击加成 + s.mp攻击加成 + extension;
    return full * (s.技能等级 >= 10 && stage !== 2 ? 0.8 : 1);
  }, { cycle }, "man", { 当前攻击点: {}, 段数类型: stage, 霰弹值: 3 });
}
const beamCalls = blocks("龟派气功").filter(b => /龟派气功攻击\(this\./.test(b.body));
assert.equal(beamCalls.length, 12, "all beam timeline call sites use the one production function");

const bloodBody = boundDamageBody("震血攻击");
// Third fixture disables the passive and must emit no derived hit.
for (const derived of [false, true]) {
  const originalFixtures = fixtures.splice(2, 1);
  checkProducer("quake:blood:" + derived, "觉醒震地", bloodBody, s => {
    const p = s.被动技能.内力爆发.等级;
    return Math.min(Math.floor(s.hp / 10), 3000) * (1 + 0.15 * p) + s.内力 * 0.35 * p + s.hp攻击加成 / 2 + s.mp攻击加成;
  }, {}, "man", { 当前攻击点: {}, Z轴攻击范围: 90, 是否为衍生段数: derived });
  fixtures.push(...originalFixtures);
}
for (const skill of ["震地", "地震", "小跳", "闪现"]) {
  const state = setup(fixtures[0], skill, 20);
  execute(bloodBody, state, state.man, { 当前攻击点: {}, Z轴攻击范围: 90, 是否为衍生段数: false });
  const s = fixtures[0], p = s.被动技能.内力爆发.等级;
  const expected = Math.floor(s.hp / 10) * (1 + 0.15 * p) + s.内力 * 0.35 * p + s.hp攻击加成 / 2 + s.mp攻击加成;
  close(state.shots[0].子弹威力, expected, "shared blood helper excludes " + skill);
}
const passiveOff = setup(fixtures[2], "觉醒震地", 20);
execute(bloodBody, passiveOff, passiveOff.man, { 当前攻击点: {}, Z轴攻击范围: 90, 是否为衍生段数: false });
assert.equal(passiveOff.shots.length, 0, "disabled passive emits no blood hit");
assert.equal(passiveOff.calls.length, 0, "disabled passive does not touch multiplier");

// Blade effects scale the existing blade-power input, never the whole formula.
// BuffManager composition is tested by the real combo suite; this consumer test
// supplies its 0/1/20-stack normal and detonation final-power values.
let bladeChecks = 0;
const coldArgs = { Z轴攻击范围: 30, SkillDamageCore: { getSkillMultiplier() { return 1.5; } },
  SkillAttributeCore: { transferWeaponAttributes() {} } };
const coldCases = [
  { label: "dragon:force", skill: "龙斩", body: boundDamageBody("龙斩气伤"), receiver: "man",
    formula: (s, blade) => s.内力 * (12 + 1.6 * s.技能等级) + s.空手攻击力 * 0.3 + s.mp攻击加成 / 2 },
  { label: "dragon:blade", skill: "龙斩", body: functionBody("龙斩刀伤"), receiver: "man",
    formula: (s, blade) => s.内力 * (12 + s.技能等级 / 2) + s.空手攻击力 / 10 + blade * (s.技能等级 / 10 + 1.5 * 0.12 * (10 + s.技能等级)) + s.mp攻击加成 / 2 },
  { label: "six:melee", skill: "六连", body: functionBody("六连攻击"), receiver: "man",
    formula: (s, blade) => s.空手攻击力 / 10 + s.内力 * (4 + s.技能等级) / 2 + blade * (1.4 + s.技能等级 / 5) + s.mp攻击加成 / 2 }
];
const dragonTimeline = blocks("龙斩");
assert.equal(dragonTimeline.filter(b => /龙斩气伤\s*\(/.test(b.body)).length, 19, "all dragon force timeline producers delegate to the tested function");
assert.equal(dragonTimeline.filter(b => /龙斩刀伤\s*\(/.test(b.body)).length, 18, "all dragon blade timeline producers delegate to the tested function");
assert.equal(dragonTimeline.filter(b => /子弹威力\s*=/.test(b.body)).length, 0, "dragon has no uncovered embedded producer");
assert.equal(blocks("六连").filter(b => /六连攻击\s*\(/.test(b.body)).length, 25, "six strike has 25 tested shared-function consumers");
const sixWave = blocks("六连").filter(b => /子弹威力\s*=/.test(b.body));
assert.equal(sixWave.length, 6, "six strike embedded wave producers");
for (const block of sixWave) coldCases.push({ label: "six:wave:" + block.frame, skill: "六连", body: block.body, receiver: "child",
  formula: (s, blade) => s.空手攻击力 / 2 * (1 + s.技能等级) + blade + 1200 });
const space = blocks("空间斩").filter(b => /子弹威力\s*=/.test(b.body));
assert.equal(space.length, 2, "space slash two producers");
for (const block of space) coldCases.push({ label: "space:" + block.frame, skill: "空间斩", body: block.body, receiver: "child",
  formula: (s, blade) => 2 * (s.内力 * (10 + 1.5 * s.技能等级) + 150 * s.技能等级 + blade * (3 + 0.3 * s.技能等级)) });
for (const producer of coldCases) for (let fi = 0; fi < fixtures.length; fi++) {
  const s = fixtures[fi];
  for (const rate of [1, 1.02, 1.4, 1.04, 1.8]) {
    const state = setup(s, producer.skill, 0);
    const blade = 800 * rate;
    state.unit.刀属性 = { power: blade };
    state.unit.mp = 600;
    state.man.蓄力次数 = 2;
    state.rootAdapter.刀 = "新手刀";
    state.man.刀 = { 刀: { 装扮: { 刀口位置1: { _x: 25, _y: 40 }, 刀口位置2: {}, 刀口位置3: {}, localToGlobal(point) { point.y += 10; } } } };
    execute(producer.body, state, state[producer.receiver], coldArgs);
    assert.equal(state.shots.length, 1, producer.label + " emitted sample");
    close(state.shots[0].子弹威力, producer.formula(s, blade), producer.label + " blade power " + rate);
    assert.equal(state.calls.length, 0, "blade producers must not use fist multiplier");
    if (producer.skill === "空间斩") close(state.shots[0].斩杀, 9.5 + 2 * blade / 3000, "space preserves existing blade-dependent execution threshold");
    const snapshot = state.shots[0].子弹威力;
    state.unit.刀属性.power = 0;
    assert.equal(state.shots[0].子弹威力, snapshot, "already-produced power remains a value snapshot");
    if (fi === 0 && ["dragon:force", "dragon:blade", "six:melee", "space:27"].includes(producer.label)) samples.push({ label: producer.label, bladePowerRate: rate, power: snapshot });
    bladeChecks++;
  }
}

// The existing Huofeng virtual blade bypasses physical 刀属性.power. Exercise
// its live -> snapshot -> bladePower path with the REAL BuffManager and combo
// class bodies. Only unrelated non-power attribute projection is an adapter.
const { createRuntime } = require("./cfn-396/as2-source-runtime");
const huofengRuntime = createRuntime(), hc = huofengRuntime.context;
for (const p of [
  "scripts/类定义/org/flashNight/arki/unit/Action/Skill/BladeCombo.as",
  "scripts/类定义/org/flashNight/arki/item/equipment/EquipmentConfigManager.as",
  huofengRulesPath,
  "scripts/类定义/org/flashNight/arki/unit/Action/Huofeng/HuofengNative.as"
]) huofengRuntime.load(p);
hc.HuofengCombat = { primaryAttributes(unit, attrs) { attrs.fixtureAttribute = 17; } };
hc._root.技能函数 = {};
const coldBridge = logic.split("\n").find(line => line.startsWith("_root.技能函数.冷兵器连携倍率 ="));
assert.ok(coldBridge, "LSY installs the single fixed bridge");
vm.runInContext(coldBridge, hc);
let huofengChecks = 0;
function hfNear(actual, expected, label) { close(actual, expected, label); huofengChecks++; }
function hfEqual(actual, expected, label) { assert.equal(actual, expected, label); huofengChecks++; }
for (const count of [0, 1, 20]) {
  const unit = huofengRuntime.unit();
  let profile = true;
  Object.assign(unit, { 攻击模式: "空手", 手部装备: { value: { level: 9 } }, 装备刀锋利度加成: 18,
    内力: 64, mp攻击加成: 29, 伤害加成: 11, man: {}, __huofeng: { isActive() { return profile; } },
    被动技能: { 刀剑攻击: { 启用: true, 等级: 10 } } });
  unit.buffManager.setBaseValue("刀属性.power", 999999);
  unit.buffManager.addBuffImmediate(new hc.PodBuff("刀属性.power", hc.BuffCalculationType.MULTIPLY, 1.5), "fixture.otherBlade");
  for (let i = 0; i < count; i++) hc.BladeCombo.record(unit, i % 2 ? "A" : "B");
  const current = hc.BladeCombo.getCurrent(unit);
  const stacks = current ? current.count : 0;
  const base = 270 * 2.04 + 18, normal = 1 + stacks * .02;
  hfNear(hc.HuofengRules.liveBladePower(unit), base * normal, "Huofeng virtual power ignores carried blade and unrelated physical modifier");
  const originalBridge = hc._root.技能函数.冷兵器连携倍率;
  let calls = 0;
  hc._root.技能函数.冷兵器连携倍率 = function(owner) { calls++; return originalBridge(owner); };
  const snapshot = hc.HuofengNative.snapshot(unit);
  hfNear(snapshot.power, base * normal, "native snapshot samples virtual multiplier exactly once");
  hfEqual(calls, 1, "snapshot bridge call count");
  hfEqual(snapshot.force, 64, "snapshot force unchanged");
  hfEqual(snapshot.mpPower, 29, "snapshot MP power unchanged");
  hfEqual(snapshot.damage, 11, "snapshot flat damage unchanged");
  hfEqual(snapshot.attributes.fixtureAttribute, 17, "attribute adapter remains separate from power");
  unit.man.__huofengColdSnapshot = snapshot;
  calls = 0;
  hfNear(hc.HuofengRules.bladePower(unit), snapshot.power, "snapshot consumer does not square multiplier");
  hfEqual(calls, 0, "snapshot consumer does not query live multiplier");
  hfNear(hc.HuofengRules.attackUnit(unit), snapshot.power * 1.75 + 40, "combo scales B only, not the full Huofeng attack formula");
  hc._root.技能函数.冷兵器连携倍率 = originalBridge;
  if (count > 0) {
    const burst = hc.BladeCombo.beginDetonation(unit);
    hfNear(hc.HuofengRules.liveBladePower(unit), base * (1 + stacks * .04), "virtual burst replaces normal contribution");
    hfNear(hc.HuofengRules.bladePower(unit), snapshot.power, "existing snapshot is not resampled by later stack state");
    hfEqual(hc.BladeCombo.rollbackDetonation(unit, burst), true, "virtual burst rollback");
    hfNear(hc.HuofengRules.liveBladePower(unit), base * normal, "virtual rollback restores same normal contribution");
    unit.buffManager.update(600);
    hfNear(hc.HuofengRules.liveBladePower(unit), base, "expired instance does not contribute virtual multiplier");
    hc.BladeCombo.record(unit, "fresh");
    hc.BladeCombo.finish(unit, hc.BladeCombo.beginDetonation(unit));
    hfNear(hc.HuofengRules.liveBladePower(unit), base, "finished instance does not contribute virtual multiplier");
  }
  delete hc._root.技能函数.冷兵器连携倍率;
  hfNear(hc.HuofengRules.liveBladePower(unit), base, "bridge not installed preserves old virtual formula");
  hc._root.技能函数.冷兵器连携倍率 = originalBridge;
  profile = false;
  hfNear(hc.HuofengRules.liveBladePower(unit), unit.刀属性.power, "inactive profile keeps physical blade path");
  hfNear(hc.HuofengRules.bladePower(unit), unit.刀属性.power, "inactive profile ignores old virtual snapshot");
  profile = true;
  unit.攻击模式 = "兵器";
  hfNear(hc.HuofengRules.bladePower(unit), unit.刀属性.power, "ordinary weapon mode never doubles physical combo contribution");
  unit.buffManager.destroy();
  hfNear(hc.HuofengRules.liveBladePower(Object.assign(unit, { 攻击模式: "空手" })), base, "destroyed manager contributes no virtual multiplier");
}

// Optional exact baseline proves only the named multiplier and explanatory lines
// changed; includes, geometry, controls, cost, cooldown and formulas are retained.
const baselineFlag = process.argv.indexOf("--baseline");
let exactBaseline = null;
if (baselineFlag >= 0) {
  exactBaseline = process.argv[baselineFlag + 1];
  assert.match(exactBaseline || "", /^[0-9a-f]{7,40}$/, "baseline must be an explicit commit SHA");
  for (const p of files) {
    const before = cp.execFileSync("git", ["show", exactBaseline + ":" + p], { cwd: root, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 }).replace(/\r\n/g, "\n");
    let after = fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");
    if (p === logicPath) {
      after = after.replace(/(^_root\.技能函数\.(?:龟派气功攻击|龙斩气伤|震血攻击) = function\([^\n]*\)\n\{\n)([\s\S]*?)(?=^\})/gm,
        (_, header, body) => header + body.replace(/^\tvar unit:MovieClip = this\._parent;\n/, "")
          .replace(/\bunit\./g, "_parent.").replace(/this\.(循环次数|循环百分比消耗)/g, "$1")
          .replace(/\n(\t\t子弹\.子弹威力 \+= 循环百分比消耗 )/, "\n $1"));
    }
    if (p === huofengRulesPath) {
      after = after.replace("        var power:Number=270 * EquipmentConfigManager.getLevelMultiplier(level) + numberOrZero(unit.装备刀锋利度加成);", "        return 270 * EquipmentConfigManager.getLevelMultiplier(level) + numberOrZero(unit.装备刀锋利度加成);");
    }
    after = after.split(/(?<=\n)/).filter(line => !line.includes("连携技能倍率") && !line.includes("冷兵器连携倍率") && !line.includes("// #396：")).join("");
    assert.equal(after, before, p + " contains only the allowed damage delta");
  }
}

const report = { suite: "combo-damage-source", evidence: "production-source execution in JavaScript; not Flash/AVM1",
  passed: true, damageChecks, bladeChecks, huofengChecks, exactBaseline, fixtures, bladeInputBase: 800, productionSites: { instant: 3, divergentIncludingBlackFlash: 5, quakeCache: 1, quakeConsumers: 28, beamSharedFunction: 1, beamTimelineCalls: 12, bloodSharedFunction: 1, bladeFormulaSources: coldCases.length }, sourceHashes, huofengSources: huofengRuntime.sources, samples };
if (process.argv.includes("--json")) console.log(JSON.stringify(report, null, 2));
else console.log("[PASS] combo damage source: " + damageChecks + " fist + " + bladeChecks + " blade + " + huofengChecks + " Huofeng checks; 0/1/20 stacks; all 28 quake caches, 12 beam calls, first-frame/derived/black-flash producers; non-power/resource invariants" + (exactBaseline ? "; exact baseline delta verified" : ""));
