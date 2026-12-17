// 远处的载具不发近身动作声。镜头内有多辆时，只合并同一声音的相邻触发。
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const kit = path.resolve(__dirname,'..');
const art = path.resolve(kit,'../../flashswf/arts/new');
const read = f => fs.readFileSync(f, 'utf8');
const calls = [];
const world = {_x:-360, _xscale:80};
const r = {gameworld:world, 帧计时器:{当前帧数:0}, 播放音效(id){calls.push(id);}};
const cue = vm.runInNewContext(
  read(path.join(kit,'VehicleSound.as')).replace(/:(String|Number|Void|MovieClip|Object)\b/g,'') + '\nvehicleCue',
  {_root:r, Stage:{width:960}, _global:{ASSetPropFlags(){}}});
const near = {_parent:world, _x:480}, other = {_parent:world, _x:1500};
const id = 'dz_leg.wav';
for(const [host,key,value] of [[r,'暂停',true],[r,'场景转换中',true],
  [world,'__stageIntroExecutionHeld',true],[world,'__combatAdmitted',false],[world,'关卡结束',true]]){
  host[key]=value;
  cue.call(near,id);
  delete host[key];
}
cue.call({_parent:{}, _x:530},id);
cue.call(near,id,2,200);
cue.call(other,id,2,1810);
assert.deepEqual(calls,[]);
cue.call(near,id,10);
cue.call(other,id,10);
cue.call(near,'dz_servo.wav');
r.帧计时器.当前帧数=9;cue.call(other,id,10);
r.帧计时器.当前帧数=10;cue.call(other,id,10);
assert.deepEqual(calls,[id,'dz_servo.wav',id]);
other._x=2110;
cue.call(other,'dz_arc.wav',3,900);
assert.equal(calls.at(-1),'dz_arc.wav');
r.帧计时器.当前帧数=0;cue.call(near,id);
assert.equal(calls.length,5);

for(const bike of [true,false]){
  const proto = bike?'终结者猎杀摩托-怪物版':'天网T7T蜘蛛机甲-R01';
  const rig = bike?'Codex猎杀摩托素材':'Codex蜘蛛机甲素材';
  const file = bike?'敌人-终结者猎杀摩托.xml':'敌人-天网T7T蜘蛛机甲.xml';
  const sheet = JSON.parse(read(path.join(art,'Codex素材源稿',proto,'combat-events.json')));
  const unit = read(path.join(art,rig,'LIBRARY',file));
  const names = {登场:'motoSkills.enter',空手跳:'motoSkills.cross',躲闪:'motoCue'};
  let matched=0, skipped=0;
  for(const [tag,action] of Object.entries(sheet.actions)){
    const prefix = bike?names[tag]:'t7Kit.'+tag;
    for(const e of action.events.filter(e=>e.type==='sound')){
      if(!bike&&tag==='空手跑'){
        assert(!unit.includes(prefix+'='));
        skipped++;continue;
      }
      const saw=e.name==='saw_cut';
      const frame=saw?3:e.frame;
      assert(unit.includes(prefix+'.sfx['+frame+']="dz_'),[tag,frame,e.name].join(' '));
      if(saw)assert.equal(unit.match(/dz_saw\.wav/g).length,1);
      matched++;
    }
  }
  assert.equal(skipped,bike?0:2);
  assert.equal(matched,bike?8:20);
  assert.equal(matched+skipped,sheet.event_counts.sound);
  assert(!unit.includes('\\n'+(bike?'motoCue':'t7Kit')));
}
console.log('Vehicle cue checks passed. Visibility, pause, turnover, 28 active and 2 unused sound markers.');
