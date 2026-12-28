'use strict';
// Complements the combat suites: actual XML -> boot include -> equipment lifecycle
// loader -> real controller/binding. This is source execution, not a Flash boot.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const vm = require('node:vm');
const crypto = require('node:crypto');
const {fixture, flashClip} = require('./issue462-xpml-a24.cjs');
const {ROOT} = require('../issue462/as2-runtime.cjs');
const {eraseTypes} = require('../cf6-soldier-assets/offline/as2-source');
const inputs = new Map(), rows = [];
let assertions = 0;
function read(file) {
  const bytes=fs.readFileSync(path.join(ROOT,file));
  inputs.set(file,crypto.createHash('sha256').update(bytes).digest('hex'));
  return bytes.toString('utf8').replace(/^\uFEFF/,'');
}
function check(ok,label) { assert.ok(ok,label); ++assertions; }
const itemFiles=['data/items/武器_长枪_发射器.xml','data/items/武器_长枪_狙击步枪.xml','data/items/武器_长枪_突击步枪.xml','data/items/武器_长枪_压制机枪.xml'];
itemFiles.forEach(read);
const items=JSON.parse(cp.execFileSync('python',['-c',String.raw`
import json,sys,xml.etree.ElementTree as E
names=['XPML21 火箭发射器','XPML21 制导火箭发射器','A-24 毁灭者','XL2 激光枪','XL2 死亡激光枪','SBC 大炮','混沌使者','王国毁灭者']
def value(e):
    if len(e): return {c.tag:value(c) for c in e}
    text=(e.text or '').strip()
    try: return float(text) if '.' in text else int(text)
    except ValueError: return text
found=[value(x) for f in sys.argv[1:] for x in E.parse(f).getroot().findall('item') if x.findtext('name') in names]
assert len(found)==8
print(json.dumps(found,ensure_ascii=False))
`,...itemFiles],{cwd:ROOT,encoding:'utf8'}));
const lifecycle='scripts/逻辑/单位函数/单位函数_fs_装备生命周期配置.as';
const installers=['scripts/逻辑/装备函数/萨姆武器组.as','scripts/逻辑/装备函数/SBC大炮.as'];
const frame37=read('scripts/asLoaderManifest/frame37.as');
const master=read('scripts/asLoaderManifest/_collapsed_frame.as');
const symbol=read('scripts/asLoader/LIBRARY/asLoader.xml');
const definitions=[...symbol.matchAll(/#include\s+"\.\.\/asLoaderManifest\/([^"]+)"/g)].map(m=>read('scripts/asLoaderManifest/'+m[1]));
for(const p of installers) {
  const include='#include "../'+p.replace(/^scripts\//,'')+'"';
  check(frame37.includes(include),p+' source boot registration');
  check(master.includes(include),p+' collapsed boot registration');
  check(definitions.filter(s=>s.includes(include)).length===1,p+' is included once in published definition frames');
}
check(definitions.filter(s=>s.includes('BootSequencer.run(this);')).length===1,'one final production boot sequencer');
const catalog=JSON.parse(read('tools/asloader-modules.json'));
const owners=new Set(['resident','shared','boot'].flatMap(k=>catalog[k].classes));
for(const n of ['CfxBoot','CfxA24Patch','CfxSalvoPatch','CfxXl2Patch','CfxRocketTrailPatch','CfxBeamLightningPatch','CfxSbcPatch','CfxSbcDiag']) {
  check(!owners.has(n)&&!fs.existsSync(path.join(ROOT,'scripts/类定义/'+n+'.as')),n+' retired, not a source shell');
}
for(const n of ['Sam4Xpml21Controller','Sam4PierceDetonate','WeaponFormIntent','Sam4Xl2Controller','Sam4SbcCannonController'])
  check(owners.has('org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.'+n),n+' has production ownership');
function install(f,omitted) {
  const {r,c,rt,load}=f;
  r.主角函数={获取装备主动战技种类:slot=>slot};
  r.按键输入检测=()=>false;
  r.GameInput.pressSerial=0;
  r.gameworld.__worldDepthSpace={isOpen:()=>true}; // world identity port; renderer tests use real allocator
  r.soundEffectManager={playSound(){}};
  const tasks=[];
  r.帧计时器.taskManager={addLifecycleTask:(actor,label,fn,delay,args)=>{tasks.push({actor,label,fn,args});return tasks.length;}};
  r.帧计时器.移除生命周期任务=()=>{};
  load('arki/unit/Action/Shoot/FireCadenceState');
  // The thin source adapter does not execute AS2 imports. Load real newly-owned
  // collaborators explicitly; do not replace audio/render business methods.
  load('arki/render/Sam4DisplayLayer');
  load('arki/audio/Sam4SbcSoundVoice');
  load('arki/render/Sam4SbcFlameVisual');
  for(const name of ['Sam4PierceDetonate','WeaponFormIntent','Sam4Xl2Controller','Sam4SbcCannonController','KeyEdgeTrigger','VisualSync','EquipmentTick'])
    load('arki/unit/UnitComponent/Dressup/EquipmentUtil/'+name);
  load('arki/unit/UnitComponent/Dressup/DressupSubscriber');
  load('arki/render/Sam4DeathRayVisual');
  for(const file of [lifecycle,...installers]) {
    if(file===omitted) continue;
    const source=read(file).replace(/^\s*import\s+[^;]+;/gm,'');
    vm.runInContext(eraseTypes(source),c,{filename:file});
  }
  return tasks;
}
function runItem(item,slot,hero,omitted) {
  const f=fixture(),{r,c}=f,tasks=install(f,omitted);
  const u=flashClip(r.gameworld,'installedUnit');
  Object.assign(u,{hp:100,mp:100,version:1,攻击模式:slot==='长枪'?'长枪':'双枪',空手攻击力:1,
    syncRefs:{},生命周期函数列表:[],主动战技:{},动作A:false,dispatcher:new c.EventDispatcher()});
  r.控制目标=hero?u._name:'anotherPlayer';
  u[slot]={name:item.name,value:{shot:0}};
  u[slot+'数据']=item;
  u[slot+'属性']={...item.data,overload:{}};
  u[slot+'弹匣容量']=item.data.capacity;
  u.man=flashClip(u,'man');
  const skin=flashClip(u,slot+'_引用');skin.动画=flashClip(skin,'动画');skin.枪口位置=flashClip(skin,'枪口位置');
  u.dressupRegistry={'长枪_引用@装扮':{identity:{}}};
  u.长枪射击=()=>true;u.攻击=()=>true;
  r.主角函数.装载生命周期函数.call(u,item.lifecycle,slot);
  const bindings=Object.values(u.__gunLifecycleBindings||{});
  assert.equal(bindings.length,1,'one real lifecycle binding for '+item.name+'/'+slot);
  const binding=bindings[0],ref=binding.ref;
  const group=item.name.startsWith('XPML21')?'xpml':item.name.startsWith('XL2')?'xl2':item.name.startsWith('A-24')?'a24':'sbc';
  const reached=group==='xpml'?ref.xpmlSlot===slot:group==='xl2'?ref.xl2Slot===slot&&ref.gunBinding===binding&&binding.prepareShot===c.Sam4Xl2Controller.prepareShot:
    group==='a24'?ref.devastatorSlot===slot:(slot==='长枪'?ref.sbcCannonController!=null:ref.sbcStageOne!=null);
  if(omitted) return reached;
  check(reached,item.name+'/'+slot+' configured real controller via XML routine');
  check(binding.item===u[slot]&&binding.slot===slot&&c.GunLifecycleBinding.isLive(binding),'actual slot/item ownership');
  check(tasks.length===1&&tasks[0].args[2]===binding,'existing guarded cycle installed');
  if(group==='xl2') check(binding.prepareShot===c.Sam4Xl2Controller.prepareShot,'formal prepare/commit seam registered');
  if(group==='xpml'&&slot==='长枪') check(u.__sam4Xpml21===ref,'long-gun skill owner installed');
  if(group==='xpml'&&slot!=='长枪') check(u.__sam4Xpml21===undefined,'borrowed/dual slot gets no main-slot active skill authority');
  // AVM1 permits an undefined.shot lookup. JS does not; an empty map preserves
  // that no-entry cleanup branch for bindings without a prepareShot consumer.
  if(binding.shotBindings==null) binding.shotBindings={};
  // The real cleanup records are called in reverse order, then called again to
  // exercise idempotence. No test-specific dispose method bypasses the contract.
  for(let repeat=0;repeat<2;repeat++) for(const cleanup of u.生命周期函数列表.slice().reverse()) cleanup.动作(cleanup.额外参数);
  check(!c.GunLifecycleBinding.isLive(binding)&&u.dispatcher._subCount===0,'retirement removes binding and exact subscriptions');
  rows.push({item:item.name,slot,actor:hero?'player':'mercenary',controller:group,result:'pass'});
  for(const source of f.rt.sources) inputs.set(source.path,source.sha256);
  return true;
}
for(const item of items.filter(x=>!['混沌使者','王国毁灭者'].includes(x.name)))
  for(const [slot,hero] of [['长枪',true],['长枪',false],['手枪',false],['手枪2',false]]) runItem(item,slot,hero);
for(const file of installers) {
  const item=items.find(x=>file.endsWith('/SBC大炮.as')?x.name==='SBC 大炮':x.name==='XPML21 制导火箭发射器');
  check(!runItem(item,'长枪',false,file),'missing installer mutation is observed, despite class still existing');
}
function runIndependentTurretBoot() {
  const f=fixture(),{r,c,rt}=f,loadedMovies=[];
  c._global.org=c.org;
  r.装备生命周期函数={existing:function(){}};
  const existingLife=r.装备生命周期函数.existing,existingSkill=r.主动战技函数.长枪.制导火箭;
  const create=r.createEmptyMovieClip;
  r.createEmptyMovieClip=function(name,depth){
    const clip=create.call(this,name,depth);
    clip.loadMovie=url=>loadedMovies.push(String(url)); // native SWF/audio loader port
    return clip;
  };
  let forwarded;
  const receipt={rounds:0},bullet={fixture:true};
  r.子弹区域shoot传递=function(prop,shotReceipt){forwarded=[prop,shotReceipt];return bullet;};
  for(const name of ['CfxAncientTurretPatch','CfxAncientBoot'])rt.load('scripts/类定义/'+name+'.as');
  c.CfxAncientBoot.main(r);
  const poll=r.__cfxAncientPoll;
  check(poll&&typeof poll.onEnterFrame==='function','independent boot installs the retained turret watchdog');
  poll.onEnterFrame();
  for(const item of items.filter(x=>['混沌使者','王国毁灭者'].includes(x.name))){
    const life=item.lifecycle.attr_0;
    check(typeof r.装备生命周期函数[life.init.initRoutines]==='function',item.name+' actual XML init is installed by independent main');
    check(typeof r.装备生命周期函数[life.cycle.cycleRoutines]==='function',item.name+' actual XML cycle is installed by independent main');
    const skill=r.主动战技函数.长枪[item.name+'炮塔'];
    check(skill&&skill.原子释放===true&&typeof skill.释放==='function',item.name+' ordinary deploy descriptor survives Sam4 retirement');
    rows.push({item:item.name,entry:'CfxAncientBoot.main -> poll -> registerAll',result:'pass',nativeExecuted:false});
  }
  const gate=r.子弹区域shoot传递;
  c.CfxAncientBoot.main(r);poll.onEnterFrame();
  check(r.__cfxAncientPoll===poll&&r.子弹区域shoot传递===gate,'repeated main does not duplicate independent poll or sender gate');
  check(r.装备生命周期函数.existing===existingLife&&r.主动战技函数.长枪.制导火箭===existingSkill,'turret registration preserves existing Sam4 and unrelated registrations');
  const prop={发射者:'ordinary-npc',子弹种类:'普通子弹'};
  check(r.子弹区域shoot传递(prop,receipt)===bullet&&forwarded[0]===prop&&forwarded[1]===receipt,'retained turret gate forwards exact formal shotReceipt for non-target shot');
  check(!c.CfxSalvoPatch&&!c.CfxSbcPatch&&!c.CfxBoot,'turret main executes with no Sam4 legacy class installed');
  check(loadedMovies.length===2&&loadedMovies.every(x=>x.includes('chaos_fire.swf')),'only independent chaos carrier paths requested, no retired Sam4 carrier');
  for(const source of rt.sources)inputs.set(source.path,source.sha256);
}
runIndependentTurretBoot();
const report={schema:'cfn462-production-entry.v1',scope:'real XML, boot wiring and lifecycle/controller source; native timeline and compiler excluded',
  assertions,rows,negativeControls:['omit Sam4 installer','omit SBC installer'],inputs:Object.fromEntries([...inputs].sort())};
console.log(JSON.stringify(report,null,2));
