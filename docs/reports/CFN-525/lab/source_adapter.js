// Research only: executes selected frozen AS2 method bodies in Node, NOT AVM1.
// Display transforms, queue traversal and settlement are explicitly controlled ports.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const BASE='scripts/类定义/org/flashNight/';
function createAdapter(repo){
 const {functionBody,eraseTypes}=require(path.join(repo,'tools/cf6-soldier-assets/offline/as2-source.js'));
 const {loadClass}=require(path.join(repo,'tools/fire-cadence/timer-source.js'));
 const r={gameworld:{},帧计时器:{当前帧数:0},联弹系统:{},调试模式:false};
 const c=vm.createContext({_root:r,Math,Number,String,Boolean,Object,Array,isNaN,isFinite,Infinity,NaN,
  Vector:function(x,y){this.x=x||0;this.y=y||0;},Matrix:function(){},trace(){},CollisionResult:{FALSE:{isColliding:false},ORDERFALSE:{isColliding:false},YORDERFALSE:{isColliding:false}},
  TargetCacheManager:{getCachedEnemy:()=>r.candidates,findHero:()=>r.gameworld.hero},
  EnhancedCooldownWheel:{I:()=>({每帧毫秒:1000/30})},HalfPierceBudget:{bind(){}},ShotgunPattern:{MAX_AGE:600},
  ChainUnitManager:{acquireUnitData:()=>({}),acquireUnit:()=>({}),initializeAggregateUnit(){},beginNativeStep(){}},
  org:{flashNight:{arki:{render:{ChainVisualBridge:{addUnit(){}}},bullet:{BulletComponent:{Lifecycle:{ChainObjectLifecycle:{BASIC_RANGE:900}}}}}}}
 });
 const normalGeometry=require('./normal_geometry').readNormalGeometry(repo);
 const files=normalGeometry.files.slice();
 const full=p=>path.join(repo,BASE+p);
 for(const [name,p] of [['UnitUtil','arki/unit/UnitUtil.as'],['GunPoseMath','arki/unit/Action/Shoot/GunPoseMath.as'],['TacticalAimController','arki/unit/Action/Shoot/TacticalAimController.as'],['LinearBulletMovement','arki/bullet/BulletComponent/Movement/LinearBulletMovement.as'],['HalfPierceBudget','arki/bullet/BulletComponent/Chain/HalfPierceBudget.as']]){
  loadClass(c,full(p),name,['Matrix','LinearBulletMovement','HalfPierceBudget','ChainGroup']);files.push(BASE+p);
  for(const m of fs.readFileSync(full(p),'utf8').matchAll(/#include\s+"\.\.\/macros\/([^\"]+)"/g))files.push('scripts/macros/'+m[1]);
 }
 function selected(name,p,names,statics=[]){
  const text=fs.readFileSync(full(p),'utf8');files.push(BASE+p);
  const fields=[...text.matchAll(/(?:public|private)\s+(?:static\s+)?var\s+([\w\u0080-\uffff]+)\s*:\s*\w+/g)].map(x=>x[1]);
  c[name]=c[name]||{};
  const normalized=text.replace(/(?:public|private)\s+(?:static\s+)?function\s+(\w+)\s*\(/g,(_,n)=>'\n'+n+'=function(');
  for(const n of names){
   let fn=functionBody(normalized,n).replace(/#include\s+"\.\.\/macros\/([^\"]+)"/g,(_,leaf)=>{files.push('scripts/macros/'+leaf);return fs.readFileSync(path.join(repo,'scripts/macros',leaf),'utf8');});
   fn=eraseTypes(fn,['Vector','Matrix','ChainGroup','ChainUnitData','HalfPierceBudget','ICollider','CollisionResult','AABB','AbstractColliderFactory','IColliderFactory']);
   if(n==='gunReachable')fn=fn.replace('if (原始坐标y + step * rsin > z ||','_root.__pathSample(step, 原始坐标x + step * rcos, 原始坐标y + step * rsin, z);\n            if (原始坐标y + step * rsin > z ||');
   const i=fn.indexOf('{');fn=fn.slice(0,i+1)+'with('+name+'){with(this){'+fn.slice(i+1,-1)+'}}}';
   c[name][n]=vm.runInContext('('+fn+')',c,{filename:p+':'+n});
  }
  return ()=>{const obj={};for(const f of fields)obj[f]=undefined;for(const n of names)if(!statics.includes(n))obj[n]=c[name][n];return obj;};
 }
 selected('WeaponFireCore','arki/unit/Action/Shoot/WeaponFireCore.as',['applyAimingLogic','projectAimPoint','resetAimingProperties']);
 selected('ShootingAngleCalculator','arki/bullet/BulletComponent/Utils/ShootingAngleCalculator.as',['calculate']);
 selected('BulletFactory','arki/bullet/Factory/BulletFactory.as',['sampleScatterOffset']);
 const factorySource=fs.readFileSync(full('arki/bullet/Factory/BulletFactory.as'),'utf8');
 const rotationExpression=factorySource.match(/Obj\._rotation\s*=\s*\(zyRatio && speedX && speedY\)[\s\S]*?;/);
 if(!rotationExpression)throw new Error('Factory heading source changed');
 const sourceRotation=vm.runInContext('(function(Obj,zyRatio,speedX,speedY,scatteringAngle){'+rotationExpression[0]+'return Obj._rotation;})',c);
 const newGroup=selected('ChainGroup','arki/bullet/BulletComponent/Chain/ChainGroup.as',['bindVerticalGun','gunContactZ','gunReachable']);
 const newPoly=selected('PolygonCollider','arki/bullet/BulletComponent/Collider/PolygonCollider.as',['initCacheArrays','getAABB','checkCollision','updateFromChainObject','bridgeGunGap'],['bridgeGunGap']);
 c.PolygonCollider.MAX_POINTS=16;c.PolygonCollider.AABB={};c.PolygonCollider.result={isColliding:true,overlapCenter:{},overlapRatio:1};
 c.AABBCollider={zoneA:1,zoneB:0,zoneC:0,zoneD:1,zoneTx:0,zoneTy:0,zoneFrame:0};
 const newLife=selected('NormalBulletLifecycle','arki/bullet/BulletComponent/Lifecycle/NormalBulletLifecycle.as',['shouldDestroy','checkMapCollision']);
 const newRng=selected('SourceRng','naki/RandomNumberEngine/LinearCongruentialEngine.as',['randomOffset']);
 const chainPath='scripts/逻辑/战斗系统/战斗系统_fs_联弹管理.as';files.push(chainPath);
 const src=fs.readFileSync(path.join(repo,chainPath),'utf8').replace(/(_root\.联弹系统\.[\w\u0080-\uffff]+)\s*=\s*function/g,'$1=function');
 const tpl=src.match(/注册对象化模板\("纵向机枪联弹",\s*(-?[\d.]+),\s*(-?[\d.]+),\s*([\d.]+),\s*([\d.]+)/);
 if(!tpl)throw new Error('Missing vertical gun template registration');const template=tpl.slice(1,5).map(Number);
 for(const n of ['生成单元体','纵向联弹更新','纵向联弹组装','渲染组']){
  let fn=eraseTypes(functionBody(src,'_root.联弹系统.'+n),['ChainGroup','ChainUnitData','HalfPierceBudget','Matrix']);
  r.联弹系统[n]=vm.runInContext('('+fn+')',c,{filename:chainPath+':'+n});
 }
 const mutations=[];
 function targetObj(t){return {_name:t.id||'target',_x:t.x,_y:t.y,Z轴坐标:t.z,hp:t.alive===false?0:100,身高:t.height,中心高度:t.centerHeight,浮空高度:t.air||0,状态:t.prone?'倒地':'站立',aabbCollider:t.cachedBox||t.box};}
 function selectPoint(s,variant,ops){
  const t=targetObj(s.target),out={};r.candidates=(s.targets||[s.target]).map(targetObj);
  let target=t,source='scope-auto',ambiguous=false;
  if(s.mode==='manual'){
   const p=s.pointer;out.worldX=p.x;out.worldY=p.y;
   if(p.valid===false)return {valid:false,reason:'NO_POINTER',source:'keyboard'};
   if(s.keyboardPriority)return {valid:false,reason:'KEYBOARD_PRIORITY',source:'keyboard'};
   const unit={_x:s.actorX||0,Z轴坐标:s.muzzle[2]},session={reticle:{索敌距离:2000},depthPoint:{}};
   ops.candidateVisits+=r.candidates.length;
   target=c.TacticalAimController.hover(unit,session,p.x,p.y);
   if(target){const b=target.aabbCollider;ambiguous=!b||!(b.right>b.left&&b.bottom>b.top&&p.x>=b.left&&p.x<=b.right&&p.y>=b.top&&p.y<=b.bottom);}
   if(variant.strict&&target&&ambiguous)target=null;
   if(target){out.worldZ=target.Z轴坐标;source='mouse-target';}
   else if(p.y<s.ymin){out.worldZ=s.muzzle[2];source='mouse-corridor';}
   else {out.worldZ=Math.min(p.y,s.ymax||800);source='mouse-ground';}
  }else{
   if(s.target.alive===false)return {valid:false,reason:'NO_TARGET',source};
   const valid=c.TacticalAimController.targetPoint(t,out);
   if(variant.point&&s.target.box){
    // Research fresh-box port: actual getRect cost is counted, not hidden in a cache claim.
    const b=s.target.box;ops.displayQueries++;ops.temporaryObjects++;
    if(Object.values(b).every(Number.isFinite)&&b.right>b.left&&b.bottom>b.top){
     if(variant.point==='center'||!valid){out.worldX=(b.left+b.right)/2;out.worldY=(b.top+b.bottom)/2;}
     else {const ix=Math.min(4,(b.right-b.left)*.25),iy=Math.min(4,(b.bottom-b.top)*.25);out.worldX=Math.min(b.right-ix,Math.max(b.left+ix,out.worldX));out.worldY=Math.min(b.bottom-iy,Math.max(b.top+iy,out.worldY));}
     out.worldZ=t.Z轴坐标;
    }
   }
   if(![out.worldX,out.worldY,out.worldZ].every(Number.isFinite))return {valid:false,reason:'INVALID_GEOMETRY',source};
  }
  return {valid:true,...out,source,selected:target?target._name:null,ambiguous};
 }
 function shoot(s,variant){
  const ops={aimQueries:1,candidateVisits:0,displayQueries:0,temporaryObjects:0,crossEndpointCalls:0,pathSamples:0,cacheHit:0,cacheInvalid:0};
  const point=selectPoint(s,variant,ops),before=s.muzzle.slice();let muzzle=before.slice(),pose={allowed:true,kind:'fixed-controlled'};
  if(point.valid&&s.pose){
   const b=s.pose.basis,sign=s.facing||1,a={};
   const allowed=c.GunPoseMath.planLongAim(a,b,(point.worldX-s.actorX)*sign,point.worldY-s.actorY);
   pose={allowed:allowed&&!a.limited,kind:'source-plan-controlled-transform',...a};
   if(allowed){muzzle=[s.actorX+sign*(b.pivotX+a.dx+(b.lengthAlong-a.tuck)*a.cos-b.boreOffset*a.sin),s.actorY+b.pivotY+a.dy+(b.lengthAlong-a.tuck)*a.sin+b.boreOffset*a.cos,s.muzzle[2]];}
   if(s.mode==='manual'&&pose.allowed){const dx=(point.worldX-muzzle[0])*sign,dy=point.worldY-muzzle[1];pose.allowed=(dx*a.cos+dy*a.sin)>.05&&dx>=-.2;}
  }
  const base={id:s.id,variant:variant.name,inputMode:s.mode,target:point.selected,point,muzzleBefore:before,muzzleAfter:muzzle,pose,ops,
   evidence:'SOURCE_METHODS_WITH_CONTROLLED_PORTS',unobserved:['AVM1','real_display_transform','Host_input_order','HP','MISS_roll','full_queue_budget','GC']};
  if(!point.valid||!pose.allowed)return {...base,projectionAvailable:false,emitted:'NOT_RUN',reason:point.reason||'POSE_REJECT',contacts:[],trace:[]};
  const p={shootX:muzzle[0],shootY:muzzle[1],shootZ:muzzle[2],子弹速度:s.speed||50,子弹种类:s.weapon==='normal'?'普通子弹':'纵向机枪联弹-'+(s.weapon==='m134'?'加强普通子弹':'次级穿刺子弹')};
  let originalZ=p.shootZ;
  // manual snapshot baseline is executed through production applyAimingLogic.
  if(s.mode==='manual'){
   const tip={},owner={man:{枪:{枪:{装扮:{枪口位置:tip}}}},__tacticalAimSession:{mouseEquipped:true},自瞄中:false};
   const saved=c.TacticalAimController.manualShotPoint;c.TacticalAimController.manualShotPoint=()=>point;
   try{c.WeaponFireCore.applyAimingLogic(owner,'长枪',p,tip);}finally{c.TacticalAimController.manualShotPoint=saved;}
  }else if(!variant.point&&!variant.birth){
   r.gameworld.target=targetObj(s.target);c.WeaponFireCore.applyAimingLogic({自瞄中:true,攻击目标:'target'},'长枪',p,null);
  }else{
   if(variant.birth&&p.shootY>p.shootZ)p.shootZ=p.shootY+1;
   c.WeaponFireCore.projectAimPoint(p,point.worldX,point.worldY,point.worldZ);
   if(s.weapon!=='normal'){
    const ticks=Math.max(Math.abs(point.worldX-p.shootX),Math.abs(point.worldY-p.shootY))/p.子弹速度;
    p.__tacticalDepth={frames:ticks,z:point.worldZ,originalZ,step:(point.worldZ-p.shootZ)/ticks,ground:false,automatic:true};
   }
  }
  if(!Number.isFinite(p.速度X)||!Number.isFinite(p.速度Y))return {...base,projectionAvailable:false,emitted:'NOT_RUN',reason:'PROJECTION_FAILED',contacts:[],trace:[]};
  const b={...p,_x:p.shootX,_y:p.shootY,Z轴坐标:p.shootZ,_rotation:Math.atan2(p.速度Y,p.速度X)*180/Math.PI,_xscale:100,_yscale:100,_alpha:100,_visible:true,xmov:p.速度X,ymov:p.速度Y,霰弹值:s.count||5,子弹散射度:s.spread||0,武器扩散倍率:1,发射计划帧数:s.D||9,baseAsset:'纵向机枪联弹',stateFlags:0,发射者名:'hero',flags:s.weapon==='pierce'?6:(s.weapon==='m134'?66:64),continuationChance:s.weapon==='m134'?50:0};
  r.gameworld.hero={};
  const pathChecks=[];r.__pathSample=(travel,x,y,z)=>{ops.pathSamples++;if(pathChecks.length<4||y>z)pathChecks.push({travel,x,y,z,gap:z-y,kind:'gunReachable'});};
  r.collisionLayer={hitTest(x,z){const hit=(s.walls||[]).some(w=>x>=w.left&&x<=w.right&&z>=w.zmin&&z<=w.zmax);if(hit)pathChecks.push({x,z,hit,kind:'map'});return hit;}};
  const random=newRng();random.seed=s.seed||1;let draws=0;const randomPrefix=[];
  r.随机偏移=n=>{if(s.noJitter)return 0;draws++;const v=random.randomOffset(n);if(randomPrefix.length<12)randomPrefix.push([n,v]);return v;};
  c.LinearCongruentialEngine={getInstance:()=>({randomOffset:r.随机偏移})};
  const shootingAngle=c.ShootingAngleCalculator.calculate(b,{方向:(s.facing||Math.sign(p.速度X)||1)<0?'左':'右',_rotation:0});
  const scatteringAngle=shootingAngle+(s.weapon==='normal'?c.BulletFactory.sampleScatterOffset(b):0);
  b._rotation=sourceRotation(b,p.ZY比例,p.速度X,p.速度Y,scatteringAngle);
  b.xmov=p.子弹速度*Math.cos(scatteringAngle*Math.PI/180);b.ymov=p.子弹速度*Math.sin(scatteringAngle*Math.PI/180);
  const movement=new c.LinearBulletMovement(p.速度X,p.速度Y,p.ZY比例,p.Z偏移);if(p.__tacticalDepth)movement.bindAimDepth(p.__tacticalDepth,true);
  const life=newLife();life.rangeThreshold=s.range||900;
  let g=null,poly=null;
  if(s.weapon!=='normal'){
   g=newGroup();Object.assign(g,{bullet:b,area:null,isObject:true,nativeGroupOwned:true,aggregate:false,halfPierce:null,单元体列表:[],盒x:template[0],盒y:template[1],盒宽:template[2],盒高:template[3],盒固有半宽:12.5,盒固有半高:12.5,rVer:0,render:r.联弹系统.渲染组});b.chainGroup=g;
   r.联弹系统.纵向联弹组装(g);poly=newPoly();Object.assign(poly,{p1:{},p2:{},p3:{},p4:{}});poly.initCacheArrays();
  }
  let contacts=[],trace=[],reason='NO_CONTACT',exitFrame=null;
  const targets=(s.targets||[s.target]).filter(t=>t.alive!==false&&t.box).slice().sort((a,b)=>a.box.left-b.box.left),seen=new Set();
  if((s.weapon==='pierce'||s.weapon==='m134')&&b.xmov<0)targets.reverse();
  for(let frame=1;frame<=(s.maxFrames||40);frame++){
   r.帧计时器.当前帧数=frame;c.AABBCollider.zoneFrame=frame;
   if(g)r.联弹系统.纵向联弹更新(g);
   if(g&&g.halfPierce&&!g.halfPierce.started){
    g.halfPierce.started=true;
    if(targets.length&&life.shouldDestroy(b)){
     reason=b._y>b.Z轴坐标?'HALF_PIERCE_BIRTH_GROUND':'HALF_PIERCE_BIRTH_MAP';exitFrame=frame;
     trace.push({frame,parentBefore:{x:b._x,y:b._y,z:b.Z轴坐标},rejects:[['all',reason]],stage:'queue-precheck'});break;
    }
   }
   const nb=normalGeometry.box;
   const width=g?g.盒宽:nb.right-nb.left,height=g?g.盒高:nb.bottom-nb.top,lx=g?g.盒x:nb.left,ly=g?g.盒y:nb.top;
   const co=g?g.rcos:Math.cos(b._rotation*Math.PI/180),si=g?g.rsin:Math.sin(b._rotation*Math.PI/180);
   const corners=[[lx,ly],[lx+width,ly],[lx+width,ly+height],[lx,ly+height]].map(([x,y])=>({x:b._x+co*x-si*y,y:b._y+si*x+co*y}));
   const aabb={left:Math.min(...corners.map(q=>q.x)),right:Math.max(...corners.map(q=>q.x)),top:Math.min(...corners.map(q=>q.y)),bottom:Math.max(...corners.map(q=>q.y))};
   const pointset=!!g&&(s.weapon==='pierce'||(b._rotation!==0&&b._rotation!==180));if(pointset)poly.updateFromChainObject(b);
   const center={x:b._x+co*(lx+width*.5)-si*(ly+height*.5),y:b._y+si*(lx+width*.5)+co*(ly+height*.5)};
   const rejects=[];let zCenter=g?g.gunContactZ(b,lx+width*.5):b.Z轴坐标;
   for(const t of targets){
    const box=t.box;let z=pointset?zCenter:b.Z轴坐标;
    if(g&&!pointset&&g.depthSlope!==0)z=g.gunContactZ(b,((Math.max(aabb.left,box.left)+Math.min(aabb.right,box.right))*.5-b._x)*g.rcos);
    const off=z-t.z;
    if(Math.abs(off)>=(s.zRange||25)){rejects.push([t.id,'Z_REJECT']);continue;}
    if(aabb.left>=box.right||aabb.right<box.left||aabb.bottom<=box.top+off||aabb.top>=box.bottom+off){rejects.push([t.id,'XY_REJECT']);continue;}
    let contact={x:(Math.max(aabb.left,box.left)+Math.min(aabb.right,box.right))>>1,y:(Math.max(aabb.top,box.top+off)+Math.min(aabb.bottom,box.bottom+off))>>1},bridge=false;
    if(pointset){
     const bb={getAABB:o=>({left:box.left,right:box.right,top:box.top+o,bottom:box.bottom+o})};
     const result=poly.checkCollision(bb,off);
     if(!result.isColliding){
      if(s.weapon!=='pierce'||box.right-box.left+25>g.axialAdvance||!c.PolygonCollider.bridgeGunGap(g,b,box,off)){rejects.push([t.id,'POLYGON_REJECT']);continue;}
      contact={...c.PolygonCollider.result.overlapCenter};bridge=true;
     }else contact={...result.overlapCenter};
    }
    if(g&&!g.gunReachable(b,contact)){rejects.push([t.id,'PATH_BLOCKED']);continue;}
    // Contact only. No damage roll or hit budget is invented here.
    if(!seen.has(t.id)){seen.add(t.id);contacts.push({target:t.id,frame,point:contact,z,bridge});}
   }
   const beforeMove={x:b._x,y:b._y,z:b.Z轴坐标};movement.updateMovement(b);
   const destroyed=life.shouldDestroy(b);if(destroyed){reason=b._y>b.Z轴坐标?'GROUND_EXIT':(Math.abs(b._x-p.shootX)>life.rangeThreshold||Math.abs(b._y-p.shootY)>life.rangeThreshold?'RANGE_EXIT':'MAP_EXIT');exitFrame=frame;}
   if(s.trace||frame<=2||destroyed||contacts.some(x=>x.frame===frame))trace.push({frame,count:g?g.count:1,parentBefore:beforeMove,parentAfter:{x:b._x,y:b._y,z:b.Z轴坐标},proxy:center,proxyZ:zCenter,rejects,groundGap:b.Z轴坐标-b._y});
   if(destroyed)break;
  }
  return {...base,projectionAvailable:true,emitted:'NOT_RUN',velocity:[p.速度X,p.速度Y],depth:p.__tacticalDepth||null,zy:[p.ZY比例,p.Z偏移],birthZ:p.shootZ,displayRotation:b._rotation,normalLocalBox:s.weapon==='normal'?normalGeometry.box:null,contacts,firstContact:contacts[0]||null,exitFrame,reason:contacts.length?'CONTACT_THEN_'+reason:reason,trace,pathChecks,rngDraws:draws,randomPrefix,
   settlement:{status:'NOT_RUN',reason:'geometry-only; production transaction tests recorded separately'},modelBoundary:{nativeGroupNonAggregate:true,chainBeginNativeStep:'controlled no-op; nonaggregate coordinates source-driven',queueTraversal:'controlled target loop; source-order directions; no consumed hit budgets',collision:'source polygon/bridge/path; broad AABB algebra transcription; normal frozen XFL nominal area with source heading',displayTransform:'unit affine port; real getRect/twip quantization NOT_RUN',damageBudget:'NOT_RUN'}};
 }
 return {shoot,selectPoint,context:c,root:r,files,mutations,template,normalGeometry};
}
const VARIANTS=[{name:'current'},{name:'clamp',point:'clamp'},{name:'center',point:'center'},{name:'birth',birth:true},{name:'center_birth',point:'center',birth:true},{name:'clamp_birth',point:'clamp',birth:true},{name:'strict',strict:true},{name:'clamp_strict',point:'clamp',strict:true}];
if(require.main===module){
 const args=process.argv.slice(2),get=n=>args[args.indexOf(n)+1];const repo=path.resolve(get('--repo')),input=JSON.parse(fs.readFileSync(get('--input'),'utf8')),out=get('--out');
 const a=createAdapter(repo),results=[];for(const s of input.cases||input)for(const v of VARIANTS)results.push(a.shoot(s,v));
 fs.writeFileSync(out,JSON.stringify({sourceFiles:a.files,variants:VARIANTS,results})+'\n');
 console.log(JSON.stringify({cases:(input.cases||input).length,results:results.length,out}));
}
module.exports={createAdapter,VARIANTS};
