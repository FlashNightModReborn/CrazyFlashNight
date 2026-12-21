'use strict';
// Original production method bodies through the repository's existing source
// executor. This is NOT AVM1, MovieClip placement or real damage settlement.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const PREFIX='scripts/类定义/org/flashNight/';
const SHOOT=PREFIX+'arki/unit/Action/Shoot/';
const CHAIN=PREFIX+'arki/bullet/BulletComponent/Chain/';
const COLLIDER=PREFIX+'arki/bullet/BulletComponent/Collider/';
const LOGIC='scripts/逻辑/战斗系统/战斗系统_fs_联弹管理.as';

function createPort(gameRoot){
 gameRoot=path.resolve(gameRoot);
 const read=p=>fs.readFileSync(path.join(gameRoot,p),'utf8');
 const api=require(path.join(gameRoot,'tools/cfn-107/test-aim-rig-integration.js'));
 const {createRuntime}=require(path.join(gameRoot,'tools/cfn-396/as2-source-runtime.js'));
 const {functionBody,eraseTypes}=require(path.join(gameRoot,'tools/cf6-soldier-assets/offline/as2-source.js'));
 const inline=s=>s.replace(/#include\s+"\.\.\/macros\/([^"]+)"/g,(_,leaf)=>read('scripts/macros/'+leaf).replace(/^\uFEFF/,''));
 // The generic JS scope shim shadows the AABB type with PolygonCollider.AABB.
 // Qualify that constructor only; no method arithmetic or branches are changed.
 const rt=createRuntime({transformSource(s,p){s=inline(s);
  // Let the existing member-scope parser see ChainGroup's intentionally untyped field.
  if(p.endsWith('/ChainGroup.as'))s=s.replace('public var bullet;','public var bullet:Object;');
  if(p.endsWith('/AABBCollider.as'))s=s.replace('g.halfPierce.visualStart','(g.halfPierce == null ? undefined : g.halfPierce.visualStart)');
  return /\/(?:PolygonCollider|AABBCollider)\.as$/.test(p)?s.replace(/new AABB\(/g,'new org.flashNight.sara.util.AABB('):s;}}),c=rt.context;
 for(const p of ['naki/RandomNumberEngine/BaseRandomNumberEngine.as','naki/RandomNumberEngine/LinearCongruentialEngine.as',
  'sara/util/Vector.as','sara/util/AABB.as','sara/util/PointSet.as','sara/util/RectanglePointSet.as',
  'arki/component/Collider/CollisionResult.as','arki/unit/Action/Shoot/WeaponFireCore.as',
  'arki/bullet/BulletComponent/Chain/HalfPierceBudget.as','arki/bullet/BulletComponent/Chain/ChainGroup.as',
  'arki/bullet/BulletComponent/Movement/LinearBulletMovement.as','arki/bullet/BulletComponent/Collider/AABBCollider.as','arki/bullet/BulletComponent/Collider/PolygonCollider.as',
  'arki/bullet/BulletComponent/Lifecycle/BulletLifecycle.as','arki/bullet/BulletComponent/Lifecycle/NormalBulletLifecycle.as'])rt.load(PREFIX+p);
 // Display zone is identity in these fixtures. It is a declared port, not a
 // replacement proof for transformed production layers or author SWF placement.
 Object.assign(c.AABBCollider,{zoneFrame:0,zoneA:1,zoneB:0,zoneC:0,zoneD:1,zoneTx:0,zoneTy:0});
 rt.setPackage('org.flashNight.arki.bullet.BulletComponent.Lifecycle.ChainObjectLifecycle',{BASIC_RANGE:900});
 rt.setPackage('org.flashNight.arki.render.ChainVisualBridge',{addUnit(){}});
 c.ChainUnitManager={acquireUnitData(){return {};},acquireUnit(){return {};},
  initializeAggregateUnit(){},beginNativeStep(){},updateVerticalAggregate(){throw Error('aggregate path excluded');}};
 c.ShotgunPattern={MAX_AGE:180};c.EnhancedCooldownWheel={I:()=>({每帧毫秒:1000/30})};
 c._root.联弹系统={};let randomCalls=0,mapCalls=0,hitTest=()=>false;
 const random=c.LinearCongruentialEngine.getInstance();
 // Execute the real Number-arithmetic LCG and integer-offset helper. A local
 // seeded stream is isolated per paired shot; this is not the global game RNG.
 c._root.随机偏移=spread=>{randomCalls++;return random.randomOffset(spread);};
 c._root.collisionLayer={hitTest(x,z){mapCalls++;return hitTest(x,z);}};
 c._root.gameworld={probe:{}};c.TargetCacheManager={findHero:()=>null};
 const logic=read(LOGIC);
 for(const name of ['生成单元体','渲染组','纵向联弹更新','纵向联弹组装']){
  const s=logic.replace(new RegExp('_root\\.联弹系统\\.'+name+'\\s*=\\s*function\\('),'\nentry=function(');
  const body=eraseTypes(functionBody(s,'entry'),['ChainGroup','ChainUnitData','HalfPierceBudget']);
  c._root.联弹系统[name]=vm.runInContext('('+body+')',c,{filename:LOGIC+':'+name});
 }
 const rigs=new Map();
 function rig(kind,mirror,weapon){
  const key=[kind,mirror,weapon].join('/');if(rigs.has(key))return rigs.get(key);
  const f=api.equippedRifle(kind,mirror);f.e.rt.load(PREFIX+'sara/util/Vector.as');f.e.rt.load(SHOOT+'WeaponFireCore.as');
  const coords=weapon==='rifle'?(kind==='cowboy'?[223.6,-39.15]:[246.95,-37.55]):[320.5,38.25];
  f.tip._x=f.tip._matrix.tx=coords[0];f.tip._y=f.tip._matrix.ty=coords[1];
  f.u.自瞄中=f.c.scopeLive=true;f.u.动作A=true;f.aim.begin(f.u);
  f.m.子弹属性={子弹种类:weapon==='rifle'?'普通子弹':'纵向机枪联弹-加强普通子弹'};
  rigs.set(key,f);return f;
 }
 function pose(spec){
  const f=rig(spec.actor,spec.mirror,spec.weapon),{u,c,m,world,xy,tip,skin}=f,t=world.target;
  const d=spec.mirror?-1:1;
  u._matrix.a=d;u._xscale=d*100;u.方向=d<0?'左':'右';u.Z轴坐标=spec.shooterZ||0;
  Object.assign(t,{_x:spec.x,_y:spec.z,Z轴坐标:spec.z,hp:100,身高:spec.height||175,浮空高度:0});
  let boxReads=0;
  t.area={getRect(){boxReads++;const b=spec.box;return {xMin:b.left,xMax:b.right,yMin:b.top,yMax:b.bottom};}};
  const recoil=spec.actor==='cowboy'?f.f.rig._recoil:f.f.rig._recoil[0];
  recoil.back=spec.recoil||0;recoil.pitch=0;
  f.pose();
  const muzzle=xy(tip),tip2=xy(skin,tip._x+256,tip._y),length=Math.hypot(tip2.x-muzzle.x,tip2.y-muzzle.y);
  const bore={x:(tip2.x-muzzle.x)/length,y:(tip2.y-muzzle.y)/length};
  const point=u.__tacticalAimSession.point;
  const props={子弹种类:m.子弹属性.子弹种类,子弹速度:spec.speed||50,Z轴攻击范围:25};
  c.WeaponFireCore.updateMuzzlePosition(u,tip,props);
  let finalAim=null;const project=c.WeaponFireCore.projectAimPoint;
  c.WeaponFireCore.projectAimPoint=function(p,x,y,z){finalAim={x,y,z};return project.call(c.WeaponFireCore,p,x,y,z);};
  try{c.WeaponFireCore.applyAimingLogic(u,'长枪',props,tip);}finally{c.WeaponFireCore.projectAimPoint=project;}
  return {origin:{x:props.shootX,y:props.shootY,z:props.shootZ},bore,
   // Deliberately keep the prepared point as candidate input. WFC may later
   // use legacy fallback; finalAim observes that authority without changing it.
   // Residual reversals falsify reusing the earlier snapshot as a final gate.
   aim:{x:point.worldX,y:point.worldY,z:point.worldZ},finalAim,box:{...spec.box},
   ready:m.__gunPoseProbe.ready,plan:JSON.parse(JSON.stringify(m.__gunAimBasis.plan||null)),
   props:JSON.parse(JSON.stringify(props)),boxReads,source:'production-rig-and-fire-methods/display-port'};
 }
 function project(origin,aim,speed,vertical,ground=false,sourceDepth=null){
  const p={shootX:origin.x,shootY:origin.y,shootZ:origin.z,子弹速度:speed};
  if(!c.WeaponFireCore.projectAimPoint(p,aim.x,aim.y,aim.z))return null;
  if(vertical){const frames=Math.max(Math.abs(aim.x-origin.x),Math.abs(aim.y-origin.y))/speed;
   p.__tacticalDepth={frames,z:aim.z,originalZ:origin.z,step:(aim.z-origin.z)/frames,ground,automatic:!ground};
   if(ground)p.__tacticalDepth.x=aim.x;
   // Only retain an authorization already present in the original shot. This
   // research port cannot grant active-scope authority to synthetic/manual fire.
   if(!ground&&sourceDepth?.scopeGun&&origin.y>origin.z)p.__tacticalDepth.scopeGun=true;
   p.__tacticalProjection=true;}
  return p;
 }
 function shot(props,profile,seed,map){
  random.restoreState(seed>>>0);randomCalls=mapCalls=0;hitTest=map||(()=>false);
  const b={...props,_x:props.shootX,_y:props.shootY,Z轴坐标:props.shootZ,
   _rotation:(Math.atan2(props.速度Y,props.速度X)*180/Math.PI+360)%360,_xscale:100,_yscale:100,_alpha:100,_visible:true,发射者名:'probe',
   xmov:props.速度X,ymov:props.速度Y,flags:profile.pierce?6:66,stateFlags:0,
   baseAsset:profile.vertical?'纵向机枪联弹':'普通子弹',子弹种类:profile.pierce?'纵向机枪联弹-穿刺子弹':'纵向机枪联弹-加强普通子弹',
   霰弹值:profile.split,发射计划帧数:profile.period,子弹散射度:profile.spread,
   continuationChance:profile.half?50:0,武器扩散倍率:1,removeMovieClip(){this.dead=true;}};
  const movement=c.LinearBulletMovement.create(props.速度X,props.速度Y,props.ZY比例,props.Z偏移,props.__tacticalDepth);
  const poly=new c.PolygonCollider(),aabb=new c.AABBCollider();let g=null;
  if(profile.vertical){
   g=new c.ChainGroup(null,b,c._root.联弹系统.纵向联弹更新,c._root.联弹系统.渲染组);
   Object.assign(g,{isObject:true,nativeGroupOwned:true,aggregate:false,盒x:7,盒y:-5,盒宽:10,盒高:10,盒固有半宽:12.5,盒固有半高:12.5});
   b.chainGroup=g;c._root.联弹系统.纵向联弹组装(g);
  }
  function update(){if(g)g.update(g);}
  function move(){movement.updateMovement(b);}
  function contact(target,frame){
   c._root.帧计时器.当前帧数=frame;c.AABBCollider.zoneFrame=frame;
   let result,z=b.Z轴坐标,box=target.box;
   if(g){
    aabb.updateFromChainObject(b);
    const center=g.盒x+g.盒宽*0.5;
    const isPoly=profile.pierce||(b._rotation!==0&&b._rotation!==180);
    if(g.depthSlope!==0){
     let along=center;
     if(!isPoly){
      const touch=(Math.max(aabb.left,box.left)+Math.min(aabb.right,box.right))*.5;
      along=(touch-b._x)*g.rcos;}
     z=g.gunContactZ(b,along);
    }
    const offset=z-target.z;if(!(Math.abs(offset)<25))return null;
    if(aabb.right<box.left||aabb.left>=box.right||aabb.bottom<=box.top+offset||aabb.top>=box.bottom+offset)return null;
    if(isPoly){
     poly.updateFromChainObject(b);
     const other={getAABB(off){return {left:box.left,right:box.right,top:box.top+off,bottom:box.bottom+off};}};
     result=poly.checkCollision(other,offset);
     if(!result.isColliding&&profile.pierce&&box.right-box.left+25<=g.axialAdvance&&c.PolygonCollider.bridgeGunGap(g,b,box,offset))result=c.PolygonCollider.result;
     if(!result.isColliding)return null;
    }else{
     // Horizontal non-piercing queue uses group AABB, not the 25x25 polygon.
     const l=Math.max(aabb.left,box.left),r=Math.min(aabb.right,box.right);
     const t=Math.max(aabb.top,box.top+offset),bt=Math.min(aabb.bottom,box.bottom+offset);
     // The production queue uses its broad phase directly here, even for a
     // zero-width group box on the first half5 frame. Do not add a new gate.
     result={isColliding:true,overlapCenter:{x:(l+r)>>1,y:(t+bt)>>1},overlapRatio:1};
    }
    if(!g.gunReachable(b,result.overlapCenter))return null;
   }else{
    const offset=z-target.z;if(!(Math.abs(offset)<25))return null;
    const l=Math.max(b._x-12.5,box.left),r=Math.min(b._x+12.5,box.right);
    const t=Math.max(b._y-12.5,box.top+offset),bt=Math.min(b._y+12.5,box.bottom+offset);
    if(!(r>l&&bt>t))return null;
    result={overlapCenter:{x:(l+r)*0.5,y:(t+bt)*0.5},overlapRatio:(r-l)*(bt-t)/625};
   }
   return {x:result.overlapCenter.x,y:result.overlapCenter.y,z,ratio:result.overlapRatio,frame,target:target.id};
  }
  return {b,g,update,move,contact,shouldDestroy:()=>c.NormalBulletLifecycle.BASIC.shouldDestroy(b),counters:()=>({randomCalls,randomFinal:random.captureState(),mapCalls,births:g?g.count:1}),
   budget:c.HalfPierceBudget,ports:['identity zone','pool/display bridge','target queue enumeration','no HP/dodge/armor/events settlement']};
 }
 return {pose,project,shot,context:c,sourceFiles:rt.sources,api};
}
module.exports={createPort,PREFIX,SHOOT,CHAIN,COLLIDER,LOGIC};
