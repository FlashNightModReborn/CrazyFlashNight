const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const test = require("node:test");
const repo = path.resolve(__dirname, "../../..");
const motion = fs.readFileSync(path.join(repo, "scripts/类定义/org/flashNight/arki/spatial/move/GroundTargetMotion.as"), "utf8");
const selectors = fs.readFileSync(path.join(repo, "scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as"), "utf8");

// Read actual function bodies. Only type annotations are removed for this
// object-level control. There is no timeline, collision art, or MovieClip rebinding.
function functionText(source, start) {
  if (start < 0) throw new Error("function not found");
  const open = source.indexOf("{", start);
  let level = 1;
  let end = open + 1;
  while (level > 0 && end < source.length) {
    if (source[end] === "{") level++;
    if (source[end] === "}") level--;
    end++;
  }
  if (level !== 0) throw new Error("unbalanced function");
  return source.slice(start, end).replace(/:(Number|Boolean|MovieClip|String|Array|Void|Object)\b/gu, "");
}
const methods = ["finite", "onMap", "openPoint", "targetID", "clearTarget", "forgetTarget",
  "beginContext", "isActionCurrent", "canMoveAction", "captureTarget", "captureCandidates",
  "sealPhase", "selectFollowPhase", "advanceFollowCandidate", "currentFollowTarget", "openSegment", "tryCommitAxes", "followAxes"];
const source = methods.map(name => functionText(motion, motion.indexOf("function " + name + "("))).join("\n");
const marker = "_root.主角函数.按距离索敌 = ";
const selector = functionText(selectors, selectors.indexOf(marker) + marker.length);

function run(withNestedSelection) {
  let uid = 0;
  const world = {};
  const root = { gameworld: world, Xmin: 0, Xmax: 1200, Ymin: 0, Ymax: 500,
    collisionLayer: { hitTest: () => false },
    数组内对象冒泡排序: (list, property) => list.sort((a, b) => a[property] - b[property]),
    反转数组: list => list.reverse(),
  };
  function clip(parent, name, x, hp, hostile) {
    return parent[name] = { _name: name, _parent: parent, _x: x, _y: 200, Z轴坐标: 200, hp, hostile };
  }
  const actor = clip(world, "hero", 200, 1000, false);
  const action = clip(actor, "man", 0, 1, false);
  action.是否追踪 = true;
  const a = clip(world, "A", 230, 300, true);
  const b = clip(world, "B", 350, 100, true);
  const c = clip(world, "C", 900, 200, true);
  root.帧计时器 = { 获取敌人缓存: () => [a, b, c] };
  const context = vm.createContext({ _root: root, FactionManager: {
    areUnitsEnemies: (x, y) => x.hostile !== y.hostile,
  }, _global: { org: { flashNight: { naki: { DataStructures: { Dictionary: {
    getStaticUID: object => object.__dictUID ??= ++uid,
  } } } } } }, CombatMotionTelemetry: { enabled: false } });
  context._global.org.flashNight.arki = { unit: { UnitComponent: { Targetcache: { FactionManager: context.FactionManager } } },
    collision: { CollisionLayerRenderer: { revision: 1 } } };
  context._global.org.flashNight.gesh = { depth: { DepthManager: { instance: { updateDepth() {} } } } };
  vm.runInContext(source + "\nthis.productionSelector = (" + selector + ");", context);
  actor.按距离索敌 = context.productionSelector;
  let originalList;
  let nestedOnce = withNestedSelection;
  actor.dispatcher = { publish(event, unit, target) {
    originalList ??= unit.索敌目标列表;
    unit.攻击目标 = target._name;
    if (nestedOnce) {
      nestedOnce = false;
      unit.按距离索敌(1000, true, "血量", "倒序", true, undefined);
    }
  } };
  context.selectFollowPhase(action, 550, true, "距离", "顺序", true, true);
  const initial = action.敌方目标._name;
  const candidates = action.motionCandidates.map(row => row.敌人._name);
  // A real cross-slash keep value. Same lane and already exactly 130 px away.
  a._x = actor._x + 130;
  actor.方向 = "右";
  actor.area = { getRect() {} };
  let aabbUpdates = 0;
  actor.aabbCollider = { updateFromUnitArea() { aabbUpdates++; } };
  let moveEvent;
  context.CombatMotionTelemetry.record = (...args) => { moveEvent = args; };
  context.CombatMotionTelemetry.enabled = true;
  const returned = context.followAxes(action, 130, undefined, undefined, undefined, action.motionAction);
  context.CombatMotionTelemetry.enabled = false;
  const zeroMovement = { returned, event: moveEvent[0], reported: moveEvent[4],
    start: [moveEvent[6], moveEvent[7]], end: [moveEvent[8], moveEvent[9]], aabbUpdates };
  a.hp = 0;
  context.advanceFollowCandidate(action, action.motionAction);
  return { withNestedSelection, phaseRadius: 550, originalCandidates: originalList.map(row => row.敌人._name),
    capturedCandidates: candidates, initial, recovered: action.敌方目标?._name,
    recoveredDistance: action.敌方目标?._x - actor._x, zeroMovement };
}
test("synchronous wider selection with the same first enemy cannot replace the recovery list", () => {
  for (const nested of [false, true]) {
    const result = run(nested);
    assert.deepEqual([...result.capturedCandidates], ["A", "B"]);
    assert.equal(result.initial, "A");
    assert.equal(result.recovered, "B");
    assert.ok(result.recoveredDistance <= result.phaseRadius);
    assert.equal(result.zeroMovement.returned, true);
    assert.equal(result.zeroMovement.reported, "NO_OP");
    assert.deepEqual(result.zeroMovement.start, result.zeroMovement.end);
    assert.equal(result.zeroMovement.aabbUpdates, 0);
  }
});
