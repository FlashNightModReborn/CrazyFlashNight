'use strict';
// Execute production AS2 bodies through the existing #462 host ports.
// The display port is not AVM1: native path rebinding, pixels, audio and timing remain NOT_RUN.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const crypto = require('node:crypto');
const {ROOT, expandIncludes} = require('../issue462/as2-runtime.cjs');
const {createDisplayPort, adaptMovieClipType} = require('../issue462/flash-display-port.cjs');
const {fixture: rays, installRayPipeline} = require('../tests/issue462-xl2.cjs');
const {trails, productionFixture} = require('../tests/issue462-xpml-a24-trail.cjs');
const P = 'scripts/类定义/org/flashNight/';
const history = {
  formal: '93a94c570c62e90c83c56c76a77727ea154ef7c7',
  restored: '97abd7f3f5e96d49eb0485c3469dc61ae9096ddb',
  frozen: '18750bf6eb399d6aa5d4b982e82d984c2e31c8ec'
};
const output = path.resolve(ROOT, process.env.CFN541_RENDER_OUTPUT || 'tmp/issue541-rendering');
const candidateOnly = process.argv.includes('--candidate-only');
fs.mkdirSync(output, {recursive:true});
const rows = [], sources = new Map(), counts = {assertions:0, mutationsKilled:0};
let sequence = 0;
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function check(value, label) { assert.ok(value, label); counts.assertions++; }
function equal(a, b, label) { assert.deepEqual(a, b, label); counts.assertions++; }
function near(a, b, label) { check(Number.isFinite(a) && Math.abs(a-b)<1e-7, label+': '+a+' / '+b); }
function test(name, action) {
  try { const detail=action(); rows.push({name, status:'PASS', detail}); console.log('PASS '+name); }
  catch(error) { rows.push({name, status:'FAIL', error:String(error.stack)}); console.error('FAIL '+name+'\n'+error.stack); }
}
function historicalTest(name, action) {
  if(candidateOnly) { rows.push({name,status:'SKIPPED_HISTORY',reason:'candidate-only mode: shallow CI checkout'});console.log('SKIPPED_HISTORY '+name); }
  else test(name,action);
}
function record(f) { for(const s of f.rt.sources) sources.set(s.path+':'+s.sha256,s); }
function historicalPathExists(ref, relative, repository=ROOT, env=process.env) {
  // Tree membership and blob availability are different in a partial clone.
  // An unreadable ref/tree is an error, never evidence of source absence.
  const entries=cp.execFileSync('git',['ls-tree','--full-tree','-z',ref,'--',relative],
    {cwd:repository,env,stdio:['ignore','pipe','pipe']}).toString('utf8').split('\0');
  return entries.some(entry=>entry.slice(entry.indexOf('\t')+1)===relative);
}
function historicalBytes(ref, relative, repository=ROOT, env=process.env) {
  return cp.execFileSync('git',['show',ref+':'+relative],{cwd:repository,env,stdio:['ignore','pipe','pipe']});
}
function loadCopy(f, relative, {ref, mutate}={}) {
  const bytes = ref ? historicalBytes(ref,relative) : fs.readFileSync(path.join(ROOT,relative));
  let text = bytes.toString('utf8');
  if(mutate) text = mutate(text.replace(/\r\n/g,'\n'));
  // A copied mutant keeps the original class's relative include authority.
  // Reuse the existing literal macro expander; never invent macro constants.
  text = expandIncludes(text, target => {
    const local=path.posix.normalize(path.posix.join(path.posix.dirname(relative),target));
    const exists=ref ? historicalPathExists(ref,local)
      : fs.existsSync(path.join(ROOT,local));
    const input=exists ? local : 'scripts/macros/'+path.posix.basename(target);
    check(input.startsWith('scripts/类定义/') || input.startsWith('scripts/macros/'),'copied source include stays in declared source roots');
    const macro=ref ? historicalBytes(ref,input) : fs.readFileSync(path.join(ROOT,input));
    sources.set((ref||'candidate')+':'+input,{path:input,sourceRef:ref||'working-tree',sha256:hash(macro),mutation:false});
    return macro.toString('utf8').replace(/^\uFEFF/,'');
  });
  const target = path.join(output,'source-copies',String(++sequence),path.basename(relative));
  fs.mkdirSync(path.dirname(target),{recursive:true}); fs.writeFileSync(target,text);
  sources.set((ref||'candidate')+':'+relative,{path:relative,sourceRef:ref||'working-tree',sha256:hash(bytes),mutation:!!mutate});
  return f.rt.load(path.relative(ROOT,target));
}
function layerFixture(mutate) {
  const f=rays();
  if(mutate) loadCopy(f,P+'arki/render/Sam4DisplayLayer.as',{mutate});
  else f.rt.load(P+'arki/render/Sam4DisplayLayer.as');
  f.zone=f.r.gameworld.createEmptyMovieClip('子弹区域',4095);
  f.layer=f.c.Sam4DisplayLayer; record(f); return f;
}
function effectPort(f) {
  const effects=f.r.gameworld.createEmptyMovieClip('效果',1048000), calls=[];
  f.r.是否视觉元素=true; f.c.Stage={width:10000,height:10000};
  f.r.gameworld._x=100;f.r.gameworld._y=100; // keep the authored negative muzzle offset inside the viewport
  // Asset playback is the only port here; EffectSystem allocation/count/recycle code is production.
  effects.attachMovie=function(linkage,name,depth) {
    equal(linkage,'铁枪能量弹枪火','exact authored muzzle linkage');
    const mc=this.createEmptyMovieClip(name,depth);mc.effectType=linkage;calls.push(mc);return mc;
  };
  f.rt.setPackage('org.flashNight.arki.render.CombatFxBridge',{tryEffectShake(){},tryImpact(){return false;}});
  f.rt.setPackage('org.flashNight.arki.render.EquipmentLightBridge',{registerEffect(){}});
  f.rt.load(P+'arki/component/Effect/EffectSystem.as');f.c.EffectSystem.initializeEffectPool();
  return {effects,calls};
}
function assertLayerFallback(f) {
  f.zone._rotation=31;
  const original=f.r.gameworld.子弹区域;
  equal(f.layer.projectileHost(f.r.gameworld),original,'transformed zone keeps logical coordinate authority');
  equal(f.r.gameworld.子弹区域,original,'selection never mutates global zone');
}
function assertLayerLeaseReuse(f) {
  const depths=new Set();
  for(let i=0;i<120;i++) {
    const layer=f.layer.projectileHost(f.r.gameworld);
    check(layer!==f.zone,'vanished exact lease is reclaimed before the next allocation');
    depths.add(layer.getDepth());layer.removeMovieClip();f.tick();
  }
  equal(depths.size,1,'recreated presentation owner reuses one formal address');
  equal(f.layer.getStats(f.r.gameworld).admitted,120,'admission denominator survives local layer recreation');
}
function assertFlameDegrades(f, remove) {
  const x=f.sbcBullet(3);f.flame.bind(x.b,x.state);const rec=x.state.flameVisual,root=rec.root,scale=x.b.球体._yscale;
  if(remove)root.removeMovieClip();else root.__sam4SbcFlameOwner={foreign:true};
  f.flame.update(x.b,x.state); // same effective frame: ownership repair must not wait for a clock edge
  equal([f.flame.getStats(f.r.gameworld).active,x.b.烈焰层._currentframe,x.b.球体._yscale],[0,3,scale],
    'lost dynamic display restores authored stage without shrinking live projectile');
  check(x.state.flameVisual===rec && !rec.live,'live owner remains available for later explicit cleanup');
  equal([f.flame.getStats(f.r.gameworld).fallback,f.flame.getStats(f.r.gameworld).degraded],[1,1],
    'degraded presentation is counted against the original request');
  if(!remove)check(root._parent!=null,'foreign same-name display is not removed');
  f.flame.dispose(x.state);equal(f.flame.getStats(f.r.gameworld).active,0,'fallback disposal cannot double-release active budget');
}
function assertOneMuzzle(f) {
  const a=f.actor({ray:true});
  f.beam(a,500,0); // establish the shared ground ray layer first
  const visual=f.c.Sam4DeathRayVisual,layer=visual.state.layer,calls=[];
  layer.attachMovie=function(linkage,name,depth) {
    const mc=this.createEmptyMovieClip(name,depth);mc.linkage=linkage;mc.gotoCalls=0;
    const play=mc.gotoAndPlay;mc.gotoAndPlay=function(frame){this.gotoCalls++;return play.call(this,frame);};
    calls.push(mc);return mc;
  };
  const bullet=f.beam(a,600,0);f.beam(a,800,0,bullet);f.tick();f.beam(a,900,0,bullet);
  equal(calls.length,1,'persistent endpoints have one real muzzle transaction');
  equal(calls[0].linkage,'铁枪能量弹枪火','exact authored muzzle linkage');
  equal(calls[0].gotoCalls,1,'persistent segments do not replay the muzzle');
  return {a,bullet,port:{calls}};
}
function killed(name, action) {
  let detected=false;try{action();}catch(e){if(e instanceof assert.AssertionError)detected=true;else throw e;}
  check(detected,name+' is rejected by the external invariant');counts.mutationsKilled++;
}
function flameFixture(mutate) {
  const f=rays();
  if(mutate)loadCopy(f,P+'arki/render/Sam4SbcFlameVisual.as',{mutate});
  else f.rt.load(P+'arki/render/Sam4SbcFlameVisual.as');
  f.flame=f.c.Sam4SbcFlameVisual;f.tick();let serial=0;
  const shooter=f.r.gameworld.createEmptyMovieClip('sbcShooter',20);
  shooter.man=shooter.createEmptyMovieClip('man',1);shooter.man._height=120;
  f.sbcBullet=(stage=3)=>{
    const b=f.r.gameworld.createEmptyMovieClip('shell'+(++serial),100+serial);
    Object.assign(b,{samChargeStage:stage,sam4BallRadius:22,发射者名:'sbcShooter',xmov:30,ymov:0});
    b.烈焰层=b.createEmptyMovieClip('烈焰层',1);b.烈焰层.gotoAndStop(stage);
    b.球体=b.createEmptyMovieClip('球体',2);b.球体._height=44;
    b.area=b.createEmptyMovieClip('area',3);b.area._xscale=b.area._yscale=40;
    const state={done:false,phase:0,distance:700};b.__sam4Sbc=state;
    return {b,state};
  };
  f.shooter=shooter;return f;
}

function optionalDisplayFixture(mutateInitializer) {
  const f=productionFixture();
  // The older sender fixture intentionally stubs the unit-bullet depth manager.
  // Use the existing display port + real world allocator for optional-host tests.
  const display=createDisplayPort(),attach=f.r.gameworld.子弹区域.attachMovie;
  f.c.MovieClip=display.MovieClip;f.c.__flashType=display.type;
  display.MovieClip.prototype.attachMovie=attach;
  const displayRoot=new display.MovieClip(undefined,'_root',0);
  f.r.gameworld=displayRoot.createEmptyMovieClip('gameworld',1);
  f.r.gameworld.createEmptyMovieClip('子弹区域',4095);
  f.r.gameworld.createEmptyMovieClip('效果',1048000);
  loadCopy(f,P+'gesh/depth/WorldDepthSpace.as',{mutate:adaptMovieClipType});
  loadCopy(f,P+'gesh/depth/DepthManager.as',{mutate:adaptMovieClipType});
  const space=new f.c.WorldDepthSpace(f.r.gameworld);
  f.c.DepthManager.instance=new f.c.DepthManager(f.r.gameworld,undefined,undefined,undefined,space);
  const {u}=f.actor();u.方向='右';u.命中率=100;
  if(mutateInitializer)loadCopy(f,P+'arki/bullet/BulletComponent/Init/BulletInitializer.as',{mutate:mutateInitializer});
  const loader=new f.c.AttributeLoader();
  f.configure=(name,value)=>{f.c.BulletInitializer.attributeMap[name]=loader.load({name,attribute:{displayLayer:value}});};
  f.send=(name,bag)=>{
    bag=bag||{子弹威力:100,子弹速度:40,霰弹值:1,子弹散射度:0,发射者:u._name,
      shootX:12,shootY:0,shootZ:100,声音:'',发射效果:''};
    bag.子弹种类=name;return {bag,bullet:f.r.子弹区域shoot传递(bag)};
  };
  return f;
}

function assertDisplayReuse(f) {
  f.configure('作者对照弹','Overlay');
  const selected=f.send('作者对照弹');
  check(selected.bullet._parent!==f.r.gameworld.子弹区域,'data opt-in reaches the bounded world owner');
  const ordinary=f.send('普通子弹',selected.bag);
  check(ordinary.bullet._parent===f.r.gameworld.子弹区域,'reused attribute bag cannot carry an old display opt-in');
  check(!Object.prototype.hasOwnProperty.call(ordinary.bag,'displayOverlay'),'ordinary bag has no default-false presentation field');
  return f;
}

test('historical tree presence cannot become absence or macro fallback when a blob is missing',()=>{
  const repository=fs.mkdtempSync(path.join(output,'git-presence-'));
  const env={...process.env,GIT_NO_LAZY_FETCH:'1'};
  for(const key of ['GIT_DIR','GIT_COMMON_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES'])delete env[key];
  const git=args=>cp.execFileSync('git',args,{cwd:repository,env,stdio:['ignore','pipe','pipe']}).toString('utf8').trim();
  const local='scripts/类定义/example/macros/FLAG.as',fallback='scripts/macros/FLAG.as';
  const present='var fixtureValue:Number=1;\n',other='var fixtureValue:Number=2;\n';
  try {
    git(['init','--quiet','--template=']);
    equal(path.resolve(git(['rev-parse','--absolute-git-dir'])),path.join(repository,'.git'),'fixture owns its Git object directory');
    for(const [name,data] of [[local,present],[fallback,other]]) {
      const file=path.join(repository,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,data);
    }
    git(['add','--',local,fallback]);const tree=git(['write-tree']);
    equal(historicalPathExists(tree,local,repository,env),true,'materialized source is present in tree');
    equal(historicalBytes(tree,local,repository,env).toString(),present,'materialized source reads exact bytes');
    const object=git(['rev-parse',tree+':'+local]);
    const blob=path.join(repository,'.git','objects',object.slice(0,2),object.slice(2));
    check(fs.existsSync(blob),'only this fixture loose blob is removed');fs.unlinkSync(blob);
    equal(historicalPathExists(tree,local,repository,env),true,'unmaterialized source remains present in tree');
    const selected=historicalPathExists(tree,local,repository,env)?local:fallback;
    equal(selected,local,'missing local blob cannot choose a different fallback macro');
    let failure;try{historicalBytes(tree,selected,repository,env);}catch(error){failure=error;}
    check(failure && Number.isInteger(failure.status) && failure.status!==0,'present-but-missing blob fails actual source read');
    equal(historicalPathExists(tree,'scripts/absent.as',repository,env),false,'a truly absent path remains absent');
    equal(historicalBytes(tree,fallback,repository,env).toString(),other,'unrelated fallback blob remains intact');
    return {presentBefore:true,presentAfterBlobRemoval:true,actualReadRejected:true,trueAbsent:false,
      fallbackChosen:false,scope:'managed temporary Git repository only'};
  } finally {fs.rmSync(repository,{recursive:true,force:true});}
});

historicalTest('three-way source: restored and frozen wrappers intercept formal/disabled/non-target routes',()=>{
  const observations=[];
  for(const [name,ref] of Object.entries(history)) {
    const f=rays({sourceRef:ref});f.rt.load(P+'arki/render/Sam4DeathRayVisual.as');
    const a=f.actor({ray:true});
    const original=f.c.RayVfxManager.spawnForBullet;
    const absent=!historicalPathExists(ref,'scripts/类定义/CfxBeamLightningPatch.as');
    let captured=0,formal=0;
    if(!absent) {
      const patch=f.rt.load('scripts/类定义/CfxBeamLightningPatch.as');
      f.c._global.org=f.c.org;
      f.c.RayVfxManager.spawnForBullet=function(){formal++;return original.apply(this,arguments);};
      patch.onBeam=()=>{captured++;}; // terminal drawing port only; install/wrapper is original AS2
      check(patch.tryInstall(),'restored wrapper actually installs');
      f.beam(a,500,0,{子弹种类:'unrelated-green-prism'});
      f.c.org.flashNight.arki.render.WorkerProjectionPolicy.isNone=()=>true;
      f.beam(a,500,0);
      equal([captured,formal],[2,0],'color and disabled projection both bypass formal authority');
    } else {
      f.beam(a,500,0,{子弹种类:'unrelated-green-prism'});
      equal(f.c.RayVisualBridge.getStats().active,1,'formal non-target stays on native route');
    }
    observations.push({name,ref,wrapperPresent:!absent,captured,formal});record(f);
  }
  return observations;
});

historicalTest('frozen factory wrapper creates two independent trail owners on one real factory projectile',()=>{
  const f=productionFixture(), patch=loadCopy(f,'scripts/类定义/CfxRocketTrailPatch.as',{ref:history.frozen});
  f.c._global.org=f.c.org;check(patch.tryInstall(),'real restored factory wrapper installs');
  const {u}=f.actor();u.方向='右';u.命中率=100;
  const b=f.r.子弹区域shoot传递({子弹种类:'萨姆地狱火箭弹',子弹威力:100,子弹速度:40,霰弹值:1,子弹散射度:0,
    发射者:u._name,shootX:12,shootY:0,shootZ:100,声音:'',发射效果:''});
  equal([f.trail.rockets.length,patch.rockets.length],[1,1],'one bullet has formal and old trail records');
  check(b.__sam4ProjectileFlame!==b.__cfxRkFlame,'actual separate flame display objects');
  patch.arm(b,patch.ROCKET_CFG);f.trail.bind(b,b.子弹种类);
  equal([f.trail.rockets.length,patch.rockets.length],[1,1],'each own idempotency guard cannot dedupe the other owner');
  record(f);return {bullets:1,trailOwners:2,flameLayers:10};
});

test('candidate exact identity, projection-off and native fallback preserve formal routes',()=>{
  const f=rays(),a=f.actor({ray:true});
  f.beam(a,500,0,{子弹种类:'unrelated-green-prism'});
  equal(f.c.Sam4DeathRayVisual.getStats().active,0,'color does not grant XL2 authority');
  equal(f.c.RayVisualBridge.getStats().active,1,'unrelated green prism reaches its own route');
  f.c.org.flashNight.arki.render.WorkerProjectionPolicy.isNone=()=>true;
  const before=f.c.RayVisualBridge.getStats().active;f.beam(a,700,0);
  equal([f.c.Sam4DeathRayVisual.getStats().active,f.c.RayVisualBridge.getStats().active],[0,before],'disabled ray projection is authoritative');
  const g=rays(),b=g.actor({ray:true});g.space.reserve=()=>undefined;const ray=g.beam(b);
  check(ray.sam4RayNative===true && g.c.RayVisualBridge.getStats().active===1,'allocation failure has visible standard fallback');record(f);record(g);
});

test('ordinary production bullets do not enter overlay, flame, driver or subscription admission',()=>{
  const f=productionFixture(),{u}=f.actor();u.方向='右';u.命中率=100;
  let selections=0;const original=f.c.Sam4DisplayLayer.projectileHost;
  f.c.Sam4DisplayLayer.projectileHost=function(world){selections++;return original(world);};
  for(let i=0;i<50;i++) {
    const b=f.r.子弹区域shoot传递({子弹种类:'普通子弹',子弹威力:100,子弹速度:40,霰弹值:1,子弹散射度:0,
      发射者:u._name,shootX:12,shootY:0,shootZ:100,声音:'',发射效果:''});
    check(b._parent===f.r.gameworld.子弹区域 && b.__sam4TrailOwner==null,'ordinary bullet preserves its existing parent without Sam4 trail');
  }
  equal(selections,0,'ordinary factory branch never calls overlay selector');
  check(f.r.gameworld.__sam4DisplayLease==null && f.r.gameworld.__sam4SbcFlameBudget==null,'ordinary shots allocate no presentation lease or budget');
  equal(f.trail.rockets.length,0,'ordinary shots admit no trail record');check(!f.trail.listening,'ordinary shots start no rendering subscriber');record(f);
  return {ordinaryBullets:50,overlaySelections:0,presentationOwners:0,trailRecords:0,renderSubscriptions:0};
});

test('current bullet data and renamed author samples select optional display without a species list',()=>{
  const f=optionalDisplayFixture();
  const entries=JSON.parse(cp.execFileSync('python',['-c',`
import json,xml.etree.ElementTree as ET
print(json.dumps([{ 'name':b.findtext('name'), 'layer':b.findtext('attribute/displayLayer') }
  for b in ET.parse('data/items/bullets_cases.xml').iter('bullet')
  if b.find('attribute/displayLayer') is not None]))
`],{cwd:ROOT,encoding:'utf8'}));
  const loader=new f.c.AttributeLoader();
  for(const row of entries) {
    const current=loader.load({name:row.name,attribute:{displayLayer:row.layer}});
    equal(current.displayOverlay===true,row.layer==='Overlay','current XML controls display qualification: '+row.name);
  }
  // These names do not exist in the current XML or any production whitelist.
  // Renaming or adding an ordinary MC type needs only its explicit data field.
  for(const name of ['作者新增表现弹','已改名的表现弹']) {
    f.configure(name,'Overlay');const x=f.send(name);
    check(x.bullet._parent===f.r.gameworld.__sam4ProjectileDisplay,'arbitrary declared ordinary type uses the same bounded layer');
  }
  for(const value of [undefined,false,'overlay','Foreground',1]) {
    f.configure('未准入样本',value);const x=f.send('未准入样本');
    check(x.bullet._parent===f.r.gameworld.子弹区域,'absent/unknown input keeps ordinary attachment');
    check(!Object.prototype.hasOwnProperty.call(x.bag,'displayOverlay'),'rejected input does not allocate a default presentation property');
  }
  f.configure('变换空间样本','Overlay');f.r.gameworld.子弹区域._rotation=19;
  const x=f.send('变换空间样本');
  check(x.bullet._parent===f.r.gameworld.子弹区域,'legal opt-in cannot bypass coordinate fallback');
  equal(f.c.Sam4DisplayLayer.getStats(f.r.gameworld).fallback,1,'data-driven fallback remains visible in the denominator');
  record(f);return {currentDeclarations:entries.length,syntheticRenames:2,defaultOrInvalid:5,native:'NOT_RUN'};
});

test('optional display qualification is removed when a shot attribute bag changes type',()=>{
  const f=assertDisplayReuse(optionalDisplayFixture());record(f);
  killed('stale display opt-in',()=>assertDisplayReuse(optionalDisplayFixture(s=>s.replace(
    'if (Obj.displayOverlay !== undefined && (attr == null || attr.displayOverlay !== true)) delete Obj.displayOverlay;',''))));
  killed('implicit optional display for ordinary bullets',()=>{
    const g=optionalDisplayFixture();loadCopy(g,P+'arki/bullet/Factory/BulletFactory.as',{mutate:s=>s.replace('if (Obj.displayOverlay === true)', 'if (true)')});
    const ordinary=g.send('普通子弹');
    check(ordinary.bullet._parent===g.r.gameworld.子弹区域,'ordinary creation cannot enter the selector');
  });
});

test('ground-layer authored muzzle reuses once per shot; pause/retirement cannot replay',()=>{
  const f=rays(),{a,bullet,port}=assertOneMuzzle(f);
  near(port.calls[0]._x,-9,'muzzle authored shift');
  near(port.calls[0]._y,0,'muzzle authored vertical shift');
  f.tick();f.beam(a,500,0);
  equal(port.calls.length,1,'next attack reuses the pooled authored muzzle clip');
  equal(port.calls[0].gotoCalls,2,'next attack replays the existing muzzle clip');
  const alpha=f.c.Sam4DeathRayVisual.state.pool[0].mc._alpha;check(alpha>=86&&alpha<=100,'flicker range preserved');
  f.r.暂停=true;f.tick(40);equal(f.c.Sam4DeathRayVisual.state.pool[0].mc._alpha,alpha,'pause freezes sampled brightness');
  f.c.Sam4DeathRayVisual.retireSource(a.ref.gunBinding);f.beam(a,900,0,bullet);
  equal(port.calls.length,1,'retired continuation cannot emit another muzzle');record(f);
});

test('authored muzzle failure and synchronous reset cannot break ray settlement or resurrect an old record',()=>{
  const f=rays();const a=f.actor({ray:true});
  f.beam(a,500,0);f.tick();
  const visual=f.c.Sam4DeathRayVisual,layer=visual.state.layer;let calls=0;
  layer.attachMovie=()=>{calls++;throw Error('injected authored muzzle failure');};
  let bullet;assert.doesNotThrow(()=>{bullet=f.beam(a);},'presentation exception must not escape into BQP');counts.assertions++;
  f.beam(a,700,0,bullet);
  equal([calls,visual.getStats().active],[1,1],'one failed authored muzzle leaves the ray visible');
  const g=rays(),b=g.actor({ray:true});g.beam(b,300,0);g.tick();
  const gv=g.c.Sam4DeathRayVisual,gLayer=gv.state.layer,oldState=gv.state;let attached=0;
  gLayer.attachMovie=function(){
    attached++;gv.reset();
    return this.createEmptyMovieClip('__sam4RayMuzzleReset',9);
  };
  assert.doesNotThrow(()=>{g.beam(b,600,0);},'reset during authored attachment is contained');counts.assertions++;
  check(attached===1,'authored attachment transaction actually ran');
  const next=g.beam(b,600,0),current=gv.state;
  check(current!=null&&current!==oldState&&next.sam4RayShot.visualState===current,'synchronous successor has an independent world-local render state');
  equal(current.pool[0].len,600,'successor geometry is independent of the reset callback');record(f);record(g);
});

test('formal Overlay allocation is disjoint, bounded, world-owned and not a map fixed-depth policy',()=>{
  const f=layerFixture(),original=f.zone,world=f.r.gameworld;
  const first=f.layer.projectileHost(world);check(first!==original && first._parent===world,'explicit projectile overlay exists');
  check(first.getDepth()>=1048200 && first.getDepth()<=1048299,'lease uses declared overlay band');
  equal(f.space.fixedBand(first.getDepth()),undefined,'map fixedDepth cannot claim presentation band');
  equal(world.子弹区域,original,'global zone identity remains unchanged');
  const initial=f.display.stats.created;
  for(let i=0;i<100;i++)equal(f.layer.projectileHost(world),first,'one container reused');
  equal(f.display.stats.created,initial,'warm target selection creates no display object');
  equal([f.layer.getStats(world).drivers,f.layer.getStats(world).subscriptions],[0,0],'no frame driver or subscriber');
  const owner=f.space.newOwner(),reserved=[];let depth;
  while((depth=f.space.reserve('Overlay',owner))!==undefined)reserved.push(depth);
  equal(reserved.length,99,'one occupied plus ninety-nine other presentation leases');
  check(reserved.every(d=>d!==first.getDepth()),'no depth collision');record(f);
});

test('translated/rotated/scaled/foreign regions and failed claims retain original logical plane',()=>{
  const reasons=[];
  for(const mutate of [z=>z._x=8,z=>z._y=-4,z=>z._rotation=31,z=>z._xscale=-100,z=>z._yscale=70,z=>z._parent={foreign:true}]) {
    const f=layerFixture();mutate(f.zone);const before=f.display.stats.created;
    equal(f.layer.projectileHost(f.r.gameworld),f.zone,'unsupported parent plane falls back');
    equal(f.display.stats.created,before,'rejected plane allocates no layer');
    equal(f.layer.getStats(f.r.gameworld).fallback,1,'presentation fallback is counted');reasons.push('fallback');
  }
  for(const fault of ['reserve','claim','name']) {
    const f=layerFixture();
    if(fault==='reserve')f.space.reserve=()=>undefined;
    if(fault==='claim')f.space.claim=()=>false;
    if(fault==='name')f.r.gameworld.createEmptyMovieClip('__sam4ProjectileDisplay',7);
    equal(f.layer.projectileHost(f.r.gameworld),f.zone,fault+' fallback');
  }
  return {unsupportedPlaneCases:reasons.length,allocationFailureCases:3};
});

test('old world, closed lease and same-name presentation replacement cannot be claimed or destroyed',()=>{
  const f=layerFixture(),world=f.r.gameworld,layer=f.layer.projectileHost(world),lease=world.__sam4DisplayLease;
  layer.__sam4DisplayLease={successor:true};
  equal(f.layer.projectileHost(world),f.zone,'ordinary owner token rejects alias/successor');
  check(layer._parent===world,'successor remains intact');
  f.space.close();equal(f.layer.projectileHost(world),f.zone,'closed world has no new display allocation');
  world.removeMovieClip();f.r.gameworld=f.r.createEmptyMovieClip('gameworld',1);
  const next=new f.c.WorldDepthSpace(f.r.gameworld);f.c.DepthManager.instance=new f.c.DepthManager(f.r.gameworld,undefined,undefined,undefined,next);
  f.r.gameworld.createEmptyMovieClip('子弹区域',4095);const fresh=f.layer.projectileHost(f.r.gameworld);
  check(fresh!==layer && fresh.__sam4DisplayLease!==lease,'new world uses a fresh ordinary identity');record(f);
});

test('removed overlay leases are reclaimed through one address across 120 local recreations',()=>{
  const f=layerFixture();assertLayerLeaseReuse(f);record(f);return {cycles:120,distinctAddresses:1};
});

test('smoke nozzle basis uses actual parent transform; candidate binding is idempotent',()=>{
  const f=trails(),b=f.bullet('毁灭者穿刺榴弹');b._parent._rotation=90;b._parent._x=37;b._x=20;
  check(f.trail.bind(b,b.子弹种类),'trail binds');f.trail.bind(b,b.子弹种类);f.tick();
  equal(f.trail.rockets.length,1,'one authoritative record');
  const rec=f.trail.rockets[0];near(rec.dirX,0,'rotated parent affects projected exhaust X');near(rec.dirY,1,'rotated parent affects projected exhaust Y');
  const point={x:rec.cfg.tailX,y:rec.cfg.nozzleY};b.localToGlobal(point);f.trail.smoke.globalToLocal(point);
  near(rec.point.x,point.x,'nozzle projects to actual smoke parent X');near(rec.point.y,point.y,'nozzle projects to actual smoke parent Y');
  f.trail.release(b);f.trail.release(b);f.tick(40);equal([f.trail.rockets.length,f.trail.puffs.length,f.trail.listening],[0,0,false],'duplicate cleanup and idle drain close frame work');record(f);
});

test('actual BQP settlements and warm geometry survive rendering changes',()=>{
  const f=rays(),pipeline=installRayPipeline(f),a=f.actor({ray:true});
  for(const x of [400,600,800])pipeline.target(x);
  check(f.fire(a),'standard fire accepts');for(let i=0;i<4;i++){pipeline.step();f.tick();}
  equal(pipeline.targets.map(t=>[t.hp,t.hits]),[[99600,1],[99600,1],[99600,1]],'unchanged damage and once-per-target');
  equal(a.item.value.shot,2,'one committed ammo transaction');
  f.beam(a,900,0); // warm this fixture's stationary ray origin before measuring static geometry reuse
  const draw=f.display.stats.drawCalls,clips=f.display.stats.created;
  for(let i=0;i<1000;i++){f.tick();f.beam(a,900,0);}
  equal([f.display.stats.drawCalls,f.display.stats.created],[draw,clips],'warm standing beam transforms static geometry only');
  equal(f.c.RayVisualBridge.getStats().active,0,'accepted local ray produces zero native submissions');
  record(f);return {frames:1000,warmDisplayAllocations:0,warmVectorDraws:0,nativeRaySubmissions:0,nativeFrameTime:'NOT_RUN'};
});

test('SBC visual scale and cached flames stay under the ball without changing collision/root authority',()=>{
  const f=flameFixture(),cold=f.sbcBullet(1),hot=f.sbcBullet(3);
  f.flame.bind(cold.b,cold.state);
  equal([cold.state.flameVisual.live,cold.b.烈焰层._currentframe],[false,1],'uncharged shot has no dynamic fire');
  f.flame.bind(hot.b,hot.state);const rec=hot.state.flameVisual;
  near(hot.b.球体._yscale,120*1.4/44*100,'shell height follows neutral body instead of obsolete 149px art');
  equal([hot.b._xscale,hot.b._yscale,hot.b.area._xscale,hot.b.area._yscale],[100,100,40,40],'visual projection cannot scale physical root/collider');
  check(rec.root._parent===hot.b.烈焰层 && hot.b.烈焰层.getDepth()<hot.b.球体.getDepth(),'authored lower flame layer owns all dynamic drawing');
  equal([rec.variants.length,rec.dots.length],[3,10],'fixed shape and ember budgets');
  const draw=f.display.stats.drawCalls,clips=f.display.stats.created;
  for(let i=0;i<1000;i++){f.tick();f.flame.update(hot.b,hot.state);}
  equal([f.display.stats.drawCalls,f.display.stats.created],[draw,clips],'1000 warm updates create no clip or vector path');
  f.shooter.上行=true;f.shooter.man._height=600;f.flame.rememberBodyHeight(f.shooter);
  equal(f.shooter.__sam4SbcBodyHeight,120,'aimed weapon bounds do not inflate remembered body height');
  f.r.暂停=true;const age=rec.age;f.tick(20);f.flame.update(hot.b,hot.state);equal(rec.age,age,'pause freezes procedural transforms');
  f.flame.dispose(hot.state);f.flame.dispose(hot.state);f.flame.dispose(cold.state);
  equal([f.flame.getStats(f.r.gameworld).active,hot.b.球体._yscale],[0,100],'explicit disposal frees budget/transform while paused');
  record(f);return {frames:1000,displayAllocations:0,vectorRedraws:0,variants:3,embers:10,nativePixels:'NOT_RUN'};
});

test('SBC visual budget reports every static fallback and old-owner disposal cannot remove successor',()=>{
  const f=flameFixture(),all=[];
  for(let i=0;i<10;i++) {
    if(i%2===0)f.tick();const x=f.sbcBullet(2);all.push(x);f.flame.bind(x.b,x.state);
  }
  const stats=f.flame.getStats(f.r.gameworld);
  equal([stats.active,stats.requests,stats.fallback],[8,10,2],'dynamic admission denominator is ten, two retain authored static fire');
  equal(all.slice(8).map(x=>x.b.烈焰层._currentframe),[2,2],'over-budget presentation retains authored charge frame');
  const g=flameFixture();const burst=[g.sbcBullet(3),g.sbcBullet(3),g.sbcBullet(3)];burst.forEach(x=>g.flame.bind(x.b,x.state));
  equal([g.flame.getStats(g.r.gameworld).active,g.flame.getStats(g.r.gameworld).fallback],[2,1],'third cold build in one frame reports static fallback');
  const first=all[0],old=first.state.flameVisual,root=old.root;
  root.__sam4SbcFlameOwner={successor:true};first.b.球体.__sam4SbcFlameOwner=root.__sam4SbcFlameOwner;
  const scale=first.b.球体._yscale;f.flame.dispose(first.state);
  check(root._parent!=null,'foreign successor display survives stale disposer');
  equal(first.b.球体._yscale,scale,'foreign successor scale survives stale disposer');
  all.slice(1).forEach(x=>f.flame.dispose(x.state));burst.forEach(x=>g.flame.dispose(x.state));
  equal([f.flame.getStats(f.r.gameworld).active,g.flame.getStats(g.r.gameworld).active],[0,0],'all live counters retire synchronously');
  record(f);record(g);return {steadyRequests:10,steadyAdmitted:8,steadyFallbacks:2,burstRequests:3,burstAdmitted:2,burstFallbacks:1};
});

test('SBC visual-only foot contact and spin radius survive ninety-percent and reverse roots',()=>{
  const f=flameFixture();
  for(const scale of [90,100])for(const angle of [0,180]) {
    f.tick();const x=f.sbcBullet(3);x.b._xscale=x.b._yscale=scale;x.b._rotation=angle;
    x.state.radius=22*scale/100;f.flame.bind(x.b,x.state);
    const point={x:0,y:0};x.b.球体.localToGlobal(point);f.r.gameworld.globalToLocal(point);
    near(x.state.visualRadius,84,'visual radius matches restored body target in the logical parent plane');
    near(point.y+x.state.visualRadius,x.b._y+x.state.radius,'visual and logical bottoms meet the same ground row');
    equal([x.b._xscale,x.b._yscale,x.b.area._xscale,x.b.area._yscale],[scale,scale,40,40],'projection leaves collision root and authored area intact');
    f.flame.dispose(x.state);near(x.b.球体._y,0,'disposal restores authored local origin');
  }
  f.tick();const mirrored=f.sbcBullet(3);mirrored.b._xscale=-90;mirrored.b._yscale=90;mirrored.b.xmov=-30;
  mirrored.state.radius=19.8;mirrored.state.phase=1;mirrored.state.distance=-700;
  f.flame.bind(mirrored.b,mirrored.state);
  const origin={x:0,y:0},tail={x:-1,y:0};mirrored.state.flameVisual.root.localToGlobal(origin);mirrored.state.flameVisual.root.localToGlobal(tail);
  check(tail.y<origin.y,'rolling lift is projected from parent plane and stays above floor under mirrored root');
  f.flame.dispose(mirrored.state);
  record(f);return {rootScales:[90,100],rootRotations:[0,180],cases:4,collisionAuthority:'unchanged',nativeArtCollisionFit:'NOT_RUN'};
});

test('lost SBC dynamic child or token restores authored fallback without waiting for another effective tick',()=>{
  const f=flameFixture();assertFlameDegrades(f,false);record(f);
  const g=flameFixture();assertFlameDegrades(g,true);record(g);
  const h=flameFixture(),x=h.sbcBullet(3);h.flame.bind(x.b,x.state);
  const successor={successor:true},scale=x.b.球体._yscale;x.b.球体.__sam4SbcFlameOwner=successor;
  h.flame.update(x.b,x.state);
  equal([x.b.烈焰层._currentframe,x.b.球体._yscale],[3,scale],'partial ball ownership transfer restores still-owned authored stage without resizing successor');
  check(x.b.球体.__sam4SbcFlameOwner===successor && x.state.flameVisual==null,'old local owner retires without taking successor ball');record(h);
});

historicalTest('restored SBC live polygon rebuilding is replaced by measured transform-only warm updates',()=>{
  const f=flameFixture();f.c.CfxSbcDiag={act:false,gradDead:true};f.c.getTimer=()=>0;
  const old=loadCopy(f,'scripts/类定义/CfxSbcPatch.as',{ref:history.frozen}),x=f.sbcBullet(3);
  const body=f.r.gameworld.createEmptyMovieClip('oldSbcBody',800),glow=f.r.gameworld.createEmptyMovieClip('oldSbcGlow',801);
  const state={stage:2,scale:1,phase:'roll',stepX:30,fire:{body,glow,dots:[],t:0,seed:0,shell:x.b}};
  old.fireInit();const start=f.display.stats.drawCalls;
  for(let i=0;i<100;i++)old.fire(x.b,state,30,0);
  const rebuilt=f.display.stats.drawCalls-start;check(rebuilt>10000,'actual restored source redraws live polygons');
  f.flame.bind(x.b,x.state);const warm=f.display.stats.drawCalls;
  for(let i=0;i<100;i++){f.tick();f.flame.update(x.b,x.state);}
  equal(f.display.stats.drawCalls-warm,0,'candidate does not rebuild cached polygons');record(f);
  return {frames:100,restoredVectorCalls:rebuilt,candidateWarmVectorCalls:0,gradientPort:'flat fallback selected',nativeFrameTime:'NOT_RUN'};
});

test('mutation controls kill transformed-plane bypass, duplicate muzzle and duplicate trail admission',()=>{
  killed('missing affine guard',()=>assertLayerFallback(layerFixture(s=>s.replace('zone._parent !== world || zone._x != 0 || zone._y != 0\n                || zone._xscale != 100 || zone._yscale != 100 || zone._rotation != 0','false'))));
  killed('muzzle replay on piercing segment',()=>{
    const f=rays();loadCopy(f,P+'arki/render/Sam4DeathRayVisual.as',{mutate:s=>s.replace('if (shot.visualMuzzle !== true)', 'if (true)')});assertOneMuzzle(f);
  });
  killed('duplicate formal trail record',()=>{
    const f=trails();loadCopy(f,P+'arki/render/Sam4ProjectileTrail.as',{mutate:s=>s.replace('if (bullet.__sam4TrailOwner != null) return true;','')});
    const b=f.bullet();f.c.Sam4ProjectileTrail.bind(b,b.子弹种类);f.c.Sam4ProjectileTrail.bind(b,b.子弹种类);
    equal(f.c.Sam4ProjectileTrail.rockets.length,1,'one binding is the independent oracle');
  });
  killed('root/collider-affecting SBC scale',()=>{
    const f=flameFixture(s=>s.replace('ball._yscale = rec.ballY * desired / base;',
      'ball._yscale = rec.ballY * desired / base; bullet._yscale = ball._yscale;'));
    const x=f.sbcBullet(3);f.flame.bind(x.b,x.state);equal(x.b._yscale,100,'root scale is outside presentation authority');
  });
  killed('uncontained authored muzzle exception',()=>{
    const f=rays();loadCopy(f,P+'arki/render/Sam4DeathRayVisual.as',{mutate:s=>s.replace('} catch (e:Error) {\n                mc = null;',
      '} catch (e:Error) {\n                throw e;')});
    const proto=f.display.MovieClip.prototype;proto.attachMovie=function(linkage,name,depth){return this.createEmptyMovieClip(name,depth);};
    const a=f.actor({ray:true});f.beam(a,500,0);const layer=f.c.Sam4DeathRayVisual.state.layer;
    layer.attachMovie=()=>{throw Error('injected authored muzzle failure');};
    const b=f.actor({ray:true});
    assert.doesNotThrow(()=>{f.beam(b,700,0);},'presentation exception must not escape into BQP');
  });
  killed('lost explicit overlay lease',()=>assertLayerLeaseReuse(layerFixture(s=>s.replace(
    'if (lease != null && lease.space === space && lease.owner.depth !== undefined\n                && !space.release(lease.owner.depth, lease.owner)) return null;', ''))));
  killed('lost dynamic flame leaves blank authored frame',()=>assertFlameDegrades(flameFixture(s=>s.replace(
    'rec.authored.gotoAndStop(rec.stage);','')),false));
});

const report={schema:'cfn541-rendering-source.v1',mode:candidateOnly?'candidate-only':'historical-and-candidate',history,counts,rows,sources:[...sources.values()],
  evidence:'production AS2 source bodies with explicit display/asset/audio boundary ports',
  native:{compile:'NOT_RUN',avm1Aliases:'NOT_RUN',linkageAndPixels:'NOT_RUN',foregroundComposition:'NOT_RUN',audio:'NOT_RUN',frameTime:'NOT_RUN'}};
fs.writeFileSync(path.join(output,'rendering-results.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({mode:report.mode,passed:rows.filter(r=>r.status==='PASS').length,failed:rows.filter(r=>r.status==='FAIL').length,
  skippedHistory:rows.filter(r=>r.status==='SKIPPED_HISTORY').length,...counts}));
process.exitCode=rows.some(r=>r.status==='FAIL')?1:0;
