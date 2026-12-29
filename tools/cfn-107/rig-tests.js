'use strict';
// Executes production AS2 method bodies through the existing #396 source port.
// Matrix/display-list adapters below are test ports, not AVM1 or native placement evidence.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const crypto=require('node:crypto');
const {createRuntime,ROOT}=require('../cfn-396/as2-source-runtime');
const {shape,eraseDeclaredTypes}=require('../fire-cadence/syntax-check');
const SHOOT='scripts/类定义/org/flashNight/arki/unit/Action/Shoot/';
const FILES=['GunPoseMath.as','GunPoseTransition.as','GunReloadData.as','GunReloadDriver.as','GunRecoilState.as','CowboyLongGunRig.as'];
const POSES='flashswf/arts/new/cowboy_utils/CowboyLongGunPoseData.as';
let checks=0;const cases=[];
function check(value,label){checks++;assert.ok(value,label);}
function eq(a,b,label){checks++;assert.deepEqual(a,b,label);}
function near(a,b,label,tolerance=1e-7){check(Number.isFinite(a)&&Math.abs(a-b)<tolerance,label||`${a} ~= ${b}`);}
function test(name,body){const before=checks;body();cases.push({name,checks:checks-before,status:'passed'});}
function environment(mutant){
 const rt=createRuntime({transformSource(source,relative){return mutant?mutant(source,relative):source;}}),c=rt.context;
 let matrixAllocations=0;
 function Matrix(a=1,b=0,cc=0,d=1,tx=0,ty=0){matrixAllocations++;Object.assign(this,{a,b,c:cc,d,tx,ty});}
 Matrix.prototype.clone=function(){return new Matrix(this.a,this.b,this.c,this.d,this.tx,this.ty);};
 c.Matrix=Matrix;c.random=()=>0;
 c._root.暂停=false;c._root.主角函数={清理射击任务(){c.cleanups++;},取消混合换弹(){c.cancels++;}};
 c.cleanups=c.cancels=0;
 c.TacticalAimController={sampleAngle(){return c.goal;}};c.goal=NaN;
 c.ShootCore={isPresentationControlled(){return false;}};
 c.TargetCacheManager={findHero(){return null;}};
 c.WeaponAmmoRuntime={beginReload(){}};
 c.LongGunSubWeaponCore={isManualReloadRequest(){return false;},isLinkedReloadRequest(){return false;},clearReloadRequest(){}};
 rt.load('scripts/类定义/org/flashNight/arki/unit/UnitUtil.as');
 rt.load('scripts/类定义/org/flashNight/arki/unit/CombatLoad.as');
 rt.load(SHOOT+'ReloadManager.as');
 for(const f of FILES)rt.load(SHOOT+f);
 vm.runInContext(eraseDeclaredTypes(fs.readFileSync(path.join(ROOT,POSES),'utf8')).source,c,{filename:POSES});
 function clip(name,parent,m=new Matrix()){
  const o={_name:name,_parent:parent,_matrix:m,_matrixWrites:0,_x:m.tx,_y:m.ty};
  o.transform={};
  Object.defineProperty(o.transform,'matrix',{get(){return o._matrix.clone();},set(v){o._matrixWrites++;o._matrix=new Matrix(v.a,v.b,v.c,v.d,v.tx,v.ty);}});
  o.localToGlobal=p=>{for(let q=o;q;q=q._parent){const a=q._matrix,x=p.x,y=p.y;p.x=a.a*x+a.c*y+a.tx;p.y=a.b*x+a.d*y+a.ty;}};
  o.globalToLocal=p=>{const chain=[];for(let q=o;q;q=q._parent)chain.push(q);for(const q of chain.reverse()){const a=q._matrix,det=a.a*a.d-a.b*a.c,x=p.x-a.tx,y=p.y-a.ty;p.x=(a.d*x-a.c*y)/det;p.y=(-a.b*x+a.a*y)/det;}};
  if(parent)parent[name]=o;return o;
 }
 function fixture(options={}){
  c._root.帧计时器.当前帧数=0;
  const unit=clip('hero',null);Object.assign(unit,{状态:'长枪站立',攻击模式:'长枪',长枪:{name:'probe',value:{shot:0}},长枪属性:{},长枪弹匣容量:30,_xscale:100});
  const man=clip('man',unit);man.初始化长枪射击函数=function(){};man.换弹标签=false;
  const data=c.COWBOY_LG_POSE_CONFIG,base=data.idleFrame*data.stride;
  const names=['右上臂','右下臂','右手','枪','左上臂','左下臂','左手'];
  const sx=[-.492,-.4912,-.4912,-.3279,-.4919,-.4912,-.4911];
  const sy=[.492,.4912,.4912,.3279,.4919,.4912,.4911];
  for(let i=0;i<7;i++){const angle=data.poses[base+3*i+2]*Math.PI/180;clip(names[i],man,new Matrix(sx[i]*Math.cos(angle),sx[i]*Math.sin(angle),-sy[i]*Math.sin(angle),sy[i]*Math.cos(angle)));}
  const bodyBase=new Matrix(-.491317749023438,-.0395660400390625,-.0395660400390625,.491317749023438,6.1,-92);
  const headBase=new Matrix(-.49066162109375,.0206756591796875,.0206756591796875,.49066162109375,7.8,-117.7);
  clip('身体',man,bodyBase.clone());clip('头',man,headBase.clone());
  if(options.authorGuides!==false){clip('__cowboyBodyAuthor',man,bodyBase.clone());clip('__cowboyHeadAuthor',man,headBase.clone());}
  const holder=clip('枪',man.枪);const skin=clip('装扮',holder,new Matrix(-.8,0,0,.8));clip('枪口位置',skin,new Matrix(1,0,0,1,120,12));skin.__dressupPlacementIdentity={};unit.长枪_引用=skin;
  // Model sticky script ownership: a timeline jump updates only untouched guide
  // placements. Resetting the driven body here would hide the native ownership bug.
  man.gotoAndStop=function(frame){this._currentframe=frame;if(this.__cowboyBodyAuthor)this.__cowboyBodyAuthor._matrix=bodyBase.clone();if(this.__cowboyHeadAuthor)this.__cowboyHeadAuthor._matrix=headBase.clone();};
  unit.状态改变=state=>{unit.状态=state;};unit.移动=()=>{};
  let reloadCommits=0,reloadEnds=0;
  man.换弹匣=()=>{reloadCommits++;};
  const cancel=c.ReloadManager.cancelReload;
  c.ReloadManager.cancelReload=(m,back)=>{if(m===man&&back)reloadEnds++;cancel(m,back);};
  const rig=c.CowboyLongGunRig.attach(man,data);
  function tick(count=1){for(let i=0;i<count;i++){c._root.帧计时器.当前帧数++;rig.tick();}}
  function point(part){return {x:part._matrix.tx,y:part._matrix.ty};}
  return {unit,man,rig,skin,tick,point,reloads:()=>[reloadCommits,reloadEnds],bodyBase,headBase};
 }
 return {rt,c,Matrix,clip,fixture,matrixAllocations:()=>matrixAllocations};
}
if(require.main === module){
const e=environment(),{c,Matrix}=e;
const math=c.GunPoseMath;
test('source shape and BOM for exact candidate files',()=>{
 for(const name of FILES){const bytes=fs.readFileSync(path.join(ROOT,SHOOT+name));check(bytes.subarray(0,3).equals(Buffer.from([239,187,191])),'one BOM '+name);check(!bytes.subarray(3,6).equals(Buffer.from([239,187,191])),'not double BOM '+name);new vm.Script(shape(bytes.toString('utf8').replace(/^\uFEFF/,'')).source);checks++;}
});
test('two-bone annulus, mirrors, unreachable and singular counterexamples',()=>{
 const out={};
 for(const sign of [-1,1])for(const angle of [-2,-1,0,.3,1,2])for(const distance of [0,1,7,12,18,100]){
  const wx=Math.cos(angle)*distance*sign,wy=Math.sin(angle)*distance;
  check(math.solveTwoBone(out,0,0,wx,wy,10,8,sign),'finite IK');
  near(Math.hypot(out.elbowX,out.elbowY),10,'upper bone');
  near(Math.hypot(out.wristX-out.elbowX,out.wristY-out.elbowY),8,'lower bone');
  if(distance>2&&distance<18){near(out.wristX,wx,'reachable x');near(out.wristY,wy,'reachable y');check(out.reachable,'exact reachable');}
 }
 for(const invalid of [NaN,Infinity,-Infinity])check(!math.solveTwoBone(out,0,0,invalid,0,10,8,1),'reject nonfinite target');
 check(!math.solveTwoBone(out,0,0,1,1,0,8,1),'reject zero bone');
 check(!math.solveTwoBone(out,0,0,1,1,1e308,8,1),'finite but overflowing bone rejected');
});
test('one shared-gun translation preserves both grip separation and exact bone lengths',()=>{
 const a={sx:0,sy:0,wx:22,wy:3,upper:10,lower:8};const b={sx:0,sy:4,wx:17,wy:3,upper:10,lower:8};const shift={},one={},two={};
 check(math.fitSharedGrip(shift,a,b),'common reachable translation');
 for(const [arm,out] of [[a,one],[b,two]]){
  check(math.solveTwoBone(out,arm.sx,arm.sy,arm.wx+shift.dx,arm.wy+shift.dy,arm.upper,arm.lower,1),'solve translated grip');
  near(out.wristX,arm.wx+shift.dx);near(out.wristY,arm.wy+shift.dy);
 }
 near(one.wristX-two.wristX,a.wx-b.wx,'grip x separation');near(one.wristY-two.wristY,a.wy-b.wy,'grip y separation');
 check(!math.fitSharedGrip({},a,{...b,sx:1000}),'disjoint reachable regions explicitly reject');
 check(!math.fitSharedGrip({},a,{...b,wx:NaN}),'bad secondary grip rejected');
});
test('bore-offset aim hits exact projected target, limits and near-point rejection',()=>{
 const out={};
 for(const offset of [-8,0,8])for(const angle of [-.6,0,.6]){
  const target={x:150*Math.cos(angle)-offset*Math.sin(angle),y:150*Math.sin(angle)+offset*Math.cos(angle)};
  check(math.aimAngle(out,0,0,target.x,target.y,offset,.1,-80,80),'aim solve');
  const actual=out.angle*Math.PI/180+.1;
  near(Math.cos(actual)*target.y-Math.sin(actual)*target.x,offset,'bore perpendicular distance');
 }
 check(!math.aimAngle(out,0,0,0,0,0,0,-55,55),'zero target rejected');
 check(!math.aimAngle(out,0,0,0,3,4,0,-55,55),'inside bore offset rejected');
 check(!math.aimAngle(out,0,0,Infinity,3,0,0,-55,55),'infinite target rejected');
 check(math.aimAngle(out,0,0,-100,1,0,0,-55,55)&&out.limited,'back hemisphere explicit limit');
 check(!math.aimAngle(out,0,0,100,1,0,1e308,-55,55),'finite angle overflow rejected');
});
test('immutable binding matrices preserve negative determinant and never accumulate drift',()=>{
 const bind=new Matrix(-.5,.2,.1,.7,12,-3),out=new Matrix();
 const original=[bind.a,bind.b,bind.c,bind.d,bind.tx,bind.ty];
 let valid=true;for(let i=0;i<1000;i++)valid=math.writeDelta(out,bind,10,-2,13,4,.4)&&valid;check(valid,'1000 writes remain valid');
 near(out.a*out.d-out.b*out.c,bind.a*bind.d-bind.b*bind.c,'determinant');
 eq([bind.a,bind.b,bind.c,bind.d,bind.tx,bind.ty],original,'bind immutable');
 const expected=[out.a,out.b,out.c,out.d,out.tx,out.ty];math.writeDelta(out,bind,10,-2,13,4,.4);eq([out.a,out.b,out.c,out.d,out.tx,out.ty],expected,'idempotent resample');
 check(!math.writeDelta(out,bind,0,0,NaN,0,0),'bad target does not write');
 check(!math.writeDelta(out,new Matrix(1,0,0,1,1e308,1),-1e308,0,1e308,0,0),'finite matrix overflow rejected');
 eq([out.a,out.b,out.c,out.d,out.tx,out.ty],expected,'overflow cannot half-write output');
});
function recoilProfile(){return {kickBack:2.5,kickPitch:-3.74,maxBack:7.5,maxPitch:9,spring:.5,damping:.55};}
test('committed receipts, free/multibody shot, independent hands and one integration per tick',()=>{
 const a=new c.GunRecoilState(recoilProfile()),b=new c.GunRecoilState(recoilProfile());
 check(!a.commit(0,0),'failure has no kick');check(a.commit(0,9),'one shotgun emission receipt');near(a.back,2.5,'not multiplied by pellets');
 check(a.commit(0,1),'free shot also creates recoil');near(a.back,5);near(b.back,0,'off hand independent');
 check(a.advance(1,false),'first integration');const state=[a.back,a.pitch,a.advances];
 check(!a.advance(1,false),'duplicate integration rejected');eq([a.back,a.pitch,a.advances],state);
 check(!a.advance(2,true),'paused');eq([a.back,a.pitch,a.advances],state);
 check(!a.commit(0,1),'late earlier-frame receipt rejected');
 for(let i=2;i<100;i++)a.advance(i,false);near(a.back,0,'settles');near(a.pitch,0,'settles pitch');
 near(a.commits,2);near(a.projectiles,10);a.reset();check(a.commit(0,1),'new slot lifetime can restart frame clock');
});
test('Cowboy live binding, keyboard three angles, continuous sample and stable authored baseline',()=>{
 const f=e.fixture();check(f.man.__gunPoseProbe.ready,'formal live skin ready');
 const bound=f.man.__gunAimBasis;check(bound.valid&&bound.token===f.man.__gunPoseToken&&bound.item===f.unit.长枪,'exact basis identity');
 for(const [label,value] of [['上射击',-30],['射击',0],['下射击',30]]){f.rig.onShotPose(label);near(f.rig._resolvedPitch,value,'keyboard pitch');}
 c.goal=-21.7;f.rig.onShotPose('射击');near(f.rig._resolvedPitch,-21.7,'continuous source');
 c.goal=NaN;f.rig.onShotPose('射击');near(f.rig._resolvedPitch,0,'invalid sample returns keyboard');
 const matrix=()=>[f.man.枪._matrix.a,f.man.枪._matrix.b,f.man.枪._matrix.c,f.man.枪._matrix.d,f.man.枪._matrix.tx,f.man.枪._matrix.ty];
 const stable=matrix();for(let i=0;i<50;i++)f.rig.applyPose();eq(matrix(),stable,'no accumulation');
 near(f.rig._recoil.commits,0,'preparation never commits recoil');
 const left=f.man.左手._matrix,right=f.man.右手._matrix,gun=f.man.枪._matrix;
 check([left.a,left.d,left.tx,left.ty,right.tx,right.ty,gun.tx,gun.ty].every(Number.isFinite),'finite visible pose');
});
test('Cowboy actual grip invariant across angles, torso motion and facing mirror',()=>{
 const f=e.fixture();
 const baseDistance=Math.hypot(f.man.右手._matrix.tx-f.man.左手._matrix.tx,f.man.右手._matrix.ty-f.man.左手._matrix.ty);
 for(const angle of [-55,-30,-15,0,15,30,55]){
  c.goal=angle;f.rig.applyPose();
  check(f.man.__gunPoseProbe.ready,'pose reachable '+angle);
  near(Math.hypot(f.man.右手._matrix.tx-f.man.左手._matrix.tx,f.man.右手._matrix.ty-f.man.左手._matrix.ty),baseDistance,'same-gun grip separation',1e-5);
  for(const [arm,solved] of [[f.rig._rightArm,f.rig._rightSolve],[f.rig._leftArm,f.rig._leftSolve]]){
   near(Math.hypot(solved.elbowX-arm.sx,solved.elbowY-arm.sy),arm.upper,'exact upper');
   near(Math.hypot(solved.wristX-solved.elbowX,solved.wristY-solved.elbowY),arm.lower,'exact lower');
  }
 }
 c.goal=0;f.rig.applyPose();const p={x:0,y:0};f.skin.枪口位置.localToGlobal(p);f.unit._matrix.a=-1;const mirrored={x:0,y:0};f.skin.枪口位置.localToGlobal(mirrored);near(mirrored.x,-p.x);near(mirrored.y,p.y);
});
test('Cowboy untouched author guides survive sticky driven transforms and changing body frames',()=>{
 c.goal=0;const f=e.fixture();
 const bodyGuide=f.man.__cowboyBodyAuthor,headGuide=f.man.__cowboyHeadAuthor;
 f.man.身体.transform.matrix=new Matrix(-1,0,0,1,900,800);
 f.man.头.transform.matrix=new Matrix(-1,0,0,1,700,600);
 f.bodyBase.tx+=4;f.headBase.ty-=3;f.tick();
 near(f.rig._bodyBind.tx,f.bodyBase.tx,'body baseline comes from untouched native guide');
 near(f.rig._headBind.ty,f.headBase.ty,'head baseline comes from untouched native guide');
 near(f.man.身体._matrix.tx,f.bodyBase.tx,'driven body poison cannot accumulate');
 near(f.man.头._matrix.ty,f.headBase.ty,'driven head poison cannot accumulate');
 eq([bodyGuide._matrixWrites,headGuide._matrixWrites],[0,0],'controller never writes author guides');
 const reads=f.rig._bodySampleFrame;for(let i=0;i<20;i++)f.rig.applyPose();
 eq(f.rig._bodySampleFrame,reads,'same frame reuses author baseline');
 near(f.man.身体._matrix.tx,f.bodyBase.tx,'repeated sampling remains idempotent');
 eq(f.man.__gunPoseProbe.lastAdvanceFrame,c._root.帧计时器.当前帧数,'advance stamp uses actual rig clock');
 eq([f.man.__gunPoseProbe.profileName,f.man.__gunPoseProbe.profileMinAngle,f.man.__gunPoseProbe.profileMaxAngle],['default',-55,55],'diagnostic profile is explicit');
});
test('Cowboy missing author guides preserve untouched legacy or revoke previously driven pose',()=>{
 c.goal=22;const legacy=e.fixture({authorGuides:false});
 check(legacy.man.__gunPoseProbe.ready&&!legacy.man.__gunAimBasis.valid,'legacy authored muzzle allowed without continuous basis');
 eq(legacy.man.__gunPoseProbe.poseMode,'authored-no-guide','explicit legacy fallback');
 legacy.rig.onShotPose('上射击');near(legacy.rig._resolvedPitch,-30,'legacy retains keyboard pitch');
 eq([legacy.man.身体._matrixWrites,legacy.man.头._matrixWrites],[0,0],'legacy body/head retain native writer');
 legacy.man.commitGunPoseShot('长枪',legacy.unit.长枪,legacy.man.__gunPoseToken,1);
 near(legacy.rig._recoil.commits,0,'legacy cannot double-drive recoil');
 const live=e.fixture(),guide=live.man.__cowboyBodyAuthor;
 const writes=[live.man.身体._matrixWrites,live.man.头._matrixWrites];
 delete live.man.__cowboyBodyAuthor;live.rig.applyPose();
 check(!live.man.__gunPoseProbe.ready&&!live.man.__gunAimBasis.valid,'missing guide after ownership fails closed');
 eq(live.man.__gunPoseProbe.poseMode,'not-ready-author-guide','explicit lost-guide gate');
 eq([live.man.身体._matrixWrites,live.man.头._matrixWrites],writes,'lost guide cannot reuse a driven baseline');
 live.man.__cowboyBodyAuthor=guide;live.rig.applyPose();
 check(live.man.__gunPoseProbe.ready,'restored valid guide can rebind same frame');
 live.headBase.tx=NaN;live.tick();
 check(!live.man.__gunPoseProbe.ready&&!live.man.__gunAimBasis.valid,'nonfinite guide fails closed');
 c.goal=NaN;
});
test('Cowboy tick dedup, per-shot resampling, pause and actual commit authority',()=>{
 c.goal=NaN;const f=e.fixture(),probe=f.man.__gunPoseProbe;
 f.tick();const age=probe.advances,frame=f.rig._bodyFrame;
 for(let i=0;i<10;i++){f.rig.tick();f.rig.syncBodyState();f.rig.onShotPose('射击');}
 eq(probe.advances,age,'only one advance per active tick');eq(f.rig._bodyFrame,frame,'sync is nonadvancing');
 const token=f.man.__gunPoseToken,item=f.unit.长枪;
 f.man.commitGunPoseShot('长枪',item,token,1);near(f.rig._recoil.back,2.5);f.man.commitGunPoseShot('长枪',item,token,4);near(f.rig._recoil.back,5,'two transactions same tick');
 const values=[f.rig._recoil.back,f.rig._recoil.pitch,probe.commits,probe.advances];
 f.man.commitGunPoseShot('长枪',item,{},1);f.man.commitGunPoseShot('手枪',item,token,1);f.man.commitGunPoseShot('长枪',{},token,1);f.man.commitGunPoseShot('长枪',item,token,0);
 eq([f.rig._recoil.back,f.rig._recoil.pitch,probe.commits,probe.advances],values,'rejected feedback cannot move pose');
 c._root.暂停=true;f.tick(20);f.rig.onShotPose('上射击');f.man.commitGunPoseShot('长枪',item,token,1);eq([f.rig._recoil.back,f.rig._recoil.pitch,probe.commits,probe.advances],values,'pause stops pose and commits');c._root.暂停=false;
});
test('Cowboy reload owns all matrices and commits the author frame once',()=>{
 c.goal=NaN;const f=e.fixture();f.man.换弹标签=true;f.rig.onStartReloadPose('换弹匣');
 check(!f.man.__gunAimBasis.valid&&!f.man.__gunPoseProbe.ready,'reload revokes pose readiness');
 const before=f.rig._recoil.commits;f.man.commitGunPoseShot('长枪',f.unit.长枪,f.man.__gunPoseToken,1);eq(f.rig._recoil.commits,before,'no fire-feedback through reload');
 f.tick(40);eq(f.reloads(),[1,1],'exact reload commit and finish');
 f.man.换弹标签=true;f.rig.onStartReloadPose('换弹匣');f.tick(2);f.man.换弹标签=false;f.rig.onCancelReloadPose();f.tick(40);eq(f.reloads(),[1,1],'cancel before commit cannot write ammo');
 f.unit.状态='长枪跑';f.rig.syncBodyState();check(!f.man.射击许可标签&&!f.man.__gunAimBasis.valid,'run preserves no-fire rule');
});
// #512 explicitly tightens this old fallback contract: failed IK may retain a
// verified display, but it cannot keep the previous fire grant. Replace the
// former ready=true oracle with stronger whole-pose/recovery assertions.
test('Cowboy unreachable shared pose retains verified display and revokes fire',()=>{
 c.goal=30;const f=e.fixture(),saved=f.rig._cfg.leftMtX;
 const parts=[f.man.身体,f.man.头,...f.rig._parts];
 const matrices=()=>parts.map(p=>[p._matrix.a,p._matrix.b,p._matrix.c,p._matrix.d,p._matrix.tx,p._matrix.ty]);
 const before=matrices(),token=f.man.__gunPoseToken;
 f.rig._cfg.leftMtX=10000;f.rig.applyPose();
 check(!f.man.__gunPoseProbe.ready,'failed geometry revokes previous fire readiness');
 check(!f.man.__gunAimBasis.valid,'unreachable continuous geometry cannot drive mouse projection');
 eq(f.man.__gunPoseProbe.poseMode,'not-ready-solve','explicit geometry rejection');
 eq(matrices(),before,'failure cannot publish a partial or unvalidated author pose');
 const commits=f.rig._recoil.commits;
 f.man.commitGunPoseShot('长枪',f.unit.长枪,token,1);
 eq(f.rig._recoil.commits,commits,'rejected pose cannot consume recoil receipt');
 f.rig._cfg.leftMtX=saved;c.goal=NaN;f.rig.applyPose();
 check(f.man.__gunPoseProbe.ready&&f.man.__gunAimBasis.valid,'recovered geometry recalculates immediately');
 eq(f.man.__gunPoseToken,token,'recovery retains the persistent instance');
});
test('Cowboy rejects missing shoulder anchors and malformed idle data before installing hooks',()=>{
 const f=e.fixture();
 eq(c.CowboyLongGunRig.attach(f.man,{}),null,'missing anchor configuration rejected');
 eq(c.CowboyLongGunRig.attach(f.man,{...c.COWBOY_LG_POSE_CONFIG,rightMtX:NaN}),null,'nonfinite shoulder rejected');
 eq(c.CowboyLongGunRig.attach(f.man,{...c.COWBOY_LG_POSE_CONFIG,poses:[]}),null,'missing pose values rejected');
 check(f.rig.owns(f.man),'bad replacement config cannot invalidate current owner');
});
test('Cowboy changed skin/item and old same-path callbacks fail closed',()=>{
 c.goal=NaN;const f=e.fixture(),oldToken=f.man.__gunPoseToken,item=f.unit.长枪;
 f.man.commitGunPoseShot('长枪',item,oldToken,1);f.unit.长枪={name:'replacement',value:{shot:0}};
 f.rig.applyPose();near(f.rig._recoil.back,0,'equipment change resets display recoil');
 const canonical=f.unit.长枪_引用;f.unit.长枪_引用={};f.rig.applyPose();check(!f.man.__gunPoseProbe.ready&&!f.man.__gunAimBasis.valid,'wrong canonical skin rejected');f.unit.长枪_引用=canonical;
 f.rig.applyPose();const commits=f.rig._recoil.commits;canonical.__dressupPlacementIdentity={};
 f.man.commitGunPoseShot('长枪',f.unit.长枪,oldToken,1);eq(f.rig._recoil.commits,commits,'rebound skin placement cannot consume old readiness');
 f.rig.applyPose();near(f.rig._recoil.back,0,'skin replacement resets visual recoil');
 const body=f.man.身体;delete f.man.身体;f.rig.applyPose();check(!f.man.__gunPoseProbe.ready&&!f.man.__gunAimBasis.valid,'missing body cannot retain stale readiness');f.man.身体=body;
 const oldCallback=f.man.commitGunPoseShot,dispose=f.man.onRigUnload;
 const freshToken={};f.man.__gunPoseToken=freshToken;
 oldCallback('长枪',f.unit.长枪,oldToken,1);const cleanups=c.cleanups;dispose();eq(c.cleanups,cleanups,'old unload cannot cancel new slot tasks');eq(f.man.__gunPoseToken,freshToken,'old unload cannot erase replacement identity');
});
const negativeControls=[];
for(const [name,mutate,prove] of [
 ['remove per-tick guard',(s,p)=>p.endsWith('CowboyLongGunRig.as')?s.replace('|| !(frame > _lastTick)',''):s,env=>{const f=env.fixture();f.tick();const n=f.man.__gunPoseProbe.advances;f.rig.tick();assert.equal(f.man.__gunPoseProbe.advances,n);}],
 ['remove receipt token check',(s,p)=>p.endsWith('CowboyLongGunRig.as')?s.replace(' || token !== _token',''):s,env=>{const f=env.fixture();f.man.commitGunPoseShot('长枪',f.unit.长枪,{},1);assert.equal(f.rig._recoil.commits,0);}],
 ['multiply recoil by pellet count',(s,p)=>p.endsWith('GunRecoilState.as')?s.replace('back += p.kickBack;','back += p.kickBack*createdCount;'):s,env=>{const r=new env.c.GunRecoilState(recoilProfile());r.commit(0,2);assert.equal(r.back,2.5);}],
 ['read driven body as author guide',(s,p)=>p.endsWith('CowboyLongGunRig.as')?s.replace('bodyGuide.transform.matrix','_man.身体.transform.matrix'):s,env=>{const f=env.fixture();f.man.身体.transform.matrix=new env.Matrix(1,0,0,1,900,800);f.tick();assert.equal(f.rig._bodyBind.tx,f.bodyBase.tx);}],
 ['lose gun-axis offset',(s,p)=>p.endsWith('GunPoseMath.as')?s.replace('-asin(boreOffset/sqrt(d2))',''):s,env=>{const out={};env.c.GunPoseMath.aimAngle(out,0,0,100,0,10,0,-55,55);assert.ok(Math.abs(out.angle+Math.asin(.1)*180/Math.PI)<1e-7);}]
]){
 let caught=false;try{prove(environment(mutate));}catch(error){if(error.code!=='ERR_ASSERTION')throw error;caught=true;}
 check(caught,'negative control '+name);negativeControls.push({name,status:'caught'});
}
const sources=[...FILES.map(x=>SHOOT+x),POSES].map(file=>({path:file,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT,file))).digest('hex')}));
const report={suite:'cfn-107-rig-production-source',passed:true,checks,cases,negativeControls,sources,
 evidence:'Production AS2 bodies executed by tools/cfn-396/as2-source-runtime.js; Matrix and MovieClip geometry are explicit test ports.',
 unverified:['CS6 compilation, AVM1 MovieClip same-path rebinding and load phase','native authored layer occlusion/limb visual quality','FP20 timing, allocation cost and frame-time percentiles','real scope/Host/manual-input authority is covered separately']};
if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));

}
module.exports={environment};
