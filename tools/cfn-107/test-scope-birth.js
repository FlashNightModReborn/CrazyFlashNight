'use strict';
// Source-body regression. Display transforms/dispatcher are ports. Queue and
// actual settlement are exercised by run-vertical-pierce-coverage-tests.ps1.
const assert = require('node:assert/strict');
const { setup } = require('./test-tactical-fire');
const { equippedRifle } = require('./test-aim-rig-integration');
const prefix = 'scripts/类定义/org/flashNight/';
const normal = '纵向机枪联弹-加强普通子弹';
const pierce = '纵向机枪联弹-次级穿刺子弹';
const registry = () => ({ 对象化模板: { 纵向机枪联弹: {} } });

function dispatch(edit = () => {}, harness = false) {
  const e = setup(), { r, m, u } = e;
  const s = e.begin(), tip = m.枪.枪.装扮.枪口位置, props = m.子弹属性;
  r.联弹系统 = registry();
  r._agentHarnessActive = harness;
  u.长枪.name = 'M134';
  u.动作A = true;
  u.Z轴坐标 = 0;
  Object.assign(tip, { _x: 109, _y: -77 });
  Object.assign(props, { 子弹种类: normal, 子弹速度: 50, 霰弹值: 5, Z轴攻击范围: 25 });
  let reads = 0, transforms = 0;
  const box = { xMin: 80, xMax: 136, yMin: -162, yMax: -2 };
  Object.assign(e.target, { _x: 80, _y: -3, Z轴坐标: -3, area: { getRect() { reads++; return box; } } });
  Object.assign(s, { poseToken: m.__gunPoseToken, weapon: u.长枪, mode: '长枪' });
  Object.assign(s.point, { worldX: 80, worldY: -78, worldZ: -3, source: 'scope-auto' });
  m.__gunAimBasis.plan = {};
  tip._parent.localToGlobal = () => { transforms++; };
  edit({ ...e, s, tip, props, box });
  e.f.start();
  assert.equal(e.emissions.length, 1, edit.toString());
  assert.equal(u.长枪.value.shot, 1);
  assert.equal(props.__tacticalDepth, undefined);
  assert.equal(props.__tacticalMuzzle, undefined);
  assert.equal(u.__scopeShotHistory != null, harness);
  return { ...e, s, result: e.emissions[0], reads, transforms };
}

const live = dispatch();
const api = live.c.AimPointResolver;
for (const [args, side] of [
  [[1, 0, -2, 3], -1], [[0, 100, 30, 0.04], 0], [[0, -50, -5, -3], 1],
  [[0, 0, 1, 1], 0], [[Infinity, 1, 1, 1], 0], [[1, 0, NaN, 2], 0],
  [[1, 20, 20, -2], -1], [[-20, 1, -5, 0], 1],
]) assert.equal(api.axialSide(...args), side);
assert.deepEqual([live.reads, live.transforms, live.feedback.length], [1, 3, 1]);
assert.equal(live.result.__tacticalDepth.birthContact, true);
assert.equal(live.result.__tacticalDepth.scopeProbe, undefined);
assert.deepEqual([live.result.shootX, live.result.shootY, live.result.shootZ], [109, -77, 0]);
assert.deepEqual([live.result.速度X, live.result.速度Y, live.result.__tacticalDepth.z], [50, 0, -3]);

const negative = [
  ({ box }) => { box.xMax = 109; },
  ({ box }) => { box.xMin = NaN; },
  ({ box }) => { box.yMin = -80; }, // y + dz sits exactly on the edge
  ({ target }) => { target.Z轴坐标 = -12; },
  ({ props }) => { props.Z轴攻击范围 = 3; },
  ({ props }) => { props.子弹种类 = '普通子弹'; },
  ({ props }) => { props.子弹种类 = '纵向机枪联弹-普通子弹'; },
  ({ props }) => { props.霰弹值 = 64; },
  ({ props }) => { props.固定枪口方向 = true; },
  ({ props }) => { props.fixedRotation = 85; },
  ({ u }) => { u.长枪.name = 'XM214'; },
  ({ s }) => { s.mode = undefined; },
  ({ s }) => { s.poseToken = null; },
  ({ s }) => { s.weapon = {}; },
  ({ s }) => { s.point.source = 'mouse-target'; },
  ({ m }) => { m.__gunAimBasis.item = {}; },
  ({ u, m }) => { u.dispatcher.subscribe('processShot', () => { m.__gunPoseToken.retired = true; }); },
  ({ u, m }) => { u.dispatcher.subscribe('processShot', () => { m.__gunPoseToken = {}; }); },
  ({ u }) => { u.dispatcher.subscribe('processShot', () => { u.攻击目标 = 'new-target'; }); },
  ({ u }) => { u.dispatcher.subscribe('processShot', () => { u.自瞄特效 = {}; }); },
  ({ u, r }) => { u.dispatcher.subscribe('processShot', () => { r.控制目标 = 'other'; }); },
  ({ u, target }) => { u.dispatcher.subscribe('processShot', () => { target.hp = 0; }); },
  ({ target }) => { target._x = 108.97; },
  ({ r }) => { r.联弹系统.对象化模板 = {}; },
  ({ u }) => { u.dispatcher.subscribe('processShot', () => { u.动作A = false; }); },
  ({ tip }) => { tip._y = 10; },
];
for (const edit of negative) {
  const { result } = dispatch(edit);
  assert.notEqual(result.__tacticalDepth?.birthContact, true, edit.toString());
}
const far = dispatch(({ target, box }) => {
  target._x = 280; box.xMin = 280; box.xMax = 336;
}, true);
assert.deepEqual([far.reads, far.transforms, far.result.速度X], [1, 3, 50]);
assert.equal(far.u.__scopeShotHistory[0].side, 1);
assert.equal(far.result.__tacticalDepth.birthContact, undefined);

// A prepared point can be forward while the actual legacy fallback is behind.
const fallback = dispatch(({ props, target, box, s }) => {
  props.子弹种类 = '普通子弹';
  target._x = 80; target.Z轴坐标 = target._y = -70;
  Object.assign(box, { xMin: 116, xMax: 160, yMin: -81, yMax: -61 });
  Object.assign(s.point, { worldX: 120, worldY: -77 });
}, true);
const sample = fallback.u.__scopeShotHistory[0];
assert.equal(sample.preparedSide, 1);
assert.equal(sample.fy, -145);
assert.equal(sample.side, -1);
assert.equal(sample.corrected, false);
assert.equal(fallback.result.速度Y, -50);

// Independent screen/lane predicate. Only the actual post-projection velocity
// is used to classify a reversal. Reuse the same template across every shot.
const grid = { shots: 0, adjusted: 0, unchanged: 0, far: 0 };
function sweep(f, w, p, kind, mirror) {
  const { u, m, dir, aim, tip, world } = f;
  const recoil = kind === 'cowboy' ? f.f.rig._recoil : f.f.rig._recoil[0];
  p.子弹种类 = normal;
  const distances = [5, 12, 20, 28, 35, 46, 54, 60, 66, 72, 76, 80.35, 88,
    90, 96, 100, 108, 110, 120, 130, 148, 165, 180, 280, 460];
  for (const shape of ['asset', 'inward', 'center'])
    for (const dz of [-220, -70, -12, -11, -3.25, 0, 11, 12, 70, 220])
      for (const x of distances) for (const back of [0, kind === 'cowboy' ? 7.5 : 20]) {
        const origin = x * dir;
        const left = shape === 'center' ? origin - 28 : origin - (mirror === (shape === 'asset') ? 56 : 0);
        const box = { xMin: left, xMax: left + 56, yMin: dz - 158.8, yMax: dz + 1 };
        let reads = 0;
        Object.assign(world.target, { _x: origin, _y: dz, Z轴坐标: dz,
          area: { getRect() { reads++; return box; } } });
        recoil.back = back;
        recoil.pitch = 0;
        f.pose();
        w.updateMuzzlePosition(u, tip, p);
        w.applyAimingLogic(u, '长枪', p, tip);
        aim.muzzleRotation(u, tip);
        const { shootX: mx, shootY: my, shootZ: mz, 速度X: vx, 速度Y: vy, __tacticalDepth: d } = p;
        const axis = u.__tacticalAimSession.axis, ax = axis.x - mx, ay = axis.y - my;
        const behind = (ax * vx + ay * vy) * d.frames / Math.hypot(ax, ay) < -0.05;
        const inside = mx > left && mx < left + 56 && my + dz > box.yMin && my + dz < box.yMax;
        const expected = behind && inside && Math.abs(dz) < 12 && my <= 0 && ax * dir > 0;
        const old = JSON.stringify(p), before = reads;
        aim.finishScopeShot(u, m.__gunPoseToken, u.长枪, tip, p, null);
        assert.equal(reads, before);
        assert.deepEqual([p.shootX, p.shootY, p.shootZ], [mx, my, mz]);
        assert.equal(!!d.birthContact, expected);
        grid.shots++;
        if (x >= 148) grid.far++;
        if (!expected) {
          assert.equal(JSON.stringify(p), old);
          grid.unchanged++;
        } else {
          assert(ax * p.速度X + ay * p.速度Y > 0 && Math.abs(ax * p.速度Y - ay * p.速度X) < 0.001);
          assert(x < 148);
          grid.adjusted++;
        }
      }
}

let rigs = 0;
for (const kind of ['persistent', 'cowboy']) for (const mirror of [false, true]) {
  const f = equippedRifle(kind, mirror), { e, c, m, u, aim, tip, world, dir } = f;
  e.rt.load(prefix + 'sara/util/Vector.as');
  e.rt.load(prefix + 'arki/unit/Action/Shoot/WeaponFireCore.as');
  const w = c.WeaponFireCore, r = c._root;
  r.联弹系统 = registry();
  u.长枪.name = 'M134'; u._x = u._y = 0;
  u.自瞄中 = c.scopeLive = u.动作A = true;
  aim.begin(u);
  tip._x = tip._matrix.tx = 320.5;
  tip._y = tip._matrix.ty = 38.25;
  const p = m.子弹属性 = { 子弹种类: pierce, 子弹速度: 50, 霰弹值: 5, Z轴攻击范围: 25 };
  Object.assign(world.target, { _x: 80.35 * dir, _y: -3.25, Z轴坐标: -3.25, hp: 100, 身高: 175,
    area: { getRect() { return { xMin: mirror ? -136.3 : 80.35, xMax: mirror ? -80.35 : 136.3,
      yMin: -162.05, yMax: -2.23 }; } } });
  f.pose();
  w.updateMuzzlePosition(u, tip, p);
  w.applyAimingLogic(u, '长枪', p, tip);
  assert(p.速度X * dir < 0);
  const muzzle = [p.shootX, p.shootY, p.shootZ];
  aim.muzzleRotation(u, tip);
  aim.finishScopeShot(u, m.__gunPoseToken, u.长枪, tip, p, null);
  assert.equal(p.__tacticalDepth.birthContact, true);
  assert.deepEqual([p.shootX, p.shootY, p.shootZ], muzzle);
  const axis = u.__tacticalAimSession.axis;
  const dx = axis.x - p.shootX, dy = axis.y - p.shootY;
  assert(dx * p.速度X + dy * p.速度Y > 0);
  assert(Math.abs(dx * p.速度Y - dy * p.速度X) < 1e-6);
  sweep(f, w, p, kind, mirror);
  rigs++;
}
assert.equal(grid.shots, 6000);
console.log(JSON.stringify({ suite: 'scope-birth-source', rigs, negative: negative.length,
  reads: live.reads, transforms: live.transforms, grid }));
