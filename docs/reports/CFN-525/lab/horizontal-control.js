'use strict';
// E4 horizontal volley boundary. Frozen source methods, controlled ports, not AVM1.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process'),crypto=require('node:crypto');
const [repoArg,outArg]=process.argv.slice(2);
if(!repoArg||!outArg)throw Error('usage: node horizontal-control.js GAME_REPO OUTPUT_JSON');
const repo=path.resolve(repoArg),commit='7ecf4872aba7fe6f4a1333c6ab707042e0e33e1e',BASE='scripts/类定义/org/flashNight/';
const sourceFiles=[],cache=new Map();
function frozen(p){
 if(cache.has(p))return cache.get(p);
 const data=execFileSync('git',['show',commit+':'+p],{cwd:repo,maxBuffer:8*1024*1024});
 assert.ok(data.equals(fs.readFileSync(path.join(repo,p))),'working input drift: '+p);
 sourceFiles.push({path:p,sha256:crypto.createHash('sha256').update(data).digest('hex')});
 const s=data.toString('utf8').replace(/^\uFEFF/,'');cache.set(p,s);return s;
}
frozen('tools/fire-cadence/timer-source.js');frozen('tools/cf6-soldier-assets/offline/as2-source.js');
const {loadClass}=require(path.join(repo,'tools/fire-cadence/timer-source.js'));
const {functionBody,eraseTypes}=require(path.join(repo,'tools/cf6-soldier-assets/offline/as2-source.js'));
const root={联弹系统:{},gameworld:{hero:{}},帧计时器:{当前帧数:0},collisionLayer:{hitTest:()=>false}};
let serial=0,removedUnits=0;
const manager={acquireUnitData:()=>({probeId:++serial}),acquireUnit(){throw Error('MC allocation outside controlled native port');},releaseUnit(){},releaseUnitData(){removedUnits++;},removeGroup(g){g.__removed=true;}};
const chainNamespace={};
const c=vm.createContext({_root:root,Math,Number,String,Boolean,Object,Array,isFinite,isNaN,Infinity,NaN,trace(){},
 ChainUnitManager:manager,TargetCacheManager:{findHero:()=>root.gameworld.hero},
 org:{flashNight:{arki:{render:{ChainVisualBridge:{addUnit(){},removeUnit(){}}},bullet:{BulletComponent:{Chain:chainNamespace}}}}}});
const types=['ChainGroup','ChainUnitData','ShotgunPattern','HalfPierceBudget','HorizontalShotCoverage','LinearBulletMovement','LinearCongruentialEngine','BaseRandomNumberEngine'];
function includes(s){return s.replace(/#include\s+"\.\.\/macros\/([^"]+)"/g,(_,leaf)=>frozen('scripts/macros/'+leaf));}
function load(name,rel){
 const p=BASE+rel,raw=frozen(p);includes(raw);
 const ctor=loadClass(c,path.join(repo,p),name,types);
 // AS2 comma-declared/untyped instance fields exist even when undefined. Materialize
 // those on the JS prototype before construction; otherwise with(this) would leak globals.
 for(const m of raw.matchAll(/(?:public|private)\s+(static\s+)?var\s+([^;]+);/g))if(!m[1])for(const part of m[2].split(',')){
  const field=part.trim().split(/[:=]/)[0].trim();if(field&&!Object.hasOwn(ctor.prototype,field))ctor.prototype[field]=undefined;
 }
 return ctor;
}
load('ChainGroup','arki/bullet/BulletComponent/Chain/ChainGroup.as');
load('ShotgunPattern','arki/bullet/BulletComponent/Chain/ShotgunPattern.as');
chainNamespace.HorizontalShotCoverage=load('HorizontalShotCoverage','arki/bullet/BulletComponent/Chain/HorizontalShotCoverage.as');
load('LinearBulletMovement','arki/bullet/BulletComponent/Movement/LinearBulletMovement.as');
load('LinearCongruentialEngine','naki/RandomNumberEngine/LinearCongruentialEngine.as');
function selected(name,rel,names){
 const src=includes(frozen(BASE+rel)).replace(/(?:public|private)\s+(?:static\s+)?function\s+(\w+)\s*\(/g,(_,n)=>'\n'+n+'=function(');
 c[name]=c[name]||{};
 for(const n of names){let fn=eraseTypes(functionBody(src,n),types);const i=fn.indexOf('{');fn=fn.slice(0,i+1)+'with('+name+'){with(this){'+fn.slice(i+1,-1)+'}}}';c[name][n]=vm.runInContext('('+fn+')',c);}
}
selected('HalfPierceBudget','arki/bullet/BulletComponent/Chain/HalfPierceBudget.as',['bind']);
selected('ChainUnitManager','arki/bullet/BulletComponent/Chain/ChainUnitManager.as',['beginNativeStep','initializeAggregateUnit','prepareHorizontalAggregate']);
selected('NormalBulletLifecycle','arki/bullet/BulletComponent/Lifecycle/NormalBulletLifecycle.as',['shouldDestroy','checkMapCollision']);
const chainPath='scripts/逻辑/战斗系统/战斗系统_fs_联弹管理.as';
const chain=frozen(chainPath).replace(/(_root\.(?:[\w\u0080-\uffff]+\.)*[\w\u0080-\uffff]+)\s*=\s*function/g,'$1=function');
for(const n of ['生成单元体','渲染组','横向联弹组装','横向联弹更新'])root.联弹系统[n]=vm.runInContext('('+eraseTypes(functionBody(chain,'_root.联弹系统.'+n),types)+')',c);
root.子弹衰竭计数=vm.runInContext('('+eraseTypes(functionBody(chain,'_root.子弹衰竭计数'),types)+')',c);
const match=chain.match(/注册对象化模板\("横向联弹",\s*(-?[\d.]+),\s*(-?[\d.]+),\s*([\d.]+),\s*([\d.]+)/);assert.ok(match);
const template=match.slice(1,5).map(Number);
const snapshot={frames:4,z:220,originalZ:275,step:(220-275)/4,ground:false,automatic:true,x:200};
function run(withDepth){
 serial=removedUnits=0;root.帧计时器.当前帧数=0;
 const random=new c.LinearCongruentialEngine();assert.equal(random.restoreState(1),true);const rng=[];
 root.随机偏移=span=>{const value=random.randomOffset(span);rng.push([span,value]);return value;};
 const b={_x:0,_y:200,Z轴坐标:275,shootX:0,shootY:200,shootZ:275,_rotation:0,_xscale:100,_yscale:100,_alpha:100,_visible:true,
  xmov:50,ymov:0,速度X:50,速度Y:0,ZY比例:0,Z偏移:275,子弹速度:50,霰弹值:5,子弹散射度:12,武器扩散倍率:1,霰弹分配模式:1,
  flags:66,stateFlags:0,baseAsset:'横向联弹',子弹种类:'横向联弹-普通子弹',发射者名:'hero',continuationChance:0,removeMovieClip(){this.__dead=true;}};
 if(withDepth)b.__tacticalDepth={...snapshot};
 const g=new c.ChainGroup(null,b,root.联弹系统.横向联弹更新,root.联弹系统.渲染组);
 Object.assign(g,{isObject:true,nativeGroupOwned:true,aggregate:false,盒x:template[0],盒y:template[1],盒宽:template[2],盒高:template[3],盒固有半宽:12.5,盒固有半高:12.5});b.chainGroup=g;
 root.联弹系统.横向联弹组装(g);
 const birth={count:g.单元体列表.length,angles:g.单元体列表.map(u=>u.rot),pattern:g.shotgun!=null,coverage:g.shotCoverage!=null,coverageBirthCount:g.shotCoverage.birthCount,verticalGun:g.verticalGun===true};
 const movement=c.LinearBulletMovement.create(b.速度X,b.速度Y,b.ZY比例,b.Z偏移,b.__tacticalDepth);
 const life={rangeThreshold:900,shouldDestroy:c.NormalBulletLifecycle.shouldDestroy,checkMapCollision:c.NormalBulletLifecycle.checkMapCollision};
 const trace=[];let exit='FRAME_LIMIT';
 for(let frame=1;frame<=8;frame++){
  root.帧计时器.当前帧数=frame;g.update(g);
  if(g.__removed||b.__dead){exit='SOURCE_GROUP_REMOVED';break;}
  const row={frame,beforeMovement:{x:b._x,y:b._y,z:b.Z轴坐标},liveUnits:g.单元体列表.length,budget:b.霰弹值,patternAge:g.shotgun.age,coverageTravel:g.shotCoverage.travel,localY:g.单元体列表.map(u=>u.y),removedUnits};
  movement.updateMovement(b);row.afterMovement={x:b._x,y:b._y,z:b.Z轴坐标};row.lifecycleDestroy=life.shouldDestroy(b);trace.push(row);
  if(row.lifecycleDestroy){exit='SOURCE_LIFECYCLE_PREDICATE';break;}
 }
 return {inputDepth:withDepth?snapshot:null,birth,rng,trace,exit};
}
const baseline=run(false),injected=run(true);
assert.deepEqual(baseline.birth,injected.birth);assert.deepEqual(baseline.rng,injected.rng);assert.equal(baseline.rng.length,5);
assert.equal(baseline.birth.count,5);assert.equal(baseline.birth.pattern,true);assert.equal(baseline.birth.coverage,true);assert.equal(baseline.birth.verticalGun,false);
assert.equal(baseline.trace[0].afterMovement.z,275);assert.equal(injected.trace[0].afterMovement.z,261.25);
const pruning=baseline.trace.find((v,i)=>injected.trace[i]&&v.liveUnits!==injected.trace[i].liveUnits);assert.ok(pruning,'snapshot changes source pellet ground pruning');
const output={baseline:{commit,tree:execFileSync('git',['rev-parse',commit+'^{tree}'],{cwd:repo,encoding:'utf8'}).trim()},sourceFiles,template,
 evidence:'FROZEN_HORIZONTAL_AS2_METHODS_WITH_CONTROLLED_PORTS',native:'NOT_RUN',fullFactory:'NOT_RUN',fullQueue:'NOT_RUN',settlement:'NOT_RUN',
 checks:['simultaneous-five-births','same-source-rng-five-draws','same-assembly-with-depth-field','real-shotgun-pattern-and-coverage','horizontal-not-vertical-gun','snapshot-changes-parent-Z','snapshot-changes-pellet-ground-pruning'],
 scenarios:{withoutDepth:baseline,withInjectedDepth:injected},firstPruningDivergence:{frame:pruning.frame,withoutDepth:pruning.liveUnits,withDepth:injected.trace[pruning.frame-1].liveUnits},
 controlledPorts:{nativeGroupOwned:true,aggregate:false,unitAllocation:'plain objects; no pool/native rendering',visualBridge:'add/remove no-op',map:'empty; hitTest=false',firing:'same explicit velocity and source RNG seed; full factory not called',queue:'bounded source group update then source linear movement then source lifecycle predicate; no contacts or hit-budget consumption'},
 limits:{maxFrames:8,range:900,sourcePatternMaxAge:c.ShotgunPattern.MAX_AGE,coverageContactAndDedup:'NOT_RUN',halfPierce:'source bind takes real continuationChance=0 early return',performance:'NOT_RUN'},
 conclusion:'Horizontal volley assembly ignores the optional straight-shot depth field, but source LinearBulletMovement.create consumes it. The changed parent Z subsequently changes real horizontal per-pellet ground pruning. Equal assembly therefore does not prove behavioral compatibility; preserve ShotgunPattern/HorizontalShotCoverage and caller-specific depth policy.',
 counterfactual:'Injected automatic=true depth is an explicit experimental input. Existing WeaponFireCore automatic depth authorization covers grenade and vertical machine-gun prefixes, not a blanket horizontal retrofit. This result neither recommends adding the field nor proves existing manual horizontal behavior incorrect.'};
fs.mkdirSync(path.dirname(path.resolve(outArg)),{recursive:true});fs.writeFileSync(path.resolve(outArg),JSON.stringify(output,null,2)+'\n');
console.log(JSON.stringify({ok:true,checks:output.checks.length,firstPruningDivergence:output.firstPruningDivergence,out:path.resolve(outArg)}));
