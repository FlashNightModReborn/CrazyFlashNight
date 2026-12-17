// 仅跑 AS2 与 JS 语义相同的地面时序和几何。用记录器替代渲染和入队。
// 此测试不模拟 Flash 显示列表、护盾或伤害管线。编译和实机另验。
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const dir = path.resolve(__dirname, '../../flashswf/movies/禁区清洗');
const source = name => fs.readFileSync(path.join(dir, name), 'utf8');
const impact = source('Impact.as');
const start = impact.indexOf('function hkMachine(');
assert(start >= 0);
const encounter = source('Encounter.as');
const guard = encounter.slice(encounter.indexOf('function hkEndAction('), encounter.indexOf('function hkPlay('));
assert(encounter.includes('if(this.hkFinalEmpty(m,w)){this.hkStandDown();'));
const script = (guard + '\n' + impact.slice(start) + '\n' + source('Glass.as'))
  .replace(/:(?:MovieClip|Number|Boolean|String|Object|Array|Void)\b/g, '')
  .replace(/typeof u=="movieclip"/g, 'u instanceof Unit')
  .replace(/\?\./g, '? .');
class Unit {
  constructor(world, name, x, z, extra = {}) {
    Object.assign(this, { _parent: world, _name: name, _x: x, Z轴坐标: z, hp: 14000,
      hp满血值: 14000, dispatcher: {}, 魔法抗性: {}, label: {}, 是否为敌人: false }, extra);
    world[name] = this;
  }
}
function trial(kind, prepare, move) {
  const world = { _yscale:100 }, hits = [];
  const root = { Xmin: 50, Xmax: 2618, Ymin: 350, Ymax: 638, 控制目标: 'player',
    帧计时器: { 当前帧数: 0 }, 播放音效() {} };
  const player = new Unit(world, 'player', 980, 410);
  const context = { Unit, Stage: {height:576}, _root: root, _global: { ASSetPropFlags() {} } };
  vm.runInNewContext(script, context, {timeout: 1000});
  const a = Object.assign(context, {
    _parent: world, hkClock: 2100, hkWaveStart: 0, hkHits: 0, hkShots: [],
    hkWidth: 1024, hkEntry: 440, hkTop: 0, hkAimX: 980, hkAimZ: 410, hkSign: 1,
    hkFactory: { createSettlementBullet(packet) { return packet; } },
    hkQueue: { injectHit(packet, source, unit) {
      const beamOnPlayer = unit === player && a.hkCut && a.hkFrame >= a.hkCut.at;
      assert.equal(packet.击倒率, beamOnPlayer ? 100 : 0);
      assert.equal(packet.友军伤害, true);
      assert.equal(packet.魔法伤害属性, '波');
      hits.push({ name: unit._name, k: a.hkFrame, power: packet.子弹威力 });
    } },
    hkFx:{clear(){}},hkRays:{clear(){}},hkAirEnd(){},hkPark(){},
    hkRenderRays() {}, hkWarn() {}, hkScar() {}, hkSpread() {}, hkBranch() {}, hkRift() {}
  });
  a.hkPrepareTank(kind);
  const b = a.hkCut;
  prepare?.(world, a);
  let x, z;
  for (let k = 1; k <= a.hkEnd; ++k) {
    a.hkFrame = k-1;
    root.帧计时器.当前帧数 = k;
    a.hkClock++;
    move?.(player, k, world, a);
    if (a.hkRoom===6 && a.hkKind>0 && a.hkFinalEmpty(a.hkManager, world)) a.hkStandDown();
    if (a.hkKind===-1) break;
    a.hkFrame = k;
    a.hkTankAction({}, k);
    if (k < b.at - 44) continue;
    assert(Number.isFinite(b.x) && Number.isFinite(b.z));
    if (x !== undefined) {
      const step = Math.hypot(b.x - x, 2 * (b.z - z));
      if (k < b.at || k >= b.at + b.span) assert.equal(step, 0);
      assert(step <= 2.200001);
    }
    if (k >= b.at && k < b.at + 24) assert(b.vx < 0);
    x = b.x; z = b.z;
    assert(b.trail.length <= 26);
  }
  assert.equal(hits.length, a.hkHits);
  assert.equal(new Set(hits.map(h => h.name + '/' + h.k)).size, hits.length);
  return (name = 'player') => hits.filter(h => h.name === name).map(h => h.k);
}

const pair = trial(2, (w, a) => {
  assert.deepEqual(Array.from(a.hkShots, p => [p.x, p.at, p.side]), [[860,45,-1],[1100,61,1]]);
  for (const n of [0, 234, 235]) new Unit(w, 'left' + n, 860 - n, 397);
  new Unit(w, 'late', 50, 397);
}, (p, k, w) => { if (k === 73) w.late._x = 860; });
assert.deepEqual(pair('left0'), [57]);
assert.deepEqual(pair('left234'), [75]);
assert.deepEqual(pair('left235'), []);
assert.deepEqual(pair('late').filter(k => k < 149), []);
assert.equal(pair().filter(k => k < 149).length, 1);
assert.equal(pair().filter(k => k >= 149).length, 2);

const idle = trial(4)();
assert.deepEqual(idle, [66,111,156,201]);
const dodge = trial(4, null, (p, k) => { p.Z轴坐标 = Math.min(636,410 + Math.max(0,k-18)*1.8); });
assert.deepEqual(dodge(), []);
const through = trial(4, null, (p, k) => { p._x = 980 + Math.max(0,k-18)*3.1; });
assert.deepEqual(through(), [45]);
const recovered = trial(4, null, (p, k) => { p.Z轴坐标 = Math.min(636,410 + Math.max(0,k-76)*1.8); });
assert.deepEqual(recovered(), [66]);
const separate = trial(4, w => { new Unit(w, 'companion', 980, 410); });
assert.deepEqual(separate('companion'), [66,81,96,111,126,141,156,171,186,201]);

const beams = trial(4, w => {
  for (let i=0; i<7; i++) new Unit(w, 'enemy'+i, 2000+i*10, 550, {是否为敌人:true});
  new Unit(w, 'friend', 1099, 410);
  new Unit(w, 'pet', 1099, 410, {宠物属性:{}});
  new Unit(w, 'safe', 1099, 530, {宠物属性:{}});
  new Unit(w, 'scenery', 1099, 410, {element:true,是否为敌人:true});
  new Unit(w, 'gone', 1099, 410, {hp:0});
  new Unit(w, 'broken', 1099, 410, {dispatcher:null});
});
for (const name of ['friend','pet']) assert.equal(beams(name)[0],45);
for (const name of ['safe','scenery','gone','broken']) assert.deepEqual(beams(name),[]);
for (let i=0; i<7; i++) {
  const seq = beams('enemy'+i);
  assert.equal(seq.length, 6);
  assert.equal(seq[0], 51 + i%3*9);
  for (let j=1; j<seq.length; j++) assert.equal(seq[j]-seq[j-1],27);
}
const enemy = w => new Unit(w, 'target', 2070, 417, {是否为敌人:true});
const changed = trial(4, enemy, (p,k,w) => { if (k===48) w.target.是否为敌人=false; });
assert.deepEqual(changed('target'), []);
const grace = trial(4, (w,a) => { enemy(w); a.hkWaveStart = a.hkClock; });
assert.deepEqual(grace('target'), []);
// 装甲闪光只取触碰当帧的世界坐标。角色移动和换波不得拖动残光或重复提交。
const shells = trial(4, (w,a) => {
  const u = enemy(w);
  u.aabbCollider={top:225};
  a.hkBranch=(g,record,x,z,y,t) => {
    assert(t >= 0 && t < 6);
    assert.equal(y,241);
    assert.equal(z,417);
  };
}, (p,k,w,a) => {
  if (k===52) {
    assert.equal(a.hkCut.flashes.length,1);
    const e=a.hkCut.flashes[0];
    assert.deepEqual([e.x,e.y,e.z,e.t],[2070,241,417,6]);
    w.target._x=2160;
  }
  if (k===53) {
    assert.equal(a.hkCut.flashes[0].x,2070);
    a.hkWaveStart=a.hkClock;
  }
  if (k===54) {
    assert.equal(a.hkCut.flashes.length+a.hkCut.links.length,0);
    assert.equal(a.hkCut.lift,-99);
  }
});
assert.deepEqual(shells('target'),[51]);
const canceled = trial(4, enemy, (p,k,w,a) => {
  if(k===49)w.target.dispatcher={};
  if(k===52)assert.equal(a.hkCut.flashes.length,0);
});
assert(!canceled('target').includes(51));
console.log('HK tank timing, spread, tracking, team exposure, pulse snapshots, canceled drops and wave changes passed.');


// 终战有一段零血退场时间。即使刷怪器仍报剩余 1 台，判定也必须停在最后一台载具退场时。
for (const [kind, at] of [[2,149],[4,45]]) {
  for (const last of [0, at-1, at, at+20, at+21, at+54]) {
    let scene;
    const retire = trial(kind, (w,a) => {
      scene=a;
      a.hkRoom=6; a.hkKind=kind; a.hkAir=false;
      a.hkManager={spawner:{getEnemyCount:()=>1}};
      w.地图={僵尸型敌人场上实际人数:1};
      new Unit(w, 'last', 1860, 510, {是否为敌人:true});
      new Unit(w, 'buddy', 980, 410);
      new Unit(w, 'pet', 980, 410, {是否为敌人:true,宠物属性:{}});
      new Unit(w, 'wreck', 1280, 410, {是否为敌人:true,element:true});
    }, (p,k,w,a) => {
      if(k===last+1)w.last.hp=0;
      if(k>last+1&&a.hkCut)assert.equal(a.hkCut.links.length,0);
    });
    for(const who of ['player','last','buddy','pet'])assert(retire(who).every(k=>k<=last));
    assert.equal(scene.hkKind,-1);
    assert.equal(scene.hkCut,undefined);
    assert.equal(scene.hkQuiet,true);
    assert.equal(scene.hkShots.length,0);
    assert.equal(scene._parent.__hkHoldUntil,undefined);
  }
}
console.log('Final encounter stops on zero live opponents, including a pending last contact.');

// 一根横栏或斜撑可以盖住中心十字的三个点，整块灯罩仍然可见。
const skyline = source('Skyline.as');
const mask = skyline.slice(skyline.indexOf('function hkBehindCover('), skyline.indexOf('function hkPark('))
  .replace(/:(?:MovieClip|Number|Boolean|String|Object|Array|Void)\b/g, '');
function coveredBy(sample, scale) {
  const plate = {width: 900, height: 550, getPixel32(x,y) { return sample(x-400,y-80) ? 0xff000000 : 0; }};
  const a = {hkArtReady:true, hkScale:scale, hkRidge:{_visible:true}, _x:0, _y:-1,
    _parent:{deadbody:{layers:[plate],layerOriginX:0,layerOriginY:0}}};
  vm.runInNewContext(mask, a, {timeout: 1000});
  return a.hkBehindCover(400,81);
}
for (const s of [.82, .9, 1]) {
  assert.equal(coveredBy(() => false, s), false);
  assert.equal(coveredBy((x,y) => Math.abs(y) < 5, s), false);
  assert.equal(coveredBy((x,y) => Math.abs(x) < 5, s), false);
  assert.equal(coveredBy((x,y) => Math.abs(x + y) <= 9, s), false);
  assert.equal(coveredBy((x,y) => x <= 5, s), true);
  assert.equal(coveredBy(() => true, s), true);
}
console.log('HK shoulder visibility passed.');
