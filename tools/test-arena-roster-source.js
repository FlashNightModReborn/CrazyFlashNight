#!/usr/bin/env node
// Executes production arena frame functions after declaration-only type erasure.
// This is a source-level regression, not native AVM1/CS6 proof.
'use strict';
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const assert = require('node:assert/strict'), crypto = require('node:crypto');
const repo = path.resolve(__dirname, '..');
const {eraseDeclaredTypes} = require(path.join(repo, 'tools/fire-cadence/syntax-check.js'));
const relative = 'scripts/逻辑/关卡系统/关卡系统_lsy_场景转换.as';
const option = name => { const i = process.argv.indexOf(name); return i < 0 ? null : process.argv[i + 1]; };
const baseline = option('--baseline');
const bytes = baseline ? require('node:child_process').execFileSync('git',['show',baseline+':'+relative],{cwd:repo}) : fs.readFileSync(path.join(repo, relative)), source = bytes.toString('utf8');
const begin = source.indexOf('_root.角斗场读取单位参数 = function(');
const end = source.indexOf('_root.加载游戏世界人物 = function(', begin);
assert.ok(begin >= 0 && end > begin, 'production source boundaries exist');
const projected = eraseDeclaredTypes(source.slice(begin, end)).source;
const script = new vm.Script(projected, {filename:relative + ' (source projection, not AVM1)'});
const checks = [];
function check(name, condition) { assert.ok(condition, name); checks.push(name); }
function fixture(size, failCount = 0, throws = false) {
  const control = {attempts:0, failCount, throws, spawns:[], notices:[], traces:[]};
  const world = {地图:{僵尸型敌人总个数:0}, getNextHighestDepth(){return control.attempts + 1;},
    createEmptyMovieClip(name) { const clip = {removeMovieClip(){delete world[name];}}; world[name] = clip; return clip; }};
  const root = {gameworld:world, 兵种库:{probe:{兵种名:'native-probe'}}, duplicateOf:structuredClone,
    最上层发布文字提示(message){control.notices.push(message);},
    加载游戏世界人物(id,name,depth,init){control.attempts++; if(control.throws)throw Error('fixture unknown');
      if(control.failCount > 0){control.failCount--;return undefined;}
      const unit = {...init}; world[name] = unit; control.spawns.push({id,name,marker:init.fixtureOrder}); return unit;}};
  const wave = {finishRequirement:0};
  const org = {flashNight:{arki:{scene:{WaveSpawner:{instance:wave}},merc:{ArenaController:{evaluateLiveSpawnPoint(x,y){return{x,y};}}}},gesh:{object:{ObjectUtil:{cloneParameters:Object.assign}}}}};
  const context = vm.createContext({_root:root,org,random:()=>0,trace:value=>control.traces.push(value)});
  script.runInContext(context);
  const f = {root,world,wave,control,start(count){root.角斗场roster阵容=Array.from({length:count},(_,i)=>({兵种:'probe',等级:1,Parameters:{fixtureOrder:i}}));root.加载角斗场怪物(1040,435);},
    tick(n){for(let i=0;i<n;i++){const clock=root.角斗场roster状态.clock;if(clock)clock.onEnterFrame();}},
    kill(n){world.地图.僵尸型敌人总个数=-n;}};
  f.start(size); return f;
}
for(const size of [12,13,24,32]) {
  const f=fixture(size),r=f.root,s=r.角斗场roster状态;
  check(size+' first twelve',s.已生成数===12&&s.待刷索引===12&&r.角斗场roster当前活体数()===12);
  if(size>12){check(size+' pending freezes victory',f.wave.finishRequirement===-99999);f.kill(5);f.tick(10);check(size+' no refill above six',s.已生成数===12);}
  let dead=0,loops=0;
  while(s.待刷索引<size&&loops++<8){dead+=6;f.kill(dead);f.tick(10);check(size+' refill stays within twelve at '+dead,r.角斗场roster当前活体数()<=12);}
  check(size+' full ordered roster',s.待刷索引===size&&s.生成序号===size&&f.control.spawns.length===size&&f.control.spawns.every((unit,i)=>unit.marker===i));
  check(size+' complete threshold',s.clock===undefined&&f.wave.finishRequirement===-size);
}
{
  const f=fixture(24,1),r=f.root,s=r.角斗场roster状态;
  check('false retains pending index and serial',s.待刷索引===0&&s.生成序号===0&&s.连续失败数===1&&f.wave.finishRequirement===-99999&&s.clock);
  f.tick(9);check('no retry before existing clock interval',f.control.attempts===1);
  f.tick(1);check('retry succeeds at next interval',s.待刷索引===12&&s.连续失败数===0&&f.control.attempts===13);
  f.kill(6);f.tick(10);f.kill(12);f.tick(10);
  check('failed-first entire roster preserves order exactly once',s.待刷索引===24&&s.生成序号===24&&f.control.attempts===25&&f.control.spawns.every((unit,i)=>unit.marker===i)&&f.wave.finishRequirement===-24);
}
{
  const f=fixture(24,100),r=f.root,s=r.角斗场roster状态;f.tick(20);
  check('persistent false stops after three attempts',f.control.attempts===3&&s.生成受阻===true&&s.clock===undefined&&s.待刷索引===0&&s.生成序号===0&&f.wave.finishRequirement===-99999&&f.control.notices.length===1);
  r.角斗场roster启动补刷时钟();r.角斗场roster补刷(false);r.角斗场roster补刷(true);f.tick(100);
  check('blocked state cannot start another clock or spawn',f.control.attempts===3&&s.clock===undefined&&f.control.notices.length===1);
  f.control.failCount=0;f.start(13);
  check('new start clears blocked state',r.角斗场roster状态.生成受阻===false&&r.角斗场roster状态.连续失败数===0&&r.角斗场roster状态.待刷索引===12&&r.角斗场roster状态.clock);
}
{
  const f=fixture(24,0,true),r=f.root,s=r.角斗场roster状态;
  r.角斗场roster启动补刷时钟();r.角斗场roster补刷(false);f.tick(100);
  check('unknown exception stops immediately without retry',f.control.attempts===1&&s.生成受阻===true&&s.clock===undefined&&s.待刷索引===0&&s.生成序号===0&&f.wave.finishRequirement===-99999);
}
const report={suite:'arena-roster-production-source-smoke',passed:true,checks:checks.length,source:relative,sha256:crypto.createHash('sha256').update(bytes).digest('hex'),assertions:checks,
 limits:['Executes the real production frame functions after declaration-only type erasure in Node VM. MovieClip, attach, random, clone and formation-coordinate edges are in-memory doubles. No duplicate roster/refill rule oracle.', 'Does not compile AS2, execute AVM1, load real SWF/linkage or validate native artwork. Native focused suite and real Launcher checks remain required.']};
if (option('--out')) fs.writeFileSync(path.resolve(option('--out')), JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
