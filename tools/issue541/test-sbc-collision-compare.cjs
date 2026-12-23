'use strict';
// Same-production-source comparison. The declared MovieClip getRect/coordinate,
// drawing and Sound ports do not establish native CS6/AVM1 collision or visuals.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const {runtime}=require('../tests/issue462-sbc.cjs');
const {ROOT}=require('../issue462/as2-runtime.cjs');
const {eraseTypes}=require('../cf6-soldier-assets/offline/as2-source');
const Q='scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Queue/BulletQueueProcessor.as';
let assertions=0;
function ok(value,label){assert.ok(value,label);assertions++;}
function eq(a,b,label){assert.deepEqual(a,b,label);assertions++;}
function near(a,b,label){ok(Math.abs(a-b)<1e-7,label+': '+a+' vs '+b);}
function digest(value){return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');}
function fixture(transform){
 const h=runtime(null,(source,relative)=>{
  if(transform)source=transform(source,relative);
  // The production class has a static field named AABB. Only disambiguate the
  // AS2 constructor name for the shared source adapter's JavaScript scope.
  if(relative.endsWith('/AABBCollider.as'))source=source.replace('new AABB(null)','new org.flashNight.sara.util.AABB(null)');
  return source;
 });
 h.load('sara/util/AABB');h.load('arki/bullet/BulletComponent/Collider/AABBCollider');
 const rel='scripts/逻辑/战斗系统/战斗系统_fs_lsy_aka_重写子弹生成逻辑.as';
 const raw=fs.readFileSync(path.join(ROOT,rel),'utf8');
 const start=raw.indexOf('_root.子弹属性初始化 = function('),end=raw.indexOf('\nif (_root.子弹系统',start);
 ok(start>=0&&end>start,'actual property initializer body located');
 vm.runInContext(eraseTypes(raw.slice(start,end)),h.c,{filename:rel+'#子弹属性初始化'});
 return h;
}
function frame(h,bullet,source){
 const globals=new Set(['_root','Math','Number','String','isFinite','undefined']);
 h.c.__timeline=new Proxy(bullet,{has:(obj,key)=>typeof key==='string'&&!globals.has(key),
  get:(obj,key)=>key===Symbol.unscopables?undefined:Reflect.get(obj,key)});
 vm.runInContext('(function(){with(this){'+eraseTypes(source)+'}}).call(__timeline);',h.c);
 delete h.c.__timeline;
}
function scripts(row){
 const xml=fs.readFileSync(row.xml,'utf8');
 eq(crypto.createHash('sha256').update(xml).digest('hex'),row.xmlSha256,'comparison consumes generated XML identity');
 const actions=[...xml.matchAll(/<script><!\[CDATA\[([\s\S]*?)\]\]><\/script>/g)].map(m=>m[1]);
 eq(actions.length,2,'actual initial and disappearance frames');return actions;
}
function areaPort(h,bullet,row){
 const m=row.areaMatrix,size=row.areaSize;
 eq([m.a,m.b,m.c,m.d,m.tx,m.ty],[size,0,0,size,0,0],'area matrix follows this explicit experiment input');
 let samples=0;
 // The source hitbox is exactly the authored unit square [-.5,.5]^2. This
 // declared native getRect port applies its matrix and the projectile root's
 // current rotation/scales; no body-height or flame radius is substituted.
 const area={_x:m.tx,_y:m.ty,_width:size,_height:size,getRect(world){
  eq(world,h.r.gameworld,'getRect is requested in gameworld space');samples++;
  const points=[];
  for(const x of [-.5,.5])for(const y of [-.5,.5]){
   const local={x:m.a*x+m.c*y+m.tx,y:m.b*x+m.d*y+m.ty};
   bullet.localToGlobal(local);world.globalToLocal(local);points.push(local);
  }
  return {xMin:Math.min(...points.map(p=>p.x)),xMax:Math.max(...points.map(p=>p.x)),
          yMin:Math.min(...points.map(p=>p.y)),yMax:Math.max(...points.map(p=>p.y))};
 }};
 bullet.area=area;return {area,samples:()=>samples};
}
// Same normalized sites for any authored radius. At frame 7.5 the level
// trajectory is halfway from muzzle to the physical ground row, minus 16.
function scenarios(input, row) {
 const f=input.fixedFixture, floorY=f.ground-row.physicalRadius*f.rootScale/100;
 const centerY=(f.start[1]+floorY)/2-16;
 return [
 {name:'centered flight',targets:[{label:'center',x:200,y:centerY}],expected:{40:[1],136:[1]}},
 {name:'grazing flight',targets:[{label:'graze',x:200,y:centerY+45}],expected:{40:[0],136:[1]}},
 {name:'ground rolling repeat contact',targets:[{label:'roll',x:600,y:floorY}],expected:{40:[1],136:[1]}},
 {name:'multiple targets',targets:[{label:'center',x:200,y:centerY},{label:'graze',x:250,y:centerY+45},{label:'roll',x:600,y:floorY}],expected:{40:[1,0,1],136:[1,1,1]}}
];
}
function runArea(row,scenario,input,transform){
 const h=fixture(transform),actions=scripts(row),fixed=input.fixedFixture;
 const bullet=h.projectile(fixed.stage,{子弹威力:fixed.basePower,_xscale:fixed.rootScale,_yscale:fixed.rootScale,
  _x:fixed.start[0],_y:fixed.start[1],sam4BallRadius:row.physicalRadius});
 const state=bullet.__sam4Sbc,collider=new h.c.AABBCollider(0,0,0,0),port=areaPort(h,bullet,row);
 const targets=scenario.targets.map(spec=>{
  const t=h.target({_x:spec.x,_y:spec.y,Z轴坐标:fixed.ground,flags:0});
  t.label=spec.label;t.overlaps=0;t.overlapFrames=[];
  t.aabbCollider=new h.c.AABBCollider(spec.x-fixed.targetHalfSize,spec.x+fixed.targetHalfSize,
                                    spec.y-fixed.targetHalfSize,spec.y+fixed.targetHalfSize);return t;
 });
 const blasts=[];h.r.子弹区域shoot传递=props=>blasts.push({...props});
 bullet.gotoAndPlay=function(label){this.vanishes++;this.lastAnimation=label;if(label==='消失')frame(h,this,actions[1]);};
 const trajectory=[];
 for(let n=0;n<180&&!state.done;n++){
  h.tick(bullet);trajectory.push([h.r.server.gameFrame,bullet._x,bullet._y,state.phase]);
  if(state.done)break;
  collider.updateFromBullet(bullet,port.area);
  near(collider.right-collider.left,row.areaSize*fixed.rootScale/100,'effective width includes fixed root scale');
  near(collider.bottom-collider.top,row.areaSize*fixed.rootScale/100,'effective height includes fixed root scale');
  for(const target of targets){
   const result=collider.checkCollision(target.aabbCollider,0);
   if(!result.isColliding)continue;
   target.overlaps++;target.overlapFrames.push([h.r.server.gameFrame,state.phase]);
   bullet.additionalEffectDamage=0;
   const ctx={bullet,shooter:h.shooter,Damage:h.c.DamageCalculator,flags:bullet.flags,meleeMask:1|32};
   h.c.BulletQueueProcessor.settleHit(ctx,target,result,1,'未躲闪',true,null,0);
  }
 }
 eq([bullet.vanishes,bullet.removals,blasts.length],[1,1,1],'one terminal frame and independent blast payload');
 eq(targets.map(t=>t.hits),scenario.expected[row.areaSize],'actual BQP settlements match independent fixed target geometry');
 ok(targets.every(t=>t.hits<=1),'repeated overlap does not repeat direct or impact settlement');
 near(state.radius,row.physicalRadius*fixed.rootScale/100,'physical ground radius remains independent of area');
 eq([bullet._xscale,bullet._yscale],[fixed.rootScale,fixed.rootScale],'visual work does not rescale collision root');
 const blast=blasts[0];
 eq([blast.子弹种类,blast.子弹威力,blast.Z轴攻击范围,blast.lockShooterAttributes],
    [row.explosion.kind,Math.round((fixed.basePower*2||row.explosion.fallbackPower)*row.explosion.powerMultiplier),row.explosion.zRange,true],
    'actual disappearance frame uses independently authored blast recipe');
 ok(blast.sam4PierceLimit===undefined&&blast.__sam4Sbc===undefined,'blast does not inherit the projectile contact ledger');
 if(scenario.name==='ground rolling repeat contact'){
  ok(targets[0].overlaps>1,'repeat-contact fixture really overlaps on multiple effective frames');
  ok(targets[0].overlapFrames.every(p=>p[1]===1),'rolling fixture actually contacts in ground phase');
 }
 return {variant:row.name,scenario:scenario.name,effectiveArea:row.areaSize*fixed.rootScale/100,
  physicalRadius:state.radius,frames:trajectory.length,trajectorySha256:digest(trajectory),trajectory,
  targets:targets.map(t=>({label:t.label,geometryContacts:t.overlaps,actualHits:t.hits,
                         damage:fixed.targetHp-t.hp,frames:t.overlapFrames})),
  blast:{kind:blast.子弹种类,power:blast.子弹威力,zRange:blast.Z轴攻击范围,
         x:blast.shootX,y:blast.shootY,z:blast.shootZ,lock:blast.lockShooterAttributes},getRectCalls:port.samples()};
}
function boundaryProbe(row,transform){
 const h=fixture(transform),bullet=h.projectile(2,{sam4BallRadius:row.physicalRadius});
 const port=areaPort(h,bullet,row),c=new h.c.AABBCollider(0,0,0,0);c.updateFromBullet(bullet,port.area);
 const t=new h.c.AABBCollider(c.right,c.right+12,bullet._y-6,bullet._y+6);
 ok(!c.checkCollision(t,0).isColliding,'exact edge contact is excluded by actual AABB strict boundary');
 t.left-=.001;ok(c.checkCollision(t,0).isColliding,'slight overlap is accepted by actual AABB');
 bullet.removeMovieClip();
}
function blastRange(row,input,mutateGuard){
 const h=fixture(),actions=scripts(row),b=h.projectile(2,{sam4BallRadius:row.physicalRadius}),blasts=[];
 h.r.子弹区域shoot传递=p=>blasts.push({...p});b.gotoAndPlay=function(){this.vanishes++;frame(h,this,actions[1]);};
 h.c.Sam4SbcProjectile.detonate(b);eq(blasts.length,1,'independent blast phase emits once');
 const blast=blasts[0],source=fs.readFileSync(path.join(ROOT,Q),'utf8');
 const match=source.match(/zOffset = contactZ - hitTarget\.Z轴坐标;[\s\S]*?if \(zOffset >= effectiveRange \|\| zOffset <= -effectiveRange\) \{\s*continue;\s*\}/);
 ok(match,'actual ordinary queue Z-admission fragment located');let guard=match[0];
 if(mutateGuard)guard=mutateGuard(guard);
 const macro=fs.readFileSync(path.join(ROOT,'scripts/macros/FLAG_UNIT_BULLET.as'),'utf8');
 const sourceFn='(function(targets,contactZ,bulletZRange){var zOffset;'+eraseTypes(macro)+
  'var accepted=[];for(var i=0;i<targets.length;i++){var hitTarget=targets[i];'+eraseTypes(guard)+
  'accepted.push(hitTarget);}return accepted;})';
 const admit=vm.runInContext(sourceFn,h.c,{filename:Q+'#ordinary-z-admission'});
 const distances=[0,119.999,120,120.001,239.999,240,240.001,359.999,360];
 const targets=distances.map(distance=>h.target({label:String(distance),Z轴坐标:blast.shootZ-distance,flags:0}));
 const accepted=admit(targets,blast.shootZ,blast.Z轴攻击范围);
 eq(Array.from(accepted,t=>t.label),distances.filter(z=>z<row.explosion.zRange).map(String),
    'actual strict Z-admission uses current disappearance payload');
 // A fixed diagnostic planar envelope isolates Z: projected target centers
 // coincide with the explosion center. This is not a measurement of the native
 // high-pressure explosion artwork or its polygon/narrow phase.
 const bounds=input.fixedFixture.planarBlastBounds;
 const plane=new h.c.AABBCollider(blast.shootX+bounds[0],blast.shootX+bounds[2],blast.shootY+bounds[1],blast.shootY+bounds[3]);
 const ordinary=h.projectile(1,{子弹种类:blast.子弹种类,子弹威力:blast.子弹威力,斩杀:0});
 for(const t of accepted){
  const z=blast.shootZ-t.Z轴坐标,cy=blast.shootY-z;
  const targetBox=new h.c.AABBCollider(blast.shootX-6,blast.shootX+6,cy-6,cy+6);
  const cr=plane.checkCollision(targetBox,z);ok(cr.isColliding,'fixed planar projection isolates Z range');
  const ctx={bullet:ordinary,shooter:h.shooter,Damage:h.c.DamageCalculator,flags:ordinary.flags,meleeMask:1|32};
  h.c.BulletQueueProcessor.settleHit(ctx,t,cr,1,'未躲闪',true,null,0);
 }
 eq(targets.map(t=>t.hits),distances.map(z=>z<row.explosion.zRange?1:0),'accepted Z contacts reach ordinary real settlement once');
 return {variant:row.name,areaSize:row.areaSize,range:blast.Z轴攻击范围,
  hits:targets.filter(t=>t.hits).map(t=>({distance:Number(t.label),damage:input.fixedFixture.targetHp-t.hp})),
  boundary:'actual BQP Z fragment plus fixed diagnostic planar AABB; native blast artwork NOT_RUN'};
}
function reject(name,fn){
 let failure;try{fn();}catch(e){if(!(e instanceof assert.AssertionError))throw e;failure=e.message;}
 ok(failure,'actual mutant rejected: '+name);return {name,status:'REJECTED',failure};
}
function run(input){
 eq(input.schema,'cfn541-sbc-same-source-comparison.v1','same-source input manifest');
 const by=Object.fromEntries(input.variants.map(v=>[v.name,v]));
 boundaryProbe(by.area40);boundaryProbe(by.area136);
 const SCENARIOS=scenarios(input,by.area40),areas=[];
 for(const scenario of SCENARIOS){
  const a=runArea(by.area40,scenario,input),b=runArea(by.area136,scenario,input);
  eq(a.trajectory,b.trajectory,'area-only pair retains identical real projectile trajectory');
  eq(a.blast,b.blast,'area-only pair retains identical real explosion payload');
  delete a.trajectory;delete b.trajectory;areas.push(a,b);
 }
 const explosions=['area40','area40-blast-z120','area40-blast-z360'].map(name=>blastRange(by[name],input));
 const mutants=[];
 let changed=0;
 mutants.push(reject('inclusive AABB edge silently added',()=>boundaryProbe(by.area40,(s,p)=>{
  if(p.endsWith('/AABBCollider.as')){const next=s.replace('myRight <= otherLeft','myRight < otherLeft');changed+=next!==s;return next;}return s;
 })));
 ok(changed>0,'edge mutant changed a real production statement');changed=0;
 mutants.push(reject('same-target ledger bypassed',()=>runArea(by.area40,SCENARIOS[2],input,(s,p)=>{
  if(p.endsWith('/Sam4SbcProjectile.as')){const next=s.replace('return state.seen[Dictionary.getStaticUID(target.dispatcher)] !== true;','return true;');changed+=next!==s;return next;}return s;
 })));
 ok(changed>0,'repeat-contact mutant changed a real production statement');changed=0;
 mutants.push(reject('inclusive blast Z boundary silently added',()=>blastRange(by['area40-blast-z120'],input,s=>{
  const next=s.replace('zOffset >= effectiveRange','zOffset > effectiveRange');changed+=next!==s;return next;
 })));
 ok(changed>0,'Z mutant changed the actual queue fragment');
 return {suite:'issue541-r7-sbc-collision-comparison',status:'PASS',assertions,areaCases:areas,
  explosionCases:explosions,negativeControls:mutants,native:'NOT_RUN',decision:input.decision,
  scope:'real movement/AABB/settlement and actual XFL frames; explicit display/audio ports and isolated queue Z fragment',
  untested:['native getRect/twip rounding','MovieClip construction/order','full queue target-cache and polygon routing',
            'native blast artwork envelope','visual feel and 30fps cost'],productionWrites:0,swfWrites:0};
}
if(require.main===module){assert.ok(process.argv[2],'pass generated comparison manifest');console.log(JSON.stringify(run(JSON.parse(fs.readFileSync(process.argv[2],'utf8'))),null,2));}
module.exports={run,runArea,blastRange,boundaryProbe};
