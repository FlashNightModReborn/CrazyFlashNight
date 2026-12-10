#!/usr/bin/env node
'use strict';
// Executes the current AS2 function bodies after type erasure. This is not a Flash compiler
// or AVM1 performance/runtime claim. MovieClip/event ordering is explicitly simulated.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const root = path.resolve(process.argv[2] || path.join(__dirname, '../..'));
const spreadPath = 'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/WeaponSpreadRuntime.as';
const chainPath = 'scripts/逻辑/战斗系统/战斗系统_fs_联弹管理.as';
const spreadSource = fs.readFileSync(path.join(root, spreadPath), 'utf8').replace(/^\uFEFF/, '');
const chainSource = fs.readFileSync(path.join(root, chainPath), 'utf8').replace(/^\uFEFF/, '');
const erase = s => s.replace(/:\s*(?:Number|Boolean|String|Object|Array|Function|Void|MovieClip|ChainGroup|ChainUnitData|HalfPierceBudget)\b/g, '');
const spreadJs = erase(spreadSource.replace(/class\s+[\w.]+\s*\{/, '').replace(/}\s*$/, '').replace(/\b(?:private|public)\s+static\s+/g, ''));
function assignment(source, name) {
  const from = source.indexOf('_root.联弹系统.' + name + ' = function');
  assert(from >= 0, name + ' body found');
  const to = source.indexOf('\n};', from);
  assert(to > from, name + ' body terminated');
  return erase(source.slice(from, to + 3));
}
const wheel = {每帧毫秒:1000 / 30};
const context = vm.createContext({Math, isNaN, isFinite, Infinity, NaN, Array, Number,
  _root:{暂停:false, gameworld:{}, server:{gameFrame:0}, 联弹系统:{}, 随机偏移:() => 0},
  EnhancedCooldownWheel:{I:() => wheel}, HalfPierceBudget:{bind:() => {}},
  ChainUnitManager:{beginNativeStep:() => {}, updateVerticalAggregate:() => {}},
  org:{flashNight:{neur:{ScheduleTimer:{EnhancedCooldownWheel:{I:() => wheel}}}}}
});
vm.runInContext(spreadJs, context, {filename:spreadPath});
vm.runInContext(assignment(chainSource, '纵向联弹组装') + '\n' + assignment(chainSource, '纵向联弹更新'), context, {filename:chainPath});
let assertions = 0;
function eq(actual, expected, label) { assertions++; assert.equal(actual, expected, label); }
function near(actual, expected, label) { assertions++; assert(Math.abs(actual - expected) < 1e-9, label + ': ' + actual + ' / ' + expected); }
function owner() {
  const name = 'actor';
  const weapon = {value:{}};
  const unit = {_name:name, 长枪数据:{weapontype:'突击步枪'}, 手枪数据:{weapontype:'手枪'}, 手枪2数据:{weapontype:'手枪'}};
  context._root.gameworld[name] = unit;
  context._root.控制目标 = name;
  context._root.server = {gameFrame:0};
  context._root.暂停 = false;
  return {unit, weapon};
}
function props(interval, delay) { return {子弹威力:1, 子弹种类:'普通子弹', 站立子弹散射度:10, 子弹散射度:10,
  发射间隔毫秒:interval, 发射计划帧数:delay}; }
function shot(fixture, tick, interval, delay) {
  context._root.server.gameFrame = tick;
  const p = props(interval, delay);
  return {value:context.applyShot(fixture.unit, '长枪', fixture.weapon, p), p};
}
// Legacy producer parity: deterministic arbitrary gaps and changing intervals keep the old
// count*ceil(current interval) normalization. Internal count semantics are not weakened.
let seed = 7;
const random = () => {seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed;};
for (let pass = 0; pass < 100; pass++) {
  const fixture = owner(); let tick = 0; const history = [];
  for (let i = 0; i < 100; i++) {
    tick += random() % 7;
    const interval = (random() % 100000 + 1) / 100;
    history.push(tick);
    const count = history.filter(t => t > tick - 15).length;
    const expected = .5 + .5 * Math.min(1, count * Math.max(1, Math.ceil(interval / wheel.每帧毫秒)) / 15);
    near(shot(fixture, tick, interval).value, expected, 'legacy parity');
    eq(fixture.unit.__weaponSpreadStates[0].total, count, 'legacy count preserved');
  }
}
// New producer historical weighted oracle. Each old event keeps its own effective period.
for (let pass = 0; pass < 100; pass++) {
  const fixture = owner(); let tick = 0; const history = [];
  for (let i = 0; i < 100; i++) {
    tick += random() % 7;
    const interval = 35 + random() % 166;
    history.push({tick, weight:interval / wheel.每帧毫秒});
    const mass = history.filter(x => x.tick > tick - 15).reduce((sum, x) => sum + x.weight, 0);
    near(shot(fixture, tick, interval, Math.ceil(interval / wheel.每帧毫秒)).value,
      .5 + .5 * Math.min(1, mass / 15), 'dynamic historical mass');
  }
}
let fixture = owner();
near(shot(fixture, 0, 200, 6).value, .7, 'first slow shot');
near(shot(fixture, 3, 40, 1).value, .74, 'speed change retains earlier six-frame weight');
near(shot(fixture, 15, 40, 2).value, .58, '500ms left edge evicts old shot');
const existing = fixture.unit.__weaponSpreadStates[0];
const arrays = [existing.ticks, existing.counts];
for (let i = 0; i < 100; i++) shot(fixture, 15, 40, 1);
eq(existing.buckets, 2, 'same-frame shots coalesce');
eq(existing.ticks, arrays[0], 'no per-shot ticks allocation');
eq(existing.counts, arrays[1], 'no per-shot bucket allocation');
eq(existing.ticks.length, 15, 'window storage bounded');
eq(existing.counts.length, 30, 'two scalar columns in one existing array');
fixture = owner();
near(shot(fixture, 0, 15, 1).value, .5 + .5 / 15, 'subframe submission saturation');
context._root.暂停 = true;
near(shot(fixture, 0, 75, 3).value, 1, 'pause rejects record');
eq(fixture.unit.__weaponSpreadStates[0].total, 1, 'pause does not record');
context._root.暂停 = false;
near(shot(fixture, 0, 15, 1).value, .5 + 1 / 15, 'resume preserves effective clock');
context._root.server = {gameFrame:0};
near(shot(fixture, 0, 15, 1).value, .5 + .5 / 15, 'clock source replacement retires history');
shot(fixture, 20, 75, 3);
near(shot(fixture, 0, 75, 3).value, .575, 'clock rollback retires old epoch');
for (const invalid of [undefined, NaN, Infinity, -1, 0, 1.5, 60001, "3", {}, []]) {
  fixture = owner();
  near(shot(fixture, 0, 75, invalid).value, .6, 'invalid migrated stamp uses old normalization');
}
for (const invalid of [undefined, NaN, Infinity, -1, 0]) {
  fixture = owner();
  near(shot(fixture, 0, invalid, 3).value, 1, 'invalid interval fails closed');
  eq(fixture.unit.__weaponSpreadStates, undefined, 'invalid interval leaves no history');
}
for (const invalid of [undefined, "0", NaN, Infinity, -1, 1.5]) {
  fixture = owner();
  near(shot(fixture, invalid, 75, 3).value, 1, 'invalid effective clock fails closed');
  eq(fixture.unit.__weaponSpreadStates, undefined, 'invalid clock does not allocate history');
}
context._root.联弹系统.生成单元体 = function(group, rotation) {
  const unit = {x:0, y:0, rot:rotation, sin:Math.sin(rotation), cos:Math.cos(rotation)};
  group.单元体列表.push(unit); return unit;
};
context._root.联弹系统.渲染组 = () => {};
function group(split, interval, delay, fill) {
  const bullet = {霰弹值:split, 发射间隔毫秒:interval, 发射计划帧数:delay, 每帧补弹数:fill,
    武器扩散倍率:.75, 子弹散射度:7, 子弹种类:'纵向机枪联弹-普通子弹', _x:0, _y:0, _rotation:0, xmov:10};
  const g = {bullet, area:null, 单元体列表:[], 盒x:7, 盒y:-5, 盒宽:10, 盒高:10,
    halfPierce:null, nativeGroupOwned:false, aggregate:false, render:() => {}};
  context._root.联弹系统.纵向联弹组装(g); return g;
}
function update(g) { g.bullet._x += 10; context._root.联弹系统.纵向联弹更新(g); }
// Exhaust all supported denominators and representative physical pellet counts, including
// counts greater than the submission frequency. The production Bresenham body is executed.
for (let delay = 1; delay < 128; delay++) {
  for (const split of [2,3,5,7,12,64,200]) {
    const g = group(split, 75, delay);
    eq(g.补弹分母, delay, 'planned delay authoritative');
    for (let i = 1; i <= delay; i++) {
      update(g);
      eq(g.count, 1 + Math.floor(i * (split - 1) / delay), 'integer fill oracle');
    }
    eq(g.count, split, 'all pellets present by Dth own update');
    update(g); eq(g.count, split, 'no duplicate fill after completion');
  }
}
for (const invalid of [undefined, NaN, Infinity, -1, 0, 2.5, 60001, "3", {}, []]) {
  const g = group(5, 75, invalid);
  eq(g.补弹分母, 3, 'invalid plan legacy ceil fallback');
}
for (const interval of [undefined, NaN, Infinity, -1, 0]) {
  const g = group(5, interval);
  eq(g.补弹分子, 1, 'no valid stamp uses one per update');
  eq(g.补弹分母, 1, 'no valid stamp denominator');
}
for (const delay of [2,3,127,128,60000]) {
  const g = group(12, 75, delay, .5);
  eq(g.补弹分子, 2048, 'explicit fillrate remains authoritative');
  eq(g.补弹分母, 4096, 'explicit fillrate integer denominator');
}
for (const delay of [128, 129, 60000]) {
  const g = group(7, delay * wheel.每帧毫秒, delay);
  eq(g.补弹分母, delay, 'long plan supported');
  for (let i=1; i<=delay; i++) {update(g); eq(g.count, 1+Math.floor(i*6/delay), 'long plan integer fill');}
}
// The old group's last refill and the next shot can run in either order. Groups must be
// independent; these tests do not claim Flash's real onEnterFrame/frameUpdate order.
for (const order of ['old-first', 'shot-first']) {
  const groups = [group(12, 75, 3)];
  update(groups[0]); update(groups[0]);
  let next;
  if (order === 'old-first') { update(groups[0]); next = group(7, 75, 2); }
  else { next = group(7, 75, 2); update(groups[0]); }
  eq(groups[0].count, 12, order + ' old group completes');
  eq(next.count, 1, order + ' new group starts once');
  update(next); update(next);
  eq(next.count, 7, order + ' new group completes independently');
  eq(groups[0].count, 12, order + ' no cross-group overwrite');
}
const summary = {suite:'fire-cadence-consumers', evidence:'source-backed Node execution; not AVM1', assertions,
  sources:Object.fromEntries([[spreadPath, spreadSource], [chainPath, chainSource]].map(([p,s]) => [p,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,p))).digest('hex')])),
  result:'passed', pending:['Flash CS6 compiler', 'real same-tick ordering', 'visual spread and chain timing']};
console.log(JSON.stringify(summary, null, 2));
