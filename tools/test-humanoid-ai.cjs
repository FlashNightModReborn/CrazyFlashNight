// Node contract test. Extract the real AS2 fragments, do not model a Flash battle.
// Syntax shared with JS only. CS6 + AVM1 runtime is a separate mandatory gate.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../scripts/类定义/org/flashNight/arki");
const unit = "unit/UnitAI/";
const read = (name) => fs.readFileSync(path.join(root, name + ".as"), "utf8").replaceAll("\r", "");
const env = read(unit + "core/AIEnvironment"),
  hero = read(unit + "behavior/HeroCombatModule");
const beh = read(unit + "behavior/HeroCombatBehavior"),
  arb = read(unit + "combat/ActionArbiter");
const wp = read(unit + "combat/WeaponEvaluator");
const asJs = (s) =>
  s.replace(/:(?:Number|Boolean|Void|MovieClip|Object|String|Array|UnitAIData|SortedUnitCache)\b(?!\s*\()/g, "");
function fn(src, name, globals = {}) {
  const start = src.indexOf("function " + name + "(");
  assert(start >= 0, name + " missing");
  const end = src.indexOf("\n    }", start);
  assert(end > start, "method boundary");
  return Function(...Object.keys(globals), "return " + asJs(src.slice(start, end + 6)))(...Object.values(globals));
}
const world = {};
const actor = {
  _x: 1000,
  Z轴坐标: 0,
  是否为敌人: false,
  操控编号: -1,
  是否为佣兵: true,
  _name: "merc",
  _parent: world,
  hp满血值: 500,
};
let seq = 0;
function enemy(x, z = 0, extra = {}) {
  const name = "u" + seq++;
  return (world[name] = {
    _name: name,
    _parent: world,
    _x: x,
    Z轴坐标: z,
    _y: z,
    hp: 100,
    hp满血值: 100,
    是否为敌人: true,
    ...extra,
  });
}
let rows, keys;
function load(units) {
  const left = (u) => u._x - (u.half || 8);
  rows = units.slice().sort((a, b) => left(a) - left(b));
  keys = rows.map(left);
}
const TargetCacheProvider = {
  getCache(type, w, age) {
    assert.equal(type, "敌人");
    assert.equal(age, 1);
    return { data: rows, leftValues: keys };
  },
};
const TargetCacheManager = { getCachedEnemy: () => rows };
const _root = { 控制目标: "player" };
{
  const root = { 命令: "跟随", 集中攻击目标: "forced" };
  const command = fn(env, "syncPlayerCommand", { _root: root });
  const focus = fn(env, "getFocusTarget", { _root: root });
  const friendly = { 是否为敌人: false, 命令: "local" };
  command(friendly);
  assert.equal(friendly.命令, "跟随");
  assert.equal(focus(friendly), "forced");
  for (const team of [true, null, undefined, 1, 0]) {
    const actor = { 是否为敌人: team, 命令: "local" };
    command(actor);
    assert.equal(actor.命令, "local");
    assert.equal(focus(actor), "无");
  }
  assert.equal(focus(null), "无");
  for (const file of [
    hero,
    beh,
    arb,
    read(unit + "combat/strategies/ApproachLaneStrategy"),
    read(unit + "combat/strategies/EngageMovementStrategy"),
    read("merc/HumanoidTrial"),
  ]) {
    assert(!file.includes("AIEnvironment.getFocusTarget()"));
  }
}
console.log("PASS: player orders stay on the allied side");
const AIEnvironment = {
  getFrame: () => 40,
  getFocusTarget: () => "无",
  isAutonomousMercenary: fn(env, "isAutonomousMercenary", { _root }),
};
if (env.includes("function localOpponents("))
  AIEnvironment.localOpponents = fn(env, "localOpponents", { TargetCacheProvider });
const dash = fn(arb, "_exposedDash", { AIEnvironment, TargetCacheManager });
const far = Array.from({ length: 20 }, (_, i) => enemy(70 + i * 10));
const strong = enemy(1240, 6, { hp满血值: 900 });
load([...far, strong]);
const data = { diff_x: 380, target: enemy(1380) };
assert.equal(dash(data, actor), true, "RED: 20 个左远敌挡住 240px 近敌");
for (const sign of [-1, 1]) {
  const boss = enemy(1000 + sign * 240, 6, { hp满血值: 900 });
  const side = Array.from({ length: 24 }, (_, i) => enemy(1000 - sign * (160 + i * 10)));
  load([...far, boss, ...side]);
  assert(dash({ ...data, diff_x: sign * 380 }, actor));
  assert(!dash({ ...data, diff_x: -sign * 380 }, actor));
  boss.Z轴坐标 = 54;
  assert(!dash({ ...data, diff_x: sign * 380 }, actor));
}
const local = AIEnvironment.localOpponents;
load([
  enemy(1900),
  enemy(1300, 89),
  enemy(1150, 33),
  enemy(1240, 8, { NPC: true }),
  enemy(1050, 7, { hp: 0 }),
  enemy(1160, 13, { 是否为敌人: false }),
  enemy(1020, 4, { half: 110 }),
  enemy(900, 4),
]);
assert.deepEqual(
  local(actor, 12, 660, 29, 0)
    .map((u) => u._x)
    .sort(),
  [1020, 900]
);
assert.equal(local(actor, 16, 425, 50, 0).length, 3);
assert.equal(local(actor, 16, 425, 50, 1).length, 2);
assert.deepEqual(
  local({ ...actor, 是否为敌人: true }, 16, 425, 50, 0).map((u) => u._x),
  [1160]
);
load([enemy(3000)]);
assert.equal(local(actor, 12, 780, 60, 0).length, 0);
load([]);
assert.deepEqual(local(actor, 12, 780, 60, 0), []);
load(Array.from({ length: 5000 }, (_, i) => enemy(i, 4)));
let visits = 0;
rows = new Proxy(rows, {
  get(a, k) {
    if (/^\d+$/.test(String(k))) visits++;
    return a[k];
  },
});
assert.equal(local(actor, 12, 630, 54, 0).length, 12);
assert(visits <= 48);
assert.equal(local(actor, 16, 630, 0, 0).length, 0);
assert(visits <= 48 + 64);
for (const src of [arb, beh, hero])
  assert.doesNotMatch(src, /Math.min\((foes|options|local|enemies)\.length, (12|16)\)|Math.min\(16, list.length\)/);
assert.match(hero, /localOpponents\(self, 12, 660, 29, 0\)/);
assert.match(hero, /localOpponents\(self, 16, 425, 50, 0\)/);
assert.match(hero, /localOpponents\(self, 12, 780, 60, 0\)/);
assert.match(beh, /localOpponents\(actor, 16, nearX \+ 72, 88,/);
assert.match(arb, /localOpponents\(self, 12, 630, 54,/);
console.log("PASS: local windows x5, mirrored dash, actor/faction, Z, outlier/empty, 5000-unit read bounds");
// Reuse exact DecisionTrace methods in an isolated JS global representing AS2 class fields.
const vm = require("node:vm");
const trace = read(unit + "combat/DecisionTrace");
const tracebox = vm.createContext({ _scored: [], _level: 3, LEVEL_TOP3: 2, _overrideReason: null });
for (const name of ["scored", "sampled", "selected", "committed", "overrideWith"]) {
  const start = trace.indexOf("function " + name + "(");
  assert(start >= 0);
  vm.runInContext(asJs(trace.slice(start, trace.indexOf("\n    }", start) + 6)), tracebox);
}
const picks = [
  { name: "same", type: "attack", score: 5, _ew: 1 },
  { name: "same", type: "skill", score: 3, _ew: 3 },
];
picks.forEach((p) => tracebox.scored(p, null, "", ""));
picks[1].score = 8;
const beforeDraw = JSON.stringify(picks);
tracebox.sampled(picks, picks[1], 0.9);
assert.equal(tracebox._scored[1].score, 8);
assert.equal(tracebox._scored[1].base, 3);
assert.equal(tracebox._drawType, "skill");
assert.equal(tracebox._drawProb, 0.75);
tracebox.committed(picks[1], 0.9);
assert.equal(tracebox._selectedProb, 0.75);
for (const why of ["continue09:firstImpact", "protect14:burst"]) {
  assert(arb.includes('_trace.overrideWith("' + why + '")'));
  tracebox.overrideWith(why);
  tracebox.committed({ name: "Continue", type: "continue" }, 0.9);
  assert.equal(tracebox._overrideReason, why);
  assert.equal(tracebox._drawProb, 0.75);
  assert.equal(tracebox._selectedProb, 0);
  assert.equal(tracebox._selectedName, "Continue");
}
tracebox._level = 0;
tracebox.sampled(null, picks[0], 0.9);
assert.equal(tracebox._drawProb, 0.75);
assert.equal(JSON.stringify(picks), beforeDraw);
assert.match(
  arb,
  /_rankBurst14\(candidates\);\s*var selected:Object = _scorer.boltzmannSelect\(candidates, T\);\s*if \(_trace.isEnabled\(\)\) _trace.sampled/
);
assert.equal((arb.match(/\.boltzmannSelect\(/g) || []).length, 1);
assert.match(read(unit + "BaseUnitAI"), /AI-INPUT/);
console.log(
  "PASS: pipeline vs final rank, duplicate names, draw probability, both Continue overrides, no re-sampling, OFF and input boundary"
);

const xml = fs.readFileSync(path.join(__dirname, "../data/items/武器_长枪_特殊.xml"), "utf8");
const guitar = xml.split("<name>吉他喷火器</name>")[1].split("</data>")[0];
const props = Object.fromEntries([...guitar.matchAll(/<(ai\w*[\p{L}_]*)>(\d+)<\/\1>/gu)].map((m) => [m[1], +m[2]]));
assert.deepEqual(props, { aiRangeX: 380, aiPreferredX: 290, aiPreferredX_机枪: 380 });
AIEnvironment.getAILogLevel = () => 0;
AIEnvironment.preferredSpacingEnabled = fn(env, "preferredSpacingEnabled", { _root, isFireTrial: () => false });
const weapon = { _root, AIEnvironment };
for (const m of ["contactRange", "contactMinimum", "withinContact", "preferredX"]) weapon[m] = fn(wp, m, weapon);
// UnitAIData samples shooting once before both positioning strategies run.
// Include all real ShootCore lanes even if the legacy aggregate flag is absent.
const shootCore = read("unit/Action/Shoot/ShootCore");
const isShooting = fn(env, "isShooting", {
  ShootCore: {
    isAnyShooting: fn(shootCore, "isAnyShooting", {
      primaryParams: { shootingStateName: "主手射击中" },
      secondaryParams: { shootingStateName: "副手射击中" },
      subweaponParams: { shootingStateName: "副武器射击中" },
    }),
  },
});
const target = enemy(1360, 2);
const merc = {
  ...actor,
  长枪属性: props,
  长枪: { name: "吉他喷火器", value: { weaponMode: "喷火器" } },
  攻击模式: "长枪",
  攻击目标: target._name,
  hp: 500,
  man: {},
  _btCount: 0,
  移动射击: false,
};
const pref = weapon.preferredX;
assert.equal(pref(merc, 380), 290);
for (const bad of [true, "250", -1, Infinity, NaN, null, 375]) {
  assert.equal(pref({ ...merc, 长枪属性: { ...props, aiPreferredX_喷火器: bad } }, 380), 290);
  assert.equal(pref({ ...merc, 长枪属性: { ...props, aiPreferredX: bad } }, 380), 0);
}
const d = {
  target,
  xrange: 380,
  zrange: 25,
  bndLeftDist: 200,
  bndRightDist: 350,
  personality: {},
  arbiter: { getRetreatUrgency: () => 0, getEncirclement: () => 0, getRepositionDir: () => 0 },
};
const strategy = read(unit + "combat/strategies/EngageMovementStrategy");
const calls = [];
const spacing = vm.createContext({
  AIEnvironment,
  WeaponEvaluator: weapon,
  _spacingFrame: -999,
  Mover: { isDirectionWalkable: () => true },
  MovementResolver: {
    applyBoundaryAwareMovement(d, u, dx, dz) {
      calls.push([dx, dz]);
      return 0;
    },
  },
});
for (const name of ["_trySpacing", "apply"]) {
  const a = strategy.indexOf("function " + name + "(");
  vm.runInContext(asJs(strategy.slice(a, strategy.indexOf("\n    }", a) + 6)), spacing);
}
let t = 0;
function step(x, opts = {}, actorOpts = {}) {
  target._x = 1000 + x;
  t += 12;
  const self = { ...merc, ...actorOpts };
  return spacing.apply({ ...d, shooting: isShooting(self), ...opts }, self, t, false);
}
for (const off of [undefined, 1, "true", false]) {
  _root.mercPreferredSpacing = off;
  assert.equal(step(360), 0);
}
_root.mercPreferredSpacing = true;
assert.equal(step(360), 1);
assert.equal(spacing.apply(d, merc, t + 4, false), 0);
assert.equal(step(-315), 1);
assert.equal(step(314), 0);
assert.equal(step(390), 0);
assert.equal(step(440), 0);
for (const bad of [
  { 操控编号: 1 },
  { _name: "player" },
  { 是否为佣兵: false },
  { 攻击模式: "兵器" },
  { 射击中: true },
  { 主手射击中: true },
  { 副手射击中: true },
  { 副武器射击中: true },
  { 刚体: true },
  { man: { 换弹标签: true } },
  { hp: 245 },
  { _btFrame: t + 1000, _btCount: 2 },
  { 长枪属性: {} },
])
  assert.equal(step(360, {}, bad), 0);
assert.equal(step(360, { bndRightDist: 40 }), 0);
assert.equal(step(360, { standby: true }), 0);
assert.equal(step(360, { arbiter: { ...d.arbiter, getRetreatUrgency: () => 0.26 } }), 0);
AIEnvironment.getFocusTarget = () => "focus";
assert.equal(step(360), 0);
AIEnvironment.getFocusTarget = () => "无";
spacing.Mover.isDirectionWalkable = () => false;
assert.equal(step(360), 0);
spacing.Mover.isDirectionWalkable = () => true;
target.Z轴坐标 = 27;
assert.equal(step(360), 0);
target.Z轴坐标 = 2;
const auditSpacing = {
  spacingChecks: 0,
  spacingValid: 0,
  spacingX: 0,
  spacing: 0,
  spacingBlocks: { firing: 0, wall: 0, close: 0 },
};
const verifyStep = { _aiAudit: auditSpacing, _arenaCalibrationUnit: true };
assert.equal(step(360, {}, { ...verifyStep, 射击中: true }), 0);
assert.equal(step(360, { bndRightDist: 40 }, verifyStep), 0);
assert.equal(step(292, {}, verifyStep), 0);
assert.deepEqual(auditSpacing.spacingBlocks, { firing: 1, wall: 1, close: 1 });
assert.equal(auditSpacing.spacingValid, 3);

assert.equal(pref({ ...merc, 长枪属性: { aiRangeX: 170, aiRangeMinX: 60, aiPreferredX: 72 } }, 170), 0);
assert.equal(pref({ ...merc, 长枪属性: { aiRangeX: 170, aiRangeMinX: 60, aiPreferredX: 120 } }, 170), 120);
merc.长枪.value.weaponMode = "机枪";
assert.equal(pref(merc, 380), 0);
assert.equal(pref(merc, 600), 380);
assert.equal(weapon.contactRange(merc), 0);
assert.equal(step(445, { xrange: 600 }), 1);
assert.equal(step(400, { xrange: 600 }), 0);
assert.equal(step(445, { xrange: 600 }, { 长枪属性: {} }), 0);
merc.长枪.value.weaponMode = "喷火器";
assert.equal(pref(merc, 600), 0);
assert.equal(weapon.contactRange(merc), 380);
assert.deepEqual(calls, [
  [1, 0],
  [-1, 0],
  [1, 0],
]);
assert.match(hero, /_sampleFireGap\(self, t, frame\)/);
assert.match(hero, /_noFireTicks >= 3/);
console.log(
  "PASS: real EngageMovementStrategy.apply (quiet branch), XML, toggles, 2 modes, stale blackboard, no-field fallback, blind zone, NPC/manual, threat, wall and tolerance"
);
function install(src, names, values) {
  const box = vm.createContext(values);
  for (const name of names) {
    const i = src.indexOf("function " + name + "(");
    assert(i >= 0);
    vm.runInContext(asJs(src.slice(i, src.indexOf("\n    }", i) + 6)), box);
  }
  return box;
}
// 当前目标与更近的 12 个弱敌均在缓存里，远处强敌仍然参与危险判定。
for (const sign of [-1, 1]) {
  const primary = enemy(1000 + 380 * sign),
    strong = enemy(1000 + 240 * sign, 0, { hp满血值: 900 });
  const mass = Array.from({ length: 12 }, (_, i) => enemy(1000 + sign * (18 + i * 11)));
  load([primary, strong, ...mass]);
  assert(dash({ diff_x: sign * 380, target: primary }, actor));
  assert(!dash({ diff_x: -sign * 380, target: primary }, actor));
}

// Run the four other call sites too. Mock only their surrounding world, not their scan loops.
for (const sign of [-1, 1]) {
  const x = (dist) => 1000 + dist * sign;
  const pawn = { ...actor, hp: 500, man: {}, 攻击模式: "手枪", 状态: "手枪站立", 已学技能表: [] };
  const distant = Array.from({ length: 22 }, (_, i) => enemy(x(-900 - i * 18)));
  const offLine = Array.from({ length: 8 }, (_, i) => enemy(x(60 + i), 120));
  const one = enemy(x(135), 3);
  const two = enemy(x(190), 8);
  const incoming = enemy(x(270), 25, { 状态: "近战", 方向: sign > 0 ? "左" : "右" });
  const primary = enemy(x(495), 0);
  const grid = {
    self: pawn,
    target: primary,
    personality: {},
    zrange: 25,
    xrange: 600,
    y: 0,
    z: 0,
    absdiff_x: 495,
    diff_x: 495 * sign,
    bndUpDist: 145,
    bndDownDist: 125,
    standby: false,
  };
  const capture = [];
  const test = install(hero, ["_watchFront", "_checkTargetSwitch", "_crossLine"], {
    AIEnvironment,
    WeaponEvaluator: weapon,
    data: grid,
    UnitAIData: (r) => r,
    MovieClip: (r) => r,
    _lastFrontScan: -99,
    _frontName: null,
    _holdFront: 0,
    getTimer: () => 1000,
    _lastTargetCheckFrame: -99,
    _laneSource: null,
    _laneNext: -1,
    _laneRest: -1,
    _filterActiveThreat: () => false,
    _switchTarget: (u) => capture.push(u),
    _scoreTarget: (u) => (u === one ? 9 : 1),
    TargetCacheManager: {
      findNearestEnemy: () => null,
      findNearestEnemyWithFilter: () => null,
      findNearestLowHPEnemy: () => null,
    },
    Mover: { isDirectionWalkable: () => true },
    MovementResolver: { applyBoundaryAwareMovement: (g, u, dx, dz) => capture.push(dz) },
  });
  load([...distant, ...offLine, one, two, primary, incoming]);
  assert.equal(test._checkTargetSwitch(), true);
  assert.equal(capture.pop(), one);
  assert.equal(test._watchFront(pawn, 56), true);
  assert.equal(capture.pop(), one);
  assert.equal(test._crossLine(pawn, 56), true);
  assert.equal(test._laneSource, incoming);
  assert.equal(capture.pop(), -1);
  assert.equal(test._crossLine({ ...pawn, 是否为敌人: true }, 57), false);
  assert.equal(test._crossLine({ ...pawn, 操控编号: 0 }, 57), false);
  const near = enemy(x(400), -20),
    alt = enemy(x(360), 32);
  world.ally = { ...pawn, _name: "ally", 攻击目标: near._name };
  near._mercApproach = { name: "ally", frame: 40 };
  load([...distant, ...offLine, near, alt]);
  const choose = fn(beh, "_chooseApproach", {
    AIEnvironment,
    data: { xrange: 200, zrange: 25 },
    Mover: { isDirectionWalkable: () => true },
  });
  _root.控制目标 = pawn._name;
  assert.equal(choose(pawn, near, 1), near);
  _root.控制目标 = "player";
  assert.equal(choose(pawn, near, 1), alt);
}
console.log("PASS: screened strong target x2");
console.log(
  "PASS: mirror fixtures execute _watchFront, _crossLine, _chooseApproach and _checkTargetSwitch with off-line clutter"
);

// 直接执行生产承伤判断和撤退分支。使用同一个合成缓存，主角和同伴状态不落盘。
const incoming = read(unit + "combat/IncomingFire");
let critChecks = 0;
const critSource = read("component/Damage/CritResolver").replaceAll(":Function", "");
const rateProbe = install(critSource, ["makeRateCrit", "rateUpperBound"], {
  _rateOrigin: {},
  _root: { 成功率() { critChecks++; return true; } },
  _global: {
    ASSetPropFlags(f, names, flag) {
      assert.equal(flag, 7);
      for (const name of names) Object.defineProperty(f, name, {writable:false, configurable:false, enumerable:false});
    },
  },
});
const threatSrc = read(unit + "combat/ThreatAssessor");
const srcActor = fs
  .readFileSync(path.join(__dirname, "../scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as"), "utf8")
  .replaceAll("\r", "");
const flagsSrc = read("merc/ArenaSkillCache");
const cost = read("component/StatHandler/DamageResistanceHandler");
const impactSrc = read("component/StatHandler/ImpactHandler");
const force = Number(impactSrc.match(/IMPACT_COEFFICIENT:Number\s*=\s*(\d+)/)[1]);
const damage = install(cost, ["defenseDamageRatio"], {});
const src = threatSrc.replaceAll(":IncomingFire", "");
const radar = install(
  env,
  ["controlsHumanoid", "mayAssessFire", "isAutonomousMercenary", "isPaused", "isFireTrial"],
  { _root }
);
radar.isShooting = isShooting;
radar.getAILogLevel = () => 0;
const realCtx = read(unit + "core/AIContext").replace(/:(ActionExecutor|StanceManager)\b/g, "");
const ret = read(unit + "combat/strategies/RetreatMovementStrategy");
_root.gameworld = world;
world._arenaCalibrationStage = true;
world._arenaRound = { open: true };
const opp = enemy(1300, 0, { 是否为敌人: false, _name: "player", 等级: 30 });
_root.控制目标 = opp._name;
function pulse(arm, bullet, amount = 3, options = {}) {
  const human = {
    _name: "opponent",
    unitAI: { type: "Hero" },
    _parent: world,
    hp: 1000,
    hp满血值: 1000,
    是否为敌人: true,
    等级: 60,
    操控编号: -1,
    _btShooter: opp,
    防御力: 300,
    韧性上限: 500,
    impactStaggerBoundary: 100,
    remainingImpactForce: 0,
    _arenaCalibrationUnit: true,
    _arenaRound: world._arenaRound,
    _aiAudit: { arm },
    ...options,
  };
  const fire = install(incoming, ["IncomingFire", "sample", "assess", "clear", "withinBudget"], {
    CritResolver: rateProbe,
    AIEnvironment: radar,
    DamageResistanceHandler: damage,
    ImpactHandler: { IMPACT_COEFFICIENT: force },
    _hazardThrough: -1,
    _horizon: 0,
    _cautious: false,
    frame: -1,
    count: 0,
    capacity: Number(incoming.match(/capacity:Number\s*=\s*(\d+)/)[1]),
    reported: -1,
    consumed: -1,
    useBudget: false,
    useResponse: false,
  });
  fire.IncomingFire(human);
  human._aiIncoming = fire;
  const p = { 勇气: 0.05, 反应: 0.76, dodgeReactWindow: 38, coveringFireGap: 4 };
  const mgr = { getEnemyCountInRange: () => 0, getEnemyCount: () => 1 };
  const th = install(src, ["updateRetreatUrgency", "updateSpatialAwareness", "budgetWarning"], {
    AIEnvironment: radar,
    TargetCacheManager: mgr,
    p,
    _lastEncirclementFrame: -999,
    _recentLoss: 0,
    _lossFrame: -1,
    _retreatUrgency: 0,
    _prevHpRatio: NaN,
    _lastWarningFrame: -999,
    _warningSamples: 0,
    _denseWarningSamples: 0,
    _encirclement: 0,
    _nearbyCount: 0,
  });
  const exec = {
    getCurrentBodyType: () => null,
    isBodyCommitted: () => false,
    isAnimLocked: () => false,
    getConsecutiveAttacks: () => 0,
    getInputSemantic: () => null,
    getLockSource: () => null,
  };
  const stance = { getCurrentStance: () => null, getTacticalBias: () => null };
  const snap = {
    self: human,
    hp: human.hp,
    hpMax: human.hp满血值,
    target: opp,
    personality: p,
    targetHP: 1000,
    targetShooting: true,
    absdiff_x: 300,
    absdiff_z: 0,
    bndCorner: 0,
    bndLeftDist: 400,
    bndRightDist: 500,
    xrange: 600,
    zrange: 25,
    arbiter: {
      getRepositionDir: () => 1,
      getRetreatUrgency: () => th._retreatUrgency,
      getAmmoRatio: () => 1,
      getExecutor: () => exec,
    },
  };
  const ctx = install(realCtx, ["build"], { AIEnvironment: radar });
  const cover = install(ret, ["_evaluateCoveringFire"], {
    AIEnvironment: radar,
    _retZSep: 0,
    _retreatFireCounter: 3,
  });
  radar.isAIDebug = () => false;
  radar.getTimerMs = () => 0;
  const results = [];
  for (const frame of [4, 8, 12, 16, 20, 24, 28, 32]) {
    radar.getFrame = () => frame;
    human._btFrame = snap.btFrame = frame;
    human._btCount = snap.btCount = amount;
    human._btDirX = snap.btDirX = amount;
    human._btMinETA = snap.btMinETA = 4;
    if (radar.mayAssessFire(human))
      for (let i = 1; i <= Math.min(amount, fire.capacity); i++) {
        human._btCount = i;
        fire.sample(human, i === amount ? bullet : tiny, opp, 4, frame, false, 25);
      }
    human._btCount = amount;
    th.updateRetreatUrgency(snap, frame);
    th.updateSpatialAwareness(snap, frame, opp);
    ctx.build(snap, "engage", exec, stance, -999, p, th._retreatUrgency, 0, 0, 0, 0);
    cover._retreatFireCounter = 3;
    results.push([
      th._retreatUrgency,
      ctx.softFire,
      ctx.underFire,
      ctx.rawBulletCount,
      cover._evaluateCoveringFire(snap, human),
      ctx.targetThreat,
    ]);
  }
  return results;
}
const tiny = Object.freeze({ 击倒率: 10, 子弹威力: 3, 伤害类型: "物理" });
const ab = pulse("full", tiny),
  original = pulse("legacy", tiny);
for (const arm of ["full", "respond", "legacy", "budget", "spacing", "snapshot"]) {
  assert.deepEqual(pulse(arm, tiny, 3, { _arenaCalibrationUnit: false }), pulse("budget", tiny));
}
assert.deepEqual(pulse("spacing", tiny), pulse("budget", tiny));
assert(original[2][0] > 0.465 && original.every((r) => !r[1] && r[2] && !r[4]));
assert(ab.every((r) => r[0] <= 0.21 && r[1] && !r[2] && r[3] === 3 && r[4]));
assert(pulse("budget", tiny).every((r) => r[0] <= 0.21 && !r[1]));
assert(pulse("respond", tiny)[0][4]);
{
  const rate = rateProbe.makeRateCrit(10, 1.5);
  assert.equal(rateProbe.rateUpperBound(rate), 1.5);
  assert.deepEqual(Object.keys(rate), []);
  const seen = (crit, power, actor = {}) => pulse("full", { ...tiny, 子弹威力: power, 击倒率: 80, 暴击: crit }, 1, actor);
  assert(seen(rate, 10).every((v)=>v[1]));
  assert(seen(rate, 14).every((v)=>!v[1]));
  assert(seen(rate, 10, { shield: {isEmpty:()=>false} }).every((v)=>!v[1]));
  assert(seen(rate, 10, { shield: {isEmpty:()=>true} }).every((v)=>v[1]));
  assert(seen(rateProbe.makeRateCrit(5, 2), 1).every((v)=>!v[1]));
  assert(seen(Object.assign(function() { throw Error("must not roll"); }, {__cf7RateBound:1.5}), 1).every((v)=>!v[1]));
  assert(seen(rate, 209, {hp:9088,hp满血值:9088,防御力:3096}).every((v)=>v[1]));
  assert(seen(rate, 2622, {hp:7263,hp满血值:7263,防御力:3281}).every((v)=>!v[1]));
  assert.equal(critChecks, 0);
  assert.equal(rate({}), 1.5);
  assert.equal(critChecks, 1);
  console.log("PASS: bounded rate estimate, shield and unknown vetoes, attack resolution remains the sole roller");
}
for (const extra of [
  { 击倒率: 0 },
  { 击倒率: NaN },
  { 子弹威力: 300 },
  { 固伤: 10 },
  { 百分比伤害: 2 },
  { 击溃: 0.05 },
  { 斩杀: 0.3 },
  { lockShooterAttributes: true },
  { __huofengFinalPower: true },
  { 伤害类型: "真伤" },
  {
    暴击: () => {
      throw Error("prediction called crit");
    },
  },
  {
    命中前伤害参数函数: () => {
      throw Error("prediction callback");
    },
  },
  { hitBehavior: { type: "shieldBreaker" } },
  { 霰弹值: 6 },
  { 子弹威力: NaN },
  { 毒: 6 },
  { 淬毒: 3 },
  { nanoToxic: 4 },
  { 垂直击退速度: -5 },
  {
    击中时触发函数: () => {
      throw Error("prediction hit hook");
    },
  },
]) {
  const danger = Object.freeze({ ...tiny, ...extra });
  assert.deepEqual(pulse("full", danger), original);
}
for (const options of [
  { hp: 550 },
  { remainingImpactForce: 75 },
  { NPC: true },
  { unitAI: { type: "Enemy" } },
  { 操控编号: 0 },
  { _name: "player" },
]) {
  assert.deepEqual(pulse("full", tiny, 3, options), pulse("legacy", tiny, 3, options));
}
assert.deepEqual(pulse("full", tiny, 33), pulse("legacy", tiny, 33));
assert.deepEqual(pulse("full", tiny, 23), pulse("legacy", tiny, 23));
assert(
  pulse("full", tiny, 23, { hp: 10000, hp满血值: 10000, impactStaggerBoundary: 5000, 韧性上限: 5000 }).every(
    (r) => r[1]
  )
);
assert(pulse("full", tiny, 3, { 硬直中: true }).every((r) => r[1]));
assert(pulse("full", tiny, 3, { 硬直中: true, 状态: "被击" }).every((r) => !r[1]));
const firingOnly = pulse("full", tiny, 0);
assert(firingOnly.every(r => r[5] === true), "same-line target fire remains visible with no incoming bullets");
assert(firingOnly.every(r => r[2] === false), "target fire alone does not request an emergency dodge");
const defs = install(flagsSrc, ["definitionKey", "copyForUnit"], { length: (s) => s.length });
const storyRoot = { 主角函数: {}, 技能缓存: {}, gameworld: {}, 控制目标: "player" };
const story = install(read(unit + "behavior/StoryHumanoidBehavior"),
  ["isStoryEnemy", "usesProbability", "presetKey", "chance", "retreatExpired"], { _root: storyRoot });
const live = vm.createContext({
  _root: storyRoot,
  org: { flashNight: { arki: { merc: { ArenaSkillCache: defs },
    unit: { UnitAI: { behavior: { StoryHumanoidBehavior: story } } } } } },
});
for (const [a, b] of [
  ["var 技能点数查找表:Array", "//用于实现可控的伪随机生成"],
  ["var 人形怪技能表 = new Array();", "// 两个挂接入口共享"],
]) {
  const i = srcActor.indexOf(a),
    j = srcActor.indexOf(b, i);
  assert(i >= 0 && j > i);
  vm.runInContext(asJs(srcActor.slice(i, j)), live);
}
const spawn = (gear, tech) => {
  const u = { 名字: "same", 等级: 60, personality: { 技术: tech }, ...gear };
  live._root.主角函数.初始化可用技能.call(u);
  return u.已学技能表;
};
const u1 = spawn({ 刀: true }, 0.11);
u1[0].上次使用时间 = 7001;
const u2 = spawn({ 刀: true }, 0.11);
assert(u1.length > 0 && u1[0] !== u2[0] && Number.isNaN(u2[0].上次使用时间));
spawn({ 刀: true }, 0.12);
spawn({ 手枪: true }, 0.11);
assert.equal(Object.keys(live._root.技能缓存).length, 3);
// 旧帧脚本和七人概率分支共享同一次用包判定。对照旧式有效血量与宿主的 HP 消耗接口。
{
  const rolls = [], uses = [], messages = [];
  let win = true, safe = false;
  const foe = { hp: 50, 防御力: 300 };
  const api = {
    resolveUnit: name => name === "player" ? foe : null, isAreaSafe: () => safe,
    useHealPack: name => uses.push(name), toast: text => messages.push(text),
    getFrame: () => 999,
  };
  const pack = install(read(unit + "combat/HealExecutor"), ["consume", "tryLegacyHeal", "evaluateHealNeed"], {
    _root: { 成功率(n) { rolls.push(n); return win; } }, AIEnvironment: api, p: { healEagerness: 0.5 },
    DamageResistanceHandler: { defenseDamageRatio: fn(cost, "defenseDamageRatio") },
  });
  const u = { _name: "wen", 名字: "文天", 血包数量: 3, 血包使用间隔: 240, 上次使用血包时间: 100,
    血包恢复比例: 33, hp: 50, hp满血值: 100, 防御力: 0, 攻击目标: "player" };
  pack.tryLegacyHeal(u, 340);
  assert.equal(rolls.length, 0);
  win = false;
  pack.tryLegacyHeal(u, 341);
  assert(Math.abs(rolls[0] - 63.78) < 1e-6);
  assert.equal(u.上次使用血包时间, 100);
  u.攻击目标 = "无";
  pack.tryLegacyHeal(u, 350);
  assert(Math.abs(rolls[1] - 5.658) < 1e-6);
  win = true;
  pack.tryLegacyHeal(u, 351);
  pack.tryLegacyHeal(u, 352);
  assert.deepEqual(uses, ["wen"]);
  assert.equal(u.血包数量, 2);
  assert.equal(u.上次使用血包时间, 351);
  assert.equal(messages[0], "文天[50/100] 紧急治疗后还剩[2]个治疗包");
  // 原有人格分支仍按技能锁与原来的治疗评分决定。
  u.状态 = "技能";
  pack.evaluateHealNeed({ self: u });
  u.状态 = "兵器站立";
  pack.evaluateHealNeed({ self: u });
  assert.equal(uses.length, 1);
  u.hp = 19;
  pack.evaluateHealNeed({ self: u });
  assert.equal(uses.length, 2);
  assert.equal(u.血包数量, 1);
  assert.equal(u.上次使用血包时间, 999);
  console.log("PASS: legacy medkit chance, defense, cooldown, single consumption and independent Hero policy");
}
// 枚举真实目录及所有受保护的入口，独立于同名和素材。
const registry = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../data/units/units.json"), "utf8"));
const storyUnits = registry.filter(u => u.spritename.startsWith("主角-"));
const sceneActor = row => ({ 单位键: row.key, 单位编号: row.id, 名字: row.name, _stageHumanoidKey: row.key,
  _parent: storyRoot.gameworld, _name: "stageEnemy", 是否为敌人: true, 操控编号: -1, 等级: 30, hp: 12, 刀: row.data.melee });
assert.deepEqual(storyUnits.map(sceneActor).filter(story.usesProbability).map(u => u.单位编号), [271,295,303,305,306,307,349]);
// Story enemies only. Exercise the actual think/select methods with fixed timing and decision branches.
{
  function simulate(dx, dz, pick) {
    const hero = { _name: "opponent", _x: dx, Z轴坐标: dz, hp: 100, 是否为敌人: false, _parent: storyRoot.gameworld };
    const u = { ...sceneActor(registry.find(a => a.id === 307)), 思考标签: true, 状态: "兵器跑", 攻击模式: "兵器",
      hp满血值: 100, 方向改变() {}, dispatcher: { publish(e, self, target) { self.攻击目标 = target ? target._name : "无"; } } };
    const checks = [], choices = [], searches = [];
    let frame, paused = false;
    const data = { self: u, updateSelf() {}, updateTarget() { this.absdiff_x = this.diff_x = hero._x; this.absdiff_z = this.diff_z = hero.Z轴坐标; } };
    const cpu = install(read(unit + "behavior/StoryHumanoidBehavior"),
      ["isStoryEnemy", "usesProbability", "selectTarget", "chance", "think", "sleep_enter"], {
        data, _root: storyRoot, MovieClip: x => x, nextAttack: -1, nextChase: -1, chaseReview: false, reconsider: true, resumeDecision: false,
        AIEnvironment: { getFrame: () => frame, isAreaSafe: () => false, isPaused: () => paused },
        TargetCacheManager: { findValidEnemyForAI() { searches.push(frame); return hero.hp > 0 ? hero : null; } },
        MovementResolver: { clearInput(x) { x.动作A = x.动作B = false; }, applyBoundaryAwareMovement() {} },
        rng: { randomInteger: (a, b) => b === 4 ? pick(frame) : b, successRate: () => false },
        chooseWeapon() { choices.push(frame); }, HealExecutor: { tryLegacyHeal() { checks.push(frame); } }
      });
    return { u, hero, checks, choices, searches, cpu, data, step(f) { frame = f; cpu.think(); },
      sleep(pause) { paused = pause; u.思考标签 = pause ? true : null; cpu.sleep_enter(); paused = false; u.思考标签 = true; } };
  }
  for (const [dx, dz] of [[320, 0], [100, 55]]) {
    const chase = simulate(dx, dz, () => 0);
    for (let f = 0; f <= 400; f += 4) chase.step(f);
    assert.deepEqual(chase.checks, Array.from({ length: 41 }, (_, i) => Math.ceil(i * 10 / 4) * 4));
    assert.deepEqual(chase.choices, chase.checks);
    assert.deepEqual(chase.searches, chase.checks);
    chase.hero._x = 70; chase.hero.Z轴坐标 = 0;
    chase.step(404); assert(chase.u.动作A);
    const quiet = simulate(dx, dz, () => 4);
    for (let f = 0; f <= 400; f += 4) quiet.step(f);
    assert.deepEqual(quiet.checks, [0]);
    quiet.step(900); assert.equal(quiet.cpu.nextChase, 906);
  }
  const x = simulate(100, 0, f => f === 0 ? 0 : 4);
  x.step(0); x.u.状态 = "兵器攻击";
  for (let f = 4; f <= 244; f += 4) x.step(f);
  assert(x.cpu.reconsider); assert.deepEqual(x.searches, [0]);
  x.u.状态 = "兵器站立"; x.step(248); x.step(252);
  x.sleep(true); x.step(256);
  assert.deepEqual(x.checks, [0, 248]);
  x.sleep(false); x.step(264); x.step(268);
  x.hero.hp = 0; x.step(272); assert.equal(x.data.target, null);
  x.hero.hp = 100; x.step(276); x.step(280);
  x.u.状态 = "技能"; x.step(284); x.hero.hp = 0;
  x.u.状态 = "兵器站立"; x.step(288);
  x.hero.hp = 100; x.step(292); x.step(296);
  assert.deepEqual(x.checks, [0, 248, 264, 276, 292]);
  assert.deepEqual(x.checks, x.choices);
  console.log("PASS: story pursuit X/Z, attack entry, combo, wake, pause and recontact coalescing");
}
const missingCannonData = fn(read(unit + "behavior/StoryHumanoidBehavior"), "missingCannonData");
const cannonActor = row => ({ ...sceneActor(row), 长枪: row.data.primary });
const wen = cannonActor(registry.find(u => u.id === 295));
assert.deepEqual(storyUnits.map(cannonActor).filter(missingCannonData).map(u => u.单位编号), [295]);
const magazine = { ...wen, 长枪属性数组: { 14: [99] }, 长枪射击次数: { [wen.长枪]: 0 } };
assert(!missingCannonData(magazine));
assert(missingCannonData({ ...magazine, 长枪射击次数: 0 }));
assert(missingCannonData({ ...magazine, 长枪属性数组: [] }));
assert(!missingCannonData({ ...wen, 刀: null }));
assert(!missingCannonData({ ...wen, _stageHumanoidKey: undefined }));
assert(!missingCannonData({ ...wen, 单位键: "彩蛋.文天.密林友军" }));
// 从旧控制块入口执行到行走调用，防止文天的连招在第 1 帧被复位。
const walkSource = fs.readFileSync(path.join(__dirname, "../scripts/逻辑/单位函数/单位函数_lsy_主角行走状态机.as"), "utf8");
const walkStart = walkSource.indexOf("function()", walkSource.indexOf("_root.主角函数.拳刀行走状态机 ="));
const walkEnd = walkSource.indexOf("self.行走();", walkStart);
assert(walkStart > 0 && walkEnd > walkStart);
const walkTick = vm.runInContext("(" + walkSource.slice(walkStart, walkEnd).replace(":MovieClip", "") + "self.行走(); })", live);
function countsWalk(overrides) {
  let count = 0;
  walkTick.call({ _parent: { ...wen, man: {}, 状态: "兵器攻击", 行走() { count++; }, ...overrides } });
  return count;
}
assert.equal(countsWalk({}), 0);
for (const other of [{ 状态: "兵器站立" }, { 状态: "兵器跑" }, { 操控编号: 0 }, { 是否为敌人: false },
  { 单位键: "彩蛋.文天.密林友军" }, { _stageHumanoidKey: undefined }, { _arenaContext: {} }, sceneActor(registry.find(u => u.id === 305))]) {
  assert.equal(countsWalk(other), 1);
}
// 运行真实拳刀入口到新普攻分派前。忙时连段不走这个入口，收招空档须等四帧时间轮。
{
  const hookEnd = walkSource.indexOf("if (org.flashNight.arki.unit.Action.Huofeng.HuofengRules.profileActive(self))", walkStart);
  assert(hookEnd > walkEnd);
  const route = vm.runInContext("(" + walkSource.slice(walkStart,hookEnd).replace(":MovieClip","") + "return true; } return false; })", live);
  const actor = sceneActor(registry.find(u => u.id === 307));
  let walks = 0;
  const latch = install(read(unit+"behavior/StoryHumanoidBehavior"), ["holdBladeRestart"],
    {data:{self:actor},resumeDecision:true,AIEnvironment:{getFrame:()=>1277}});
  const step = patch => route.call({_parent:{...actor,兵种:"主角-男",状态:"兵器站立",攻击模式:"兵器",
    动作A:true,man:{},按键控制攻击模式(){},行走(){walks++;},unitAI:{stateMachine:latch},...patch}});
  for(const row of registry.filter(r => [305,306,307].includes(r.id))) assert.equal(step(sceneActor(row)),undefined);
  assert.equal(walks,3);
  for(const exempt of [{操控编号:0},{是否为敌人:false},{_arenaContext:{}},{NPC:true},{兵种:"主角-文天"},
      {状态:"兵器攻击"},{状态:"空手站立"},{单位编号:308},{_stageHumanoidKey:undefined}]) assert.equal(step(exempt),true);
  actor.__storyHealProbe={};
  assert.equal(step({}),undefined);
  assert.equal(actor.__storyHealProbe.heldSince,1277);
  latch.resumeDecision=false;
  assert.equal(step({}),true);
  console.log("PASS: old blade input waits for action review only at story sword movement entry");
}
const example = sceneActor(registry.find(u => u.id === 271));
for (const blocked of [{ 是否为敌人: false }, { _stageHumanoidKey: undefined }, { _stageHumanoidKey: "other" },
  { 单位编号: 391 }, { NPC: true }, { 操控编号: 0 }, { _name: "player" }, { unitAIType: "None" },
  { unitAIType: "Hero" }, { 是否为佣兵: true }, { 佣兵数据: {} }, { __mercArenaOpponent: true },
  { _arenaRound: {} }, { _arenaCalibrationUnit: true }, { _arenaContext: {} }, { _parent: {} }]) {
  const u = { ...example, ...blocked };
  assert(!story.usesProbability(u) && story.presetKey(u) == null);
}
assert(!story.usesProbability({ ...example, _stageHumanoidKey: "", 单位键: undefined }));
assert.equal(story.presetKey({ ...example, 等级: 50 }), null);
assert.equal(story.chance(30, 50, true), 100);
assert.equal(story.chance(30, 100, true), 60);
assert.equal(story.chance(30, 100, false), 20);
assert(!story.retreatExpired(example, 120, 119) && story.retreatExpired(example, 120, 120));
assert(!story.retreatExpired({ ...example, 是否为佣兵: true }, 120, 2000));
const presetLines = srcActor.split("\n").filter(l => l.startsWith('_root.技能缓存["尾上世莉架_'));
assert.equal(presetLines.length, 18);
vm.runInContext(presetLines.join("\n"), live);
for (const level of [30, 40]) {
  const first = spawn({ ...example, 等级: level }, 0);
  assert.equal(first.length, 8);
  assert.equal(first[7].技能名, "拔刀术");
  first[0].上次使用时间 = 200;
  const next = spawn({ ...example, 等级: level }, 0);
  assert(Number.isNaN(next[0].上次使用时间) && next[0] !== first[0]);
  assert.notDeepEqual(spawn({ ...example, 等级: level, 是否为敌人: false }, 0).map(s => s.技能名),
    first.map(s => s.技能名));
}
console.log("PASS: story identity routing across " + storyUnits.length + " humanoids, two preset levels, independent cooldowns");

console.log(
  "PASS: unmarked Hero, four pressure arms, cover fire, stale/unknown/control vetoes, cooldown isolation"
);

const trialSource = read("merc/HumanoidTrial");
const trial = install(trialSource, ["prepare", "drive", "recordWarning"], { AIEnvironment: radar });
radar.getFrame = () => 86;
const unauthorized = { 名字: "普通", aiPressureArm: "raw", aiPressureInput: "hold" };
assert(!trial.prepare(unauthorized, "兵种26") && !unauthorized._aiAudit);
const challenge = { 名字: "B", aiPressureRole: "opponent", aiPressureInput: "idle", aiPressureArm: "full" };
assert(trial.prepare(challenge, "兵种278"));
assert(!challenge.__mercArenaOpponent && !challenge._aiAudit.merc && challenge._aiAudit.driver === "auto");
const idleActor = {
  名字: "T",
  aiPressureRole: "opponent",
  aiPressureInput: "idle",
  aiPressureArm: "legacy",
  _arenaCalibrationUnit: true,
  _parent: world,
  _arenaRound: world._arenaRound,
  unitAI: { type: "Hero" },
  操控编号: -1,
  _name: "T",
  hp: 1000,
  是否为敌人: false,
  动作A: true,
};
assert(trial.prepare(idleActor, "兵种26"));
assert(trial.drive(idleActor) && !idleActor.动作A);
idleActor.动作A = true;
world._arenaRound.open = false;
assert(!trial.drive(idleActor) && idleActor.动作A);
world._arenaRound.open = true;
idleActor._aiIncoming = { peakRaw: 6, projected: 3, maxHit: 2, impact: 4 };
Object.assign(idleActor, { remainingImpactForce: 6, impactStaggerBoundary: 100, 韧性上限: 180 });
trial.recordWarning(
  {
    self: idleActor,
    hp: 1000,
    hpMax: 1000,
    btCount: 2,
    softFireFrame: 90,
    personality: { 勇气: 0.5, retreatEnterThreshold: 0.6 },
  },
  90,
  "light",
  4,
  0.01,
  0.4,
  0.3,
  0.01
);
const recProbe = idleActor._aiAudit;
assert.equal(recProbe.avoidedCrossings, 1);
assert.deepEqual(
  [...recProbe.scans[0]],
  [4, 2, 400, 1000000, 10000, 2000, 3000, 100000, 400000, 300000, 10000, 600000, 1, 500000]
);
console.log("PASS: trial input isolation, wake-up authority and recorded risk thresholds");

const actualSpacing = fn(env, "preferredSpacingEnabled", { _root, isFireTrial: () => true });
_root.mercPreferredSpacing = true;
assert(!actualSpacing({ _aiAudit: { arm: "budget" } }));
_root.mercPreferredSpacing = false;
assert(actualSpacing({ _aiAudit: { arm: "spacing" } }));

for (const arm of ["snapshot", "budget", "full"]) {
  const f = install(incoming, ["IncomingFire", "sample", "assess", "clear", "withinBudget"], {
    CritResolver: rateProbe,
    AIEnvironment: radar,
    DamageResistanceHandler: damage,
    ImpactHandler: { IMPACT_COEFFICIENT: force },
    frame: -1,
    count: 0,
    reported: -1,
    consumed: -1,
    capacity: 32,
    useBudget: false,
    useResponse: false,
  });
  const u = {
    _arenaCalibrationUnit: true,
    _aiAudit: { arm },
    _arenaRound: world._arenaRound,
    _parent: world,
    hp: 1000,
    是否为敌人: true,
    _btShooter: opp,
    _btCount: 1,
    防御力: 300,
    韧性上限: 500,
    impactStaggerBoundary: 100,
    remainingImpactForce: 0,
  };
  f.IncomingFire(u);
  const data = { self: u, target: opp, hp: 1000, hpMax: 1000, btDirX: 1, btCount: 1 };
  const sample = (b, stamp) => {
    u._btFrame = data.btFrame = stamp;
    f.sample(u, b, opp, 4, stamp, false, 25);
  };
  sample({ ...tiny, nanoToxic: 1 }, 20);
  sample(tiny, 24);
  assert.equal(f.assess(data, 24, opp, 0, 0, 0), arm === "snapshot" ? "light" : "recentHazard");
  sample(tiny, 46);
  assert.equal(f.assess(data, 46, opp, 0, 0, 0), "light");
  sample({ ...tiny, 击倒率: 0 }, 52);
  sample(tiny, 1);
  assert.equal(f.assess(data, 1, opp, 0, 0, 0), "light");
}
console.log("PASS: alternating danger, calibration-only snapshot arm and frame reset");

// 只改显式标定对照，不给普通角色增加绕开动作锁或玩家命令的入口。
{
  let open = true,
    blocked = false,
    priority = false,
    focus = "";
  const motion = install(trialSource, ["prepare", "steer", "recordMove"], {
    AIEnvironment: { ...radar, getFocusTarget: () => focus },
    Mover: { isDirectionWalkable: () => !blocked },
  });
  const opp = enemy(900, 202);
  const test = (sign, stage, policy, gap, phase, axisX, axisZ, extra = {}, over = {}) => {
    const u = {
      ...idleActor,
      aiPressureArm: "budget",
      aiPressureInput: "auto",
      aiMotionPolicy: policy,
      aiMotionStage: stage,
      _x: opp._x - (150 + gap) * sign,
      Z轴坐标: 200,
      _btFrame: 85,
      _aiLightScan: 85,
      _aiLightTick: 86,
      _btShooter: opp,
      _btCount: 4,
      _arenaCalibrationUnit: open,
      攻击模式: "兵器",
      动作A: false,
      动作B: false,
      man: {},
      ...extra,
    };
    assert(motion.prepare(u, "兵种26"));
    const d = {
      self: u,
      target: opp,
      diff_x: sign * (150 + gap),
      diff_z: 2,
      absdiff_x: 150 + gap,
      absdiff_z: 2,
      xrange: 150,
      zrange: 25,
      bndLeftDist: 240,
      bndRightDist: 240,
      bndUpDist: 160,
      bndDownDist: 180,
      arbiter: {
        getRepositionDir: () => -1,
        getExecutor: () => ({ isAnimLocked: () => false, isBodyCommitted: () => priority }),
      },
      ...over,
    };
    const p = motion.steer(d, axisX, axisZ, phase);
    motion.recordMove(u, d, u._aiAudit);
    return { d, p, m: u._aiAudit.motion };
  };
  for (const sign of [-1, 1]) {
    for (const policy of ["watch", "press", "side", "back"]) {
      const advance = (gap = 325, extra = {}, over = {}) =>
        test(sign, "approach", policy, gap, 1, sign, 0, extra, over);
      const { d, p, m } = advance();
      assert.equal(p.x, policy === "side" ? 0 : policy === "back" ? -sign : sign);
      assert.equal(p.z, policy === "watch" ? 0 : -1);
      assert.equal(m.trials, 1);
      assert.equal(m.changes, Number(policy !== "watch"));
      assert.equal(m.rows[0].length, 19);
      assert.equal(m.rows[0][2], 1);
      assert(m.rows[0][4] & 128);
      assert.equal(!!(m.rows[0][4] & 256), policy !== "watch");
      assert(!motion.steer(d, sign, 0, 1).trial);
      assert(!advance(96).p.trial);
      assert(test(sign, "entry", policy, 96, 1, sign, 0).p.trial);
      assert(!test(sign, "entry", policy, 0, 1, sign, 0).p.trial);
      assert(!test(sign, "entry", policy, 97, 1, sign, 0).p.trial);
      assert(!test(sign, "approach", policy, 180, 1, sign, -1).p.trial);
      assert(!test(sign, "evade", policy, 85, 3, -sign, 0).p.trial);
      for (const origin of [2, 3]) {
        const evade = test(sign, "evade", policy, 120, origin, -sign, 1);
        assert(evade.p.trial && evade.p.z === 1);
        assert.equal(evade.p.x, policy === "side" ? 0 : policy === "press" ? sign : -sign);
        const close = test(sign, "evade", policy, -10, origin, -sign, -1);
        assert.equal(close.p.x, policy === "side" || policy === "press" ? 0 : -sign);
        assert.equal(close.p.z, -1);
        assert(!test(sign, "evade", policy, -10, origin, sign, 1).p.trial);
      }
      for (const extra of [
        { _aiLightTick: 85 },
        { _aiLightScan: 84 },
        { _btShooter: null },
        { 攻击模式: "长枪" },
        { 操控编号: 1 },
        { NPC: true },
        { 射击中: true },
        { 动作A: true },
        { _pureMoveUntilFrame: 87 },
        { _arenaRound: {} },
        { 状态: "技能" },
        { 浮空: true },
      ]) {
        assert(!advance(190, extra).p.trial);
      }
      for (const extra of [{ bndUpDist: 28 }, { bndRightDist: 80 }, { _unstuckUntilFrame: 105 }, { xrange: 0 }]) {
        assert(!advance(190, {}, extra).p.trial);
      }
      open = false;
      assert(!advance().p.trial);
      open = true;
      priority = true;
      assert(!advance().p.trial);
      priority = false;
      blocked = true;
      assert(!advance().p.trial);
      blocked = false;
      focus = "forced";
      assert(!advance().p.trial);
      focus = "";
    }
  }
  console.log("PASS: trial-only motion, contact retention, single approach step, mirrored inputs and vetoes");
}

// 同一组时序和发招上限。只替换坐标、边界、技能冷却和上游仲裁输入。
{
  const s = read(unit + "combat/strategies/SkillCandidateStrategy").replaceAll(":AIContext", "");
  const skills = install(s, ["_openX", "openingReach"], {
    CHASE_MAX_X: 380,
    AIEnvironment: { canOfferSkill: fn(env, "canOfferSkill", {}) },
  });
  const candidate = (name, range = 400, extra = {}) => ({
    技能名: name,
    距离min: 20,
    距离max: range,
    消耗: 5,
    冷却: 4,
    上次使用时间: NaN,
    ...extra,
  });
  const options = {
    underFire: false,
    nowMs: 20001,
    self: { mp: 20, 已学技能表: [candidate("能量盾"), candidate("瞬步斩", 250), candidate("气动波")] },
  };
  const opening = () => skills.openingReach(options, 90);
  assert.equal(opening(), 380);
  options.self.已学技能表[2].上次使用时间 = 16001;
  assert.equal(opening(), 250);
  options.self.已学技能表[1].消耗 = 25;
  options.self.已学技能表.push(candidate("拔刀术"));
  assert.equal(opening(), 235);
  options.underFire = true;
  assert.equal(opening(), 90);
  options.nowMs++;
  assert.equal(opening(), 380);
  options.self.已学技能表 = [candidate("气动波", 180, { _type: "trigger" })];
  assert.equal(opening(), 90);
  const src = read(unit + "combat/strategies/ApproachLaneStrategy");
  const angleOK = install(incoming, ["allowsAngle"], {
    _hazardThrough: 0,
    _horizon: 25,
    reason: null,
    frame: 118,
    lightAt: 119,
  });
  const t = enemy(1200, 180, { 攻击模式: "双枪" });
  const a = { btCount: 1, btFrame: 118, target: t, self: { _btFrame: 118, _btShooter: t } };
  assert(angleOK.allowsAngle(a, 119));
  angleOK._hazardThrough = 120;
  assert(!angleOK.allowsAngle(a, 119));
  angleOK.reason = "control";
  assert(!angleOK.allowsAngle(a, 125));
  angleOK.reason = null;
  assert(angleOK.allowsAngle(a, 125));
  angleOK.lightAt = -1;
  angleOK._hazardThrough = -1;
  assert(!angleOK.allowsAngle(a, 119));
  const policy = fn(env, "approachPolicy", {
    isFireTrial: radar.isFireTrial,
    controlsHumanoid: radar.controlsHumanoid,
  });
  let blocked = false,
    focus = "";
  let teammates = [],
    partnerQueries = 0;
  const path = () =>
    install(src, ["reset", "choose", "_release", "_linedShooter", "_keepTeamLine"], {
      TargetCacheManager: {
        findNearestAllyWithFilter: (u, f, match, n, cap) => {
          assert.equal(f, 1);
          assert.equal(n, 12);
          assert.equal(cap, 240);
          partnerQueries++;
          return teammates.find((a) => match(a, u, 0));
        },
      },
      AIEnvironment: { ...radar, getFocusTarget: () => focus },
      Mover: { isDirectionWalkable: () => !blocked },
      phase: 0,
      reach: 0,
      band: 0,
      returnAt: 0,
      stepX: 0,
      stepZ: 0,
      _targetName: null,
      _stance: null,
      _direction: 0,
      _initialZ: 0,
      _started: -1,
      _previous: -1,
      _finished: false,
    });
  const make = (over = {}, self = {}) => {
    const u = {
      _arenaCalibrationUnit: true,
      _arenaRound: world._arenaRound,
      _aiTrial: {},
      _aiAudit: { motion: { stage: "lane", policy: "late" } },
      unitAI: { type: "Hero" },
      _parent: world,
      _name: "close",
      hp: 1000,
      hp满血值: 1000,
      是否为敌人: false,
      操控编号: -1,
      man: {},
      跑X速度: 12.5,
      跑Y速度: 5,
      攻击模式: "空手",
      状态: "空手跑",
      ...self,
    };
    return {
      self: u,
      shooting: isShooting(u),
      target: t,
      absdiff_z: 0,
      diff_z: 0,
      z: 180,
      y: 180,
      diff_x: 680,
      absdiff_x: 680,
      xrange: 90,
      zrange: 25,
      bndUpDist: 280,
      bndDownDist: 300,
      bndLeftDist: 800,
      bndRightDist: 800,
      arbiter: {
        getEncirclement: () => 0,
        getNearbyCount: () => 0,
        getRetreatUrgency: () => 0,
        canAngle: () => true,
        hasQuietOpener: () => false,
        approachReach: () => 380,
        getExecutor: () => ({ isBodyCommitted: () => false, isAnimLocked: () => false }),
      },
      ...over,
    };
  };
  const clock = { gameFrame: 25 };
  const timeline = { validFrame: fn(shootCore, "validFrame") };
  timeline.isShotWindowQuiet = fn(shootCore, "isShotWindowQuiet", {
    ShootCore: timeline,
    EnhancedCooldownWheel: { nowGameFrame: () => clock.gameFrame },
    _root: { server: clock },
    primaryParams: { taskName: "primary" },
    secondaryParams: { taskName: "secondary" },
    subweaponParams: { taskName: "sub" },
    CADENCE_PREFIX: "fixture_",
  });
  for (const channel of ["primary", "secondary", "sub"]) {
    const lane = { clock, lastFrame: 18 };
    const actor = { ["fixture_" + channel]: lane };
    assert(!timeline.isShotWindowQuiet(actor, 8));
    assert.equal(lane.lastFrame, 18);
    assert.equal(Object.keys(actor).length, 1);
    lane.lastFrame = 17;
    assert(timeline.isShotWindowQuiet(actor, 8));
    lane.lastFrame = 28;
    assert(!timeline.isShotWindowQuiet(actor, 8));
    lane.clock = {};
    assert(timeline.isShotWindowQuiet(actor, 8));
    lane.clock = clock;
    lane.lastFrame = -1;
    lane.busy = true;
    assert(!timeline.isShotWindowQuiet(actor, 8));
    lane.retired = true;
    assert(timeline.isShotWindowQuiet(actor, 8));
  }
  const idleTarget = {};
  assert(timeline.isShotWindowQuiet(idleTarget, 8));
  assert.deepEqual(idleTarget, {});
  clock.gameFrame = NaN;
  assert(!timeline.isShotWindowQuiet(idleTarget, 8));
  clock.gameFrame = 25;
  const atOpening = (ctx, params = {}, reach = 380, oldZ = 0, policy = "live") => {
    const d = make({ targetObservedSince: 4, ...params });
    const gate = fn(arb, "hasQuietOpener", { _ctx: ctx, SkillCandidateStrategy: { CHASE_MAX_X: 380 }, ShootCore: timeline });
    d.arbiter.hasQuietOpener = gate;
    d.arbiter.approachReach = () => reach;
    const p = path();
    p.reset();
    return [p.choose(d, 12, 1, oldZ, policy, false), p.reason];
  };
  const quiet = { underFire: false, rawBulletCount: 0, target: idleTarget };
  const recentlyActive = { ...quiet, target: { fixture_secondary: { lastFrame: 22, clock } } };
  assert.deepEqual(atOpening(recentlyActive), [1, 0]);
  let now = 90;
  const target = { _x: 120, _y: 50, hp: 200 };
  const history = install(read(unit + "core/UnitAIData"), ["updateTarget"], {
    AIEnvironment: { getFrame: () => now, isShooting }, _prevTargetRef: null, _prevUpdateFrame: -1,
    target, targetVX: 0, targetObservedSince: -1, _prevTx: NaN, x: 100, y: 20, z: 20,
  });
  const sense = (time, who, from) => {
    now = time;
    history.target = who;
    history.updateTarget();
    assert.equal(history.targetObservedSince, from);
  };
  sense(90, target, 90);
  sense(94, target, 90);
  sense(94, target, 90);
  sense(98, target, 90);
  const swapped = { ...target };
  sense(100, swapped, 100);
  sense(108, swapped, 108);
  sense(92, swapped, 92);
  sense(96, null, -1);
  sense(99, swapped, 99);
  assert.deepEqual(atOpening(quiet), [0, 13]);
  for (const current of [undefined, -1, NaN, 5, 12, 13])
    assert.deepEqual(atOpening(quiet, { targetObservedSince: current }), [1, 0]);
  assert.deepEqual(atOpening(quiet, {}, 380, 0, "solo"), [0, 13]);
  assert.deepEqual(atOpening(quiet, {}, 380, 0, "arc"), [1, 0]);
  assert.deepEqual(atOpening(quiet, { absdiff_x: 681, diff_x: 681 }), [1, 0]);
  assert.deepEqual(atOpening(quiet, { absdiff_z: 21, diff_z: -21 }), [1, 0]);
  assert.deepEqual(atOpening(quiet, {}, 380, -1), [1, 0]);
  assert.deepEqual(atOpening(quiet, { absdiff_x: 500, diff_x: 500 }, 250), [1, 0]);
  for (const cues of [{}, { underFire: true, rawBulletCount: 0 }, { ...quiet, rawBulletCount: 1 }])
    assert.deepEqual(atOpening(cues), [1, 0]);
  console.log("PASS: a clear maximum-range opening is distinct from pressure, missing data and short reach");
  const commitment = path();
  commitment.reset();
  const approaching = make({ absdiff_x: 465, diff_x: 465 });
  assert.equal(commitment.choose(approaching, 10, 1, 0, "arc", false), 0);
  assert.equal(commitment.reason, 10);
  approaching.arbiter.approachReach = () => 250;
  approaching.absdiff_x = approaching.diff_x = 366;
  assert.equal(commitment.choose(approaching, 42, 1, 0, "arc", false), 0);
  assert.equal(commitment.reason, 2);
  commitment.reset();
  assert.equal(commitment.choose(approaching, 46, 1, 0, "arc", false), 1);
  const sample = make();
  assert.equal(policy(sample.self), "late");
  sample.self._arenaRound = {};
  assert.equal(policy(sample.self), null);
  const engaged = make().self;
  engaged._aiAudit.motion.policy = "live";
  assert.equal(policy(engaged), "live");
  for (const mode of ["手枪", "长枪", "手枪2", "双枪", "坏值"])
    assert.equal(policy({ ...engaged, 攻击模式: mode }), null);
  for (const extra of [
    { NPC: true },
    { 操控编号: 2 },
    { unitAI: { type: "Tiger" } },
    { hp: 0 },
    { _parent: {} },
    { 是否为敌人: undefined },
  ])
    assert.equal(policy({ ...engaged, ...extra }), null);
  const plain = { ...engaged, _aiTrial: undefined, _arenaCalibrationUnit: undefined, 攻击模式: "兵器" };
  assert.equal(policy({ ...plain, 是否为敌人: false }), "live");
  assert.equal(policy({ ...plain, 是否为敌人: true }), "live");
  assert.equal(policy({ ...plain, 操控编号: 0 }), null);
  assert.equal(policy({ ...plain, _aiAudit: { motion: { stage: "lane", policy: "wide" } } }), "live");
  assert.equal(policy({ ...engaged, _aiAudit: { arm: "budget" } }), null);
  assert.equal(policy({ ...engaged, _aiAudit: { motion: { stage: "entry", policy: "back" } } }), null);
  assert.equal(policy({ ...engaged, _aiAudit: { motion: { stage: "lane", policy: "solo" } } }), "solo");
  assert.equal(
    policy({ ...engaged, 攻击模式: "手枪", _aiAudit: { motion: { stage: "lane", policy: "solo" } } }),
    null
  );
  for (const sign of [-1, 1]) {
    const escort = make({ tx: t._x, diff_x: sign * 680 });
    Object.assign(escort.self, { _x: t._x - sign * 680, Z轴坐标: 180, aabbCollider: { left: 500 } });
    escort.self.unitAI.data = escort;
    const ally = {
      ...escort.self,
      _x: escort.self._x - sign * 65,
      _name: "wing",
      攻击模式: "长枪",
      状态: "长枪跑",
      跑X速度: 10,
      unitAI: { type: "Hero", data: { target: t, xrange: 610, zrange: 25 } },
    };
    const choose = (list, setting = "live", custom = {}) => {
      teammates = list;
      const e = path();
      e.reset();
      const data = { ...escort, ...custom };
      const v = e.choose(data, 20, sign, 0, setting, false);
      return [v, e.reason];
    };
    assert.deepEqual(choose([ally]), [0, 12]);
    assert.deepEqual(choose([{ ...ally, 跑X速度: 4 }, ally]), [0, 12]);
    assert.deepEqual(choose([ally], "solo"), [1, 0]);
    assert.deepEqual(choose([{ ...ally, 状态: "长枪站立", 行走X速度: 5 }]), [1, 0]);
    assert.deepEqual(choose([{ ...ally, 状态: "长枪行走", 行走X速度: 6 }]), [0, 12]);
    assert.deepEqual(choose([{ ...ally, 射击中: true, 移动射击: false }]), [1, 0]);
    assert.deepEqual(choose([ally], "live", { absdiff_z: 32, diff_z: -32 }), [1, 0]);
    assert.deepEqual(choose([ally], "live", { arbiter: { ...escort.arbiter, approachReach: () => 550 } }), [1, 0]);
    const other = (over) => ({ ...ally, unitAI: { type: "Hero", data: { ...ally.unitAI.data, ...over } } });
    for (const unrelated of [
      escort.self,
      other({ target: { ...t } }),
      other({ standby: true }),
      other({ zrange: 0 }),
      { ...ally, 攻击模式: "空手" },
      { ...ally, 状态: "被击" },
      { ...ally, 倒地: true },
      { ...ally, man: { 换弹标签: true } },
      { ...ally, Z轴坐标: 201 },
      { ...ally, 操控编号: 0 },
      { ...ally, 是否为敌人: true },
      { ...ally, hp: 0 },
      { ...ally, NPC: true },
      { ...ally, _x: escort.self._x - sign * 280 },
      { ...ally, _x: escort.self._x + sign * 60 },
      { ...ally, 跑X速度: 1 },
      { ...ally, _parent: {} },
    ]) {
      assert.deepEqual(choose([unrelated]), [1, 0]);
    }
    teammates = [ally];
    const saved = path();
    saved.reset();
    partnerQueries = 0;
    for (let j = 0; j < 5; j++) assert.equal(saved.choose(escort, 40 + 4 * j, sign, 0, "live", false), 0);
    assert.equal(partnerQueries, 1);
    assert.equal(saved.reason, 2);
    teammates = [];
    saved.reset();
    assert.equal(saved.choose(escort, 64, sign, 0, "live", false), 1);
  }
  console.log("PASS: one bounded ally lookup, shared target, posture, entry time and both directions");
  for (const sign of [-1, 1]) {
    const hold = (change = {}, mode = "live", danger = 40) => {
      const sample = make({ diff_x: sign * 680, diff_z: 0, btCount: 1, btFrame: 31, btDirX: -sign, btMinETA: 5 });
      const f = install(incoming, ["sample", "clear", "escapeMargin", "withinBudget"], {
        CritResolver: rateProbe,
        capacity: 32,
        DamageResistanceHandler: damage,
        ImpactHandler: { IMPACT_COEFFICIENT: force },
      });
      f.clear();
      Object.assign(sample.self, {
        防御力: 100,
        _aiIncoming: f,
        _btCount: 1,
        _btFrame: 31,
        _btShooter: t,
        Z轴坐标: 180,
      });
      const direction = sign;
      sample.bndDownDist = direction === 1 ? 310 : 200;
      sample.bndUpDist = direction === 1 ? 200 : 310;
      const lane = path();
      lane.reset();
      assert.equal(lane.choose(sample, 28, sign, 0, mode, false), direction);
      Object.assign(sample, {
        z: 180 + danger * direction,
        y: 180 + danger * direction,
        diff_z: -danger * direction,
        absdiff_z: danger,
      });
      sample.self.Z轴坐标 = sample.z;
      const b = { 子弹威力: 100, 击倒率: 10, 霰弹值: 2, Z轴坐标: 180, Z轴攻击范围: 80 };
      f.sample(sample.self, b, t, 5, 31, false, 25);
      assert.equal(f.reason, "chain");
      sample.arbiter.canAngle = () => false;
      Object.assign(sample, change);
      const result = lane.choose(sample, 32, sign, -direction, mode, false);
      assert.equal(lane.choose(sample, 36, sign, -direction, mode, false), -direction);
      return result;
    };
    assert.equal(hold(), sign);
    assert.equal(hold({}, "arc"), -sign);
    assert.equal(hold({}, "live", 30), -sign);
    for (const o of [
      { btFrame: 30 },
      { btMinETA: 12 },
      { btCount: 2 },
      { btDirX: 0 },
      { bndUpDist: 20, bndDownDist: 20 },
      { _unstuckUntilFrame: 34 },
    ]) {
      assert.equal(hold(o), -sign);
    }
  }
  console.log("PASS: one directional response, strict freshness, geometry and opposite sides");
  const route = (name, sign, offset = 0) => {
    const l = path();
    l.reset();
    const d = make();
    let z = offset,
      dirs = [],
      phases = [],
      x = 680;
    for (let tick = 0; tick < 8; tick++) {
      Object.assign(d, {
        diff_x: sign * x,
        absdiff_x: x,
        diff_z: -z,
        absdiff_z: Math.abs(z),
        z: 180 + z,
        y: 180 + z,
      });
      const previous = Math.abs(z) <= 16 ? 0 : -Math.sign(z);
      const axis = l.choose(d, 24 + tick * 4, sign, previous, name, false);
      dirs.push(axis);
      phases.push(l.phase);
      z += axis * 20;
      x -= 50;
    }
    return { dirs, phases, z };
  };
  for (const sign of [-1, 1]) {
    assert.deepEqual(route("watch", sign).dirs, [0, 0, 0, 0, 0, 0, 0, 0]);
    assert.deepEqual(route("step", sign).dirs, [1, -1, 0, 0, 0, 0, 0, 0]);
    assert.deepEqual(route("arc", sign).dirs, [1, 1, 0, 0, -1, -1, 0, 0]);
    assert.deepEqual(route("arc", sign).phases, [1, 1, 2, 2, 3, 0, 0, 0]);
    assert.deepEqual(route("late", sign).dirs, [1, 1, 0, 0, 0, 0, -1, -1]);
    assert.deepEqual(route("wide", sign).dirs, [1, 1, 1, -1, -1, -1, 0, 0]);
    assert.equal(route("arc", sign, -39).dirs[0], 0);
    assert.equal(route("arc", sign, -10).dirs[0], -1);
  }
  const first = (data, held = false) => {
    const lane = path();
    lane.reset();
    return lane.choose(data, 15, 1, 0, "arc", held);
  };
  for (const u of [
    { 操控编号: 0 },
    { 状态: "技能" },
    { hp: 720 },
    { 射击中: true },
    { 动作A: true },
    { man: { 换弹标签: true } },
    { 浮空: true },
    { _pureMoveUntilFrame: 30 },
  ]) {
    assert.equal(first(make({}, u)), 0);
  }
  for (const q of [
    { absdiff_x: 478, diff_x: 478 },
    { bndLeftDist: 65 },
    { _unstuckUntilFrame: 20 },
    { _retreatReengageHoldUntil: 20 },
    { bndDownDist: 85, bndUpDist: 80 },
    { target: { ...t, 攻击模式: "兵器" } },
    { target: { ...t, NPC: true } },
    { target: { ...t, 是否为敌人: false } },
  ]) {
    assert.equal(first(make(q)), 0);
  }
  assert.equal(first(make(), true), 0);
  const live = make();
  live.arbiter.canAngle = () => false;
  assert.equal(first(live), 0);
  focus = "held";
  assert.equal(first(make()), 0);
  focus = "";
  blocked = true;
  assert.equal(first(make()), 0);
  blocked = false;
  const x = path();
  x.reset();
  const live2 = make();
  assert.equal(x.choose(live2, 4, 1, 0, "arc", false), 1);
  assert.equal(x.choose(live2, 24, 1, -1, "arc", false), -1);
  assert.equal(x.choose(live2, 28, 1, 0, "arc", false), 0);
  live2.target = enemy(1260, 180, { 攻击模式: "长枪" });
  assert.equal(x.choose(live2, 32, 1, 0, "arc", false), 1);
  console.log(
    "PASS: live skill resources and cooldowns, planned Z cut, mirror, original controls and no recrossing"
  );
}

{
  let frame = 0;
  const src = read(unit + "combat/MovementResolver");
  const helpers = {
    AIEnvironment: {
      getFrame: () => frame,
      isAutonomousMercenary: () => true,
      isAIDebug: () => false,
      getAILogLevel: () => 0,
    },
    Mover: { isDirectionWalkable: () => true, pushOutFromCollision: () => assert.fail("unexpected push") },
  };
  const execute = install(
    src,
    ["pickZDirBySpaceEx", "applyBoundaryAwareMovement", "clearInput", "clearProgress", "finishInput"],
    helpers
  );
  execute.MovementResolver = execute;
  const u = { 操控编号: -1, 状态: "空手跑", 行走X速度: 6, _x: 400, _parent: world, 是否为佣兵: true };
  function make() {
    return {
      self: u,
      target: { hp: 20, _parent: world },
      x: 400,
      y: 340,
      z: 340,
      bndUpDist: 240,
      bndDownDist: 240,
      bndLeftDist: 400,
      bndRightDist: 800,
      _unstuckUntilFrame: 0,
      _noProgressCount: 0,
      _xNoProgressCount: 0,
      _progressFrame: -1,
      stuckProbeByCurrentPosition: () => false,
      getStuckCheckCount: () => 0,
    };
  }
  function tick(s, x, z, delay = 4, issue = true, stop = false) {
    frame += delay;
    execute.clearInput(u);
    execute.applyBoundaryAwareMovement(s, u, x, z, undefined, undefined, true);
    if (stop) execute.clearInput(u);
    if (issue) execute.finishInput(s, u);
  }
  for (const sign of [-1, 1])
    for (const dx of [0, -sign])
      for (const z of [-1, 1])
        for (const fix of [true, false]) {
          const s = make();
          tick(s, sign, 0, 4, fix);
          s.x += 50 * sign;
          tick(s, dx, z, 4, fix);
          s.x += 50 * dx;
          s.z += 20 * z;
          s.y = s.z;
          tick(s, sign, -z, 4, fix);
          assert.equal(s._unstuckUntilFrame > frame, !fix, "turnaround false positive");
        }
  const hold = make();
  for (let i = 0; i < 3; i++) tick(hold, 1, 0);
  assert(hold._unstuckUntilFrame > frame);
  const slide = make();
  for (let i = 0; i < 4; i++) {
    slide.y = slide.z += 12;
    tick(slide, 1, 1);
  }
  assert(slide._unstuckUntilFrame > frame);
  const gap = make();
  tick(gap, 1, 0);
  tick(gap, 1, 0);
  tick(gap, 1, 0, 14);
  assert.equal(gap._unstuckUntilFrame, 0);
  for (let i = 0; i < 6; i++) tick(gap, 1, 0, 4, true, true);
  assert.equal(gap._unstuckUntilFrame, 0);
  assert.equal(gap._lastProgressX, undefined);
  console.log("PASS: emitted axes survive mirrored turnarounds, stops, stalled X and true blocks");
}

// 陪练只持有原游戏输入。连续按住攻击与先追线再按攻击要能区分。
{
  const foe = { hp: 800, _parent: world, 是否为敌人: true, Z轴坐标: 200, _x: 521 };
  const runner = install(trialSource, ["prepare", "drive", "snapshot"], {
    AIEnvironment: radar,
    TargetCacheManager: { findNearestEnemy: () => foe },
    _root,
  });
  const self = {
    ...idleActor,
    aiPressureInput: "track",
    Z轴坐标: 150,
    _x: 100,
    长枪: "测试",
    攻击模式: "长枪",
    man: {},
    方向改变(dir) {
      this.face = dir;
    },
    unitAI: { type: "Hero", data: {} },
  };
  assert(runner.prepare(self, "兵种26"));
  const record = { mc: self, pressure: self._aiAudit };
  assert(runner.drive(self) && self.动作A && self.下行 && !self.上行 && self.face === "右");
  self._aiAudit.driver = "hold";
  assert(runner.drive(self) && !self.动作A && self.下行);
  self._aiAudit.driver = "track";
  self.man.换弹标签 = true;
  assert(runner.drive(self) && !self.动作A && !self.下行);
  const hp = self.hp;
  runner.snapshot([record], 100);
  self.hp -= 10;
  runner.snapshot([record], 101);
  runner.snapshot([record], 102);
  self.hp += 2;
  runner.snapshot([record], 103);
  runner.snapshot([record], 105);
  assert.deepEqual(JSON.parse(JSON.stringify(record.pressure.hpTrail)), [
    [0, hp],
    [1, hp - 10],
    [3, hp - 8],
  ]);
  assert.equal(record.pressure.hpFrames, 4);
}
console.log("PASS: held fire with simultaneous Z intent and continuous HP recording");
