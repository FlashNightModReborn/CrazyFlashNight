'use strict';
// Source-extracted AS2 projection checks. This is not an AVM1/CS6 receipt.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8').replace(/^\uFEFF/, '');
const stagePath = 'scripts/类定义/org/flashNight/arki/scene/StageManager.as';
const bridgePath = 'scripts/类定义/org/flashNight/arki/weather/WorldLightingBridge.as';
const wavePath = 'scripts/类定义/org/flashNight/arki/scene/WaveSpawner.as';
const stage = read(stagePath), bridge = read(bridgePath), wave = read(wavePath);
let checks = 0;
function check(label, fn) { fn(); checks++; console.log('PASS ' + label); }
// Bound extraction by two existing method declarations, rather than a mirrored oracle.
const projection = bridge.slice(bridge.indexOf('private static function foregroundState()'), bridge.indexOf('public static function publish('))
  .replace('private static function foregroundState()', 'function foregroundState()')
  .replace(/:(?:Object|MovieClip|Number|String|Void)\b/g, '');
assert.match(projection, /^function foregroundState\(\)/);
const init = stage.slice(stage.indexOf('delete gameworld.__mapForeground;'), stage.indexOf('        focusScope =', stage.indexOf('delete gameworld.__mapForeground;')));
assert.ok(init.length > 100 && init.length < 1500);
function environment() {
  const world = {场景背景url:'gk15_5_BG.swf'};
  const state = {world, visited:0, roots:[], binds:[]};
  const context = {
    _ready:true, _root:{gameworld:world, 当前关卡名:'演出甲'},
    _global:{ASSetPropFlags() {}}, gameworld:world, currentStage:0,
    basicInfo:{Background:'gk15_5_BG.swf', Foreground:'author-static'}, isWarlordAction:false,
    org:{flashNight:{arki:{render:{BulletVisualProbe:{nativeEpoch:()=>17}, CombatFxBridge:{lightTick:()=>120}},
      hud:{FocusTargetHudService:{visitRosterBindings(w, fn) { state.visited++; assert.equal(w,world); state.binds.forEach(b=>fn(...b)); }}}}}}
  };
  vm.createContext(context); vm.runInContext(projection,context);
  state.context=context;
  state.initialize=()=>vm.runInContext(init,context);
  state.snapshot=()=>context.foregroundState();
  return state;
}
check('changed AS2 keeps exactly one UTF-8 BOM',()=>{
  for(const p of [stagePath,bridgePath,'scripts/类定义/org/flashNight/arki/weather/WorldLightingBridgeTest.as']) {
    const b=fs.readFileSync(path.join(root,p));assert.equal(b.subarray(0,3).toString('hex'),'efbbbf');assert.notEqual(b.subarray(3,6).toString('hex'),'efbbbf');
  }
});
check('native runner expectation follows the straight-line AS2 suite assertions',()=>{
  const suite=read('scripts/类定义/org/flashNight/arki/weather/WorldLightingBridgeTest.as');
  const assertions=[...suite.matchAll(/^\s*check\(/gm)].length;
  const runner=read('scripts/run-world-lighting-tests.ps1');
  const matches=[...runner.matchAll(/WorldLightingBridgeTest Tests Passed: (\d+)/g)];
  assert.ok(assertions>0);assert.equal(matches.length,1);assert.equal(Number(matches[0][1]),assertions);
});
check('unconfigured room retires previous cue',()=>{const s=environment();s.initialize();delete s.context.basicInfo.Foreground;s.initialize();assert.equal(s.world.__mapForeground,undefined);});
check('new author profile needs no AS2 whitelist',()=>{const s=environment();s.initialize();assert.equal(s.world.__mapForeground.profile,'author-static');assert.equal(s.world.__mapForeground.started,0);});
check('stage and zero-based room are captured separately from background',()=>{const s=environment();s.context.currentStage=4;s.initialize();const q=s.snapshot();assert.equal(q.stage,'演出甲');assert.equal(q.room,4);assert.equal(q.url,'gk15_5_BG.swf');});
check('shared map can select different performance without new code',()=>{const s=environment();s.initialize();s.context._root.当前关卡名='演出乙';s.context.basicInfo.Foreground='author-parallax';s.initialize();const q=s.snapshot();assert.equal(q.stage,'演出乙');assert.equal(q.profile,'author-parallax');});
check('warlord world stays outside optional stage cue',()=>{const s=environment();s.initialize();s.context.isWarlordAction=true;s.initialize();assert.equal(s.world.__mapForeground,undefined);});
check('pre-wave static cue projects with wave zero and initialized clock',()=>{const s=environment();s.initialize();const q=s.snapshot();assert.equal(q.wave,0);assert.equal(q.started,0);assert.equal(q.epoch,17);assert.equal(s.visited,0);});
check('not-ready scene suppresses cue without mutating retained pixels',()=>{const s=environment();s.initialize();s.context._ready=false;assert.equal(s.snapshot(),null);assert.ok(s.world.__mapForeground);assert.equal(s.world._visible,undefined);});
check('different stage rejects stale cue',()=>{const s=environment();s.initialize();s.context._root.当前关卡名='另一关';assert.equal(s.snapshot(),null);assert.equal(s.visited,0);});
check('different background rejects stale cue',()=>{const s=environment();s.initialize();s.world.场景背景url='gk92_BG.swf';assert.equal(s.snapshot(),null);});
check('no cue projects null',()=>{const s=environment();assert.equal(s.snapshot(),null);});
check('signals follow configured room, independent of profile id',()=>{const s=environment();s.initialize();s.world.__mapForeground.wave=1;s.binds=[[{hp:10,focusHudLabel:'吉他'},'boss','a'],[{hp:10,focusHudLabel:'键盘'},'boss','b'],[{hp:0,focusHudLabel:'主唱'},'boss','c'],[{hp:10,focusHudLabel:'主唱'},'mercenary','d']];assert.equal(s.snapshot().members,5);assert.equal(s.visited,1);});
check('projection does not advance time while paused or repeatedly observed',()=>{const s=environment();s.initialize();const before=JSON.stringify(s.world.__mapForeground);s.snapshot();s.snapshot();assert.equal(JSON.stringify(s.world.__mapForeground),before);});
check('actual wave-start hook supplies the shared logical clock',()=>{const s=environment();s.initialize();s.context.currentWave=2;const start=wave.indexOf('        if (gameworld.__mapForeground != undefined) {');const end=wave.indexOf('        gameworld.dispatcher.publish("WaveStarted"',start);assert.ok(start>0&&end>start);vm.runInContext(wave.slice(start,end),s.context);assert.equal(s.snapshot().wave,3);assert.equal(s.snapshot().started,120);});
check('final-wave end signal remains optional and observational',()=>{const s=environment();s.initialize();s.context.currentWave=2;s.context.totalWave=3;const start=wave.indexOf('        if (gameworld.__mapForeground != undefined && currentWave + 1 >= totalWave) {');const end=wave.indexOf('        gameworld.dispatcher.publish("WaveFinished"',start);assert.ok(start>0&&end>start);vm.runInContext(wave.slice(start,end),s.context);assert.equal(s.snapshot().ended,true);});
function roomBasics(file) {
  const { parseXml } = require('./fontctl/lib/xml.js');
  const doc = parseXml(read(file), file, { allowUnicodeNames: true });
  return doc.children.filter(n => n.name === 'SubStage').map(n => n.children.find(c => c.name === 'BasicInformation'));
}
function values(node, name) { return node.children.filter(n => n.name === name).map(n => n.text.trim()); }
check('three accepted room choices are unchanged',()=>{
  for(const [file,room,profile] of [['data/stages/基地车库/摇滚公园.xml',4,'concert'],['data/stages/副本任务/堕落城的骚动.xml',0,'riot'],['data/stages/地下2层/深入禁区.xml',3,'overpass']]) {
    assert.deepEqual(values(roomBasics(file)[room], 'Foreground'), [profile]);
  }
});
check('original type-92 rooms have no implicit native foreground binding',()=>{
  const basics=roomBasics('data/stages/副本任务/92式装甲副本.xml');
  const rooms=JSON.parse(read('data/environment/foreground/catalog.json')).rooms;
  const original=['gk24_2_BG.swf','gk24_3_BG.swf','禁区大钻头入口_BG.swf','92副本内部.swf'];
  for (const [room,background] of original.entries()) {
    assert.deepEqual(values(basics[room], 'Background'), ['flashswf/backgrounds/'+background]);
    assert.deepEqual(values(basics[room], 'Foreground'), []);
    assert.equal(rooms.some(r=>r.stage==='92式装甲副本' && r.room===room),false);
  }
});
console.log(JSON.stringify({suite:'map-foreground-bridge',passed:checks,evidence:'AS2 source extracted into Node; not native AVM1'}));
