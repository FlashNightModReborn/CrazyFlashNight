// Real method bodies: FSM + MecenaryBehavior + SceneNavigation + Follower + root walk + Mover.
// The environment is a deterministic point-hitTest stub. This is NOT native runtime evidence.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {loadClass,closing,eraseTypes,compileAssignment}=require('./as2-source');
// Adapter's own negative controls: member/local collision and method receiver identity.
const Probe=loadClass('class Probe {public var y:Number=9;public var name:String="member"; public function Probe(){} public function f():Number{var x:Number=1,y:Number=2;return this.y;} public function g(name:String):String{return name;} public function same():Object{return this;} public function callSame():Object{return same();}}');
const probe=new Probe();assert.equal(probe.f(),9);assert.equal(probe.g('local'),'local');assert.equal(probe.callSame(),probe);
const repo=path.resolve(process.argv[2]||path.join(__dirname,'../..'));
const sources={};
function read(rel){const s=fs.readFileSync(path.join(repo,rel),'utf8');sources[rel]=crypto.createHash('sha256').update(s).digest('hex');return s;}
const pre='scripts/类定义/org/flashNight/';
function cls(rel,b={},base=null){return loadClass(read(pre+rel+'.as'),b,base);}
function method(text,name,scope=false){const rx=new RegExp('function\\s+'+name+'\\s*\\('),m=rx.exec(text);assert(m,name);const p=text.indexOf('(',m.index),q=closing(text,p,'(',')'),a=text.indexOf('{',q),b=closing(text,a);return Function(eraseTypes(text.slice(p+1,q)),(scope?'with(this){':'')+eraseTypes(text.slice(a+1,b))+(scope?'}':''));}
global.trace=()=>{};global._global={ASSetPropFlags(o,keys){for(const k of keys)if(k in o)Object.defineProperty(o,k,{value:o[k],writable:true,configurable:true,enumerable:false});}};
global.CollisionLayerRenderer={revision:1};
global.DepthManager={instance:{updateDepth(){}}};
global.org={flashNight:{arki:{unit:{Action:{Shoot:{ShootCore:{isAnyShooting:()=>false}}}},scene:{StageRunSession:{observeMovementDecision(){}}}}}};
const env=read(pre+'arki/unit/UnitAI/core/AIEnvironment.as');global.AIEnvironment={};
for(const n of ['getFrame','getGameFrame','getXmin','getXmax','getYmin','getYmax','getGameworld','getCollisionLayer','isPaused'])AIEnvironment[n]=method(env,n);
AIEnvironment.isFireTrial=()=>false;
let seed=516;function rng(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;}
global.LinearCongruentialEngine={instance:{randomIntegerStrict:(a,b)=>a+Math.floor(rng()*(b-a+1)),randomCheckHalf:()=>rng()<.5,randomCheckThird:()=>rng()<1/3,successRate:r=>rng()*100<r}};
const Status=cls('neur/StateMachine/FSM_Status'),Transitions=cls('neur/StateMachine/Transitions',{FSM_Status:Status});
const FSM=cls('neur/StateMachine/FSM_StateMachine',{FSM_Status:Status,Transitions},Status);
const Base=cls('arki/unit/UnitAI/core/BaseUnitBehavior',{FSM_Status:Status,FSM_StateMachine:FSM},FSM);
const AStarGrid=cls('neur/Navigation/AStarGrid'),SceneNavigation=cls('neur/Navigation/SceneNavigation',{AStarGrid});
const Follower=cls('arki/spatial/move/GroundPathFollower');
const Mecenary=cls('arki/unit/UnitAI/behavior/MecenaryBehavior',{FSM_Status:Status,SceneNavigation,GroundPathFollower:Follower,BaseUnitBehavior:Base},Base);
const baseUpdate=method(read(pre+'arki/unit/UnitAI/BaseUnitAI.as'),'update',true);
const moveSource=read(pre+'arki/spatial/move/Mover.as');
global.Mover={directions2D:{左:{x:-1,y:0},右:{x:1,y:0},上:{x:0,y:-1},下:{x:0,y:1}},move2D:method(moveSource,'move2D',true),resolveCollision:method(moveSource,'resolveCollision',true)};
const walkText=read('scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as');
org.flashNight.neur={Navigation:{SceneNavigation}};
org.flashNight.arki.collision={CollisionLayerRenderer};
const clockSource=read('scripts/通信/通信_fs_帧计时器.as');
const pumpSource=clockSource.slice(clockSource.indexOf('var navigation:Object'),clockSource.indexOf('// NAVIGATION_PUMP_END'));
const pumpQueued=Function(eraseTypes(pumpSource));
const walk=compileAssignment(walkText,'_root.主角函数.行走公共体'),move=compileAssignment(walkText,'_root.主角函数.移动');
const enemySource=read('scripts/逻辑/单位函数/单位函数_lsy_敌人模板迁移.as');
const enemyWalk=compileAssignment(enemySource,'_root.敌人函数.行走'),enemyMove=compileAssignment(enemySource,'_root.敌人函数.移动'),enemyState=compileAssignment(enemySource,'_root.敌人函数.状态改变');
org.flashNight.arki.unit.UnitAI={core:{AIEnvironment}};
Mover.isPointValid=method(moveSource,'isPointValid',true);
Mover.isReachableToPoint=method(moveSource,'isReachableToPoint',true);
const result={layer:'production_method_bodies_with_point_collision_stub_NOT_AVM1',seed:516,scenarios:[],sources};
function fixture({rects=[],start=[30,90],goals=[[270,90]],w=300,h=180,n=1,enemy=false,bounds=[0,0,w,h],block=null}={}){
 seed=516;CollisionLayerRenderer.revision=1;
 const world={},stats={hits:0,moves:0,requests:0},units=[],history=[];
 global._root={gameworld:world,暂停:false,控制目标:'player',server:{gameFrame:0,currentFrame:0},帧计时器:{当前帧数:0},Xmin:bounds[0],Ymin:bounds[1],Xmax:bounds[2],Ymax:bounds[3],主角函数:{移动:move},敌人函数:{行走:enemyWalk,移动:enemyMove,状态改变:enemyState}};
 _root.collisionLayer={hitTest(x,z){stats.hits++;return (block&&block(x,z))||rects.some(([x0,z0,x1,z1])=>x>=x0&&x<=x1&&z>=z0&&z<=z1);}};
 for(let i=0;i<goals.length;i++){const [x,z]=goals[i];world['door'+i]={_parent:world,_x:x,_y:z,Z轴坐标:z,是否从门加载主角:true};}
 for(let i=0;i<n;i++){
  const u={_name:'npc'+i,_parent:world,_x:start[0]+i%3,_y:start[1]+i%3,Z轴坐标:start[1]+i%3,hp:100,NPC:true,操控编号:-1,思考标签:true,待机:false,攻击模式:'空手',状态:'空手站立',方向:'右',左行:false,右行:false,上行:false,下行:false,动作A:false,动作B:false,强制奔跑:false,行走X速度:4,行走Y速度:2,跑X速度:8,跑Y速度:4,被动技能:{},man:{stop(){},play(){}},stop(){},play(){},gotoAndStop(){},移动:move,aabbCollider:{updateFromUnitArea(){stats.moves++;}},方向改变(d){this.方向=d;},状态改变(s){this.状态=s;},删除可雇用单位(){this.deleted=true;}};
  if(enemy){delete u.操控编号;u.移动=enemyMove;u.行走=enemyWalk;u.状态改变=enemyState;}
  const data={self:u,target:null,__navigationGeneration:0,__navigationRequest:null};
  const m=new Mecenary(data);u.unitAI={type:'Mecenary',self:u,data,stateMachine:m,_incoming:null};world[u._name]=u;m.activate();units.push(u);
 }
 let game=0,host=0,peakWork=0,peakQueue=0;
 function tick({pause=false,ai=true,movement=true}={}){
  host++;_root.server.currentFrame=host;_root.帧计时器.当前帧数=host;_root.暂停=pause;
  if(!pause){game++;_root.server.gameFrame=game;}
  if(!pause&&ai)for(let i=0;i<units.length;i++){const u=units[i];if(!u.deleted&&(game+i)%4===0){baseUpdate.call(u.unitAI);history.push([game,u._name,u.unitAI.stateMachine.activeState.name,u.unitAI.stateMachine.navigationReason,u.unitAI.stateMachine._request?.status,u._x,u.Z轴坐标]);}}
  if(!pause)pumpQueued();
  if(movement)for(const u of units)if(!u.deleted){if(enemy)enemyWalk.call(u);else walk(u,false);}
  const s=world.__navigationService;if(s){peakWork=Math.max(peakWork,s.lastWorkUsed);peakQueue=Math.max(peakQueue,s.peakQueue);assert.ok(s.lastWorkUsed<=128);}
 }
 function run(limit=950){for(let i=0;i<limit&&!units.every(u=>u.deleted);i++)tick();}
 return {world,units,rects,stats,history,tick,run,get frame(){return game},report(){return {game,host,peakWork,peakQueue,...stats,units:units.map(u=>({x:u._x,z:u.Z轴坐标,reason:u.__navigationExitReason,state:u.unitAI.stateMachine.activeState.name}))};}};
}
function test(name,fn){const data=fn();result.scenarios.push({name,...data});}
test('empty actual FSM lifecycle ends by arrival',()=>{const t=fixture();t.run();assert(t.units.every(u=>u.__navigationExitReason==='arrived'),JSON.stringify({report:t.report(),head:t.history.slice(0,20),tail:t.history.slice(-10)}));return t.report();});
test('U trap actual planner executor lifecycle arrives',()=>{const t=fixture({w:300,h:210,start:[150,120],goals:[[270,120]],rects:[[90,30,105,180],[90,165,225,180],[210,30,225,180]]});t.run();assert.equal(t.units[0].__navigationExitReason,'arrived');assert(t.world.__navigationService.gridBuilds>0);return t.report();});
test('disconnected door ends by honest lifetime timeout',()=>{const t=fixture({rects:[[135,0,165,180]]});t.run();assert.equal(t.units[0].__navigationExitReason,'lifetime-timeout');assert(t.history.some(r=>r[3].includes('no_path')||r[4]==='no_path'));return t.report();});
test('blocked first door does not monopolize next valid door',()=>{const t=fixture({goals:[[150,90],[270,90]],rects:[[140,80,160,100]]});t.run();assert.equal(t.units[0].__navigationExitReason,'arrived');return t.report();});
test('pause consumes neither game lifetime nor planning budget',()=>{const t=fixture();for(let i=0;i<20;i++)t.tick();const before=t.frame,hits=t.stats.hits;for(let i=0;i<1000;i++)t.tick({pause:true});assert.equal(t.frame,before);assert.equal(t.stats.hits,hits);assert(!t.units[0].deleted);t.run();assert.equal(t.units[0].__navigationExitReason,'arrived');return t.report();});
test('arrival receipt cannot be re-signed after external displacement',()=>{const t=fixture({start:[250,90]});let f;for(let i=0;i<850;i++){t.tick();f=t.units[0].unitAI.stateMachine._follower;if(f.status==='arrived')break;}assert.equal(f.status,'arrived');const u=t.units[0];u._x-=100;for(let i=0;i<4;i++)t.tick({movement:false});assert.notEqual(u.__navigationExitReason,'arrived');assert.equal(f.isArrivalCurrent(u),false);return t.report();});
test('replaced collision layer invalidates an awaiting request',()=>{const t=fixture({w:900,h:600,rects:[[300,0,315,550],[600,50,615,600]],start:[50,50],goals:[[850,500]]});for(let i=0;i<12;i++)t.tick();const u=t.units[0],old=u.unitAI.stateMachine._request;assert(old);_root.collisionLayer={hitTest(){return false;}};for(let i=0;i<16;i++)t.tick();assert.notEqual(u.unitAI.stateMachine._request,old);assert.equal(old.status,'cancelled');return t.report();});
test('leaving hire ownership prevents the old lifetime from deleting the unit',()=>{const t=fixture();for(let i=0;i<20;i++)t.tick();const u=t.units[0];u.NPC=false;for(let i=0;i<920;i++)t.tick();assert(!u.deleted&&!u.__groundNavigation);return t.report();});
for(const gate of ['__cf6TraversalOwner','__cf6ElevatorPoseOwner','__cf6VehicleOwner','__d12TurretRooted','_warlordActionAiHeld','_封印冻结'])for(const state of ['Walking','Thinking','Wandering'])test('controller handoff in '+state+': '+gate,()=>{
 const t=fixture(),u=t.units[0],ai=u.unitAI.stateMachine;
 if(state==='Walking'){
  for(let i=0;i<850&&!(u.__groundNavigation&&u.右行);i++)t.tick();
  assert(u.__groundNavigation);assert(u.右行);
 }else{
  for(let i=0;i<4;i++)t.tick();
  if(state==='Wandering'){
   ai.ChangeState('Wandering');
   for(let i=0;i<8&&!ai._request;i++)t.tick({movement:false});
   assert(ai._request);assert(!u.__groundNavigation);
  }
 }
 assert.equal(ai.activeState.name,state);
 u[gate]=true;u.思考标签=null;
 u.左行=u.上行=u.下行=false;u.右行=true;
 const keys=[u.左行,u.右行,u.上行,u.下行];
 for(let i=0;i<8;i++)t.tick({movement:false});
 assert.equal(ai.activeState.name,state);assert.equal(ai.navigationReason,'control-unavailable');
 assert.deepEqual([u.左行,u.右行,u.上行,u.下行],keys);assert(!u.__groundNavigation&&!u.deleted);
 const held=t.report();delete u[gate];u.思考标签=true;
 for(let i=0;i<4;i++)t.tick({movement:false});
 assert.deepEqual([u.左行,u.右行,u.上行,u.下行],[false,false,false,false]);
 t.run();assert.equal(u.__navigationExitReason,'arrived');
 return {...t.report(),held,externalKeysPreserved:true,resumed:true};
});
test('actual Mover endpoint sampling counterexamples',()=>{
 const t=fixture({start:[40,50],rects:[[41,45,44,55]]});
 assert.equal(Mover.isReachableToPoint(t.units[0],42,50,5,false),false);
 t.rects.splice(0,t.rects.length,[53,45,54,55]);
 assert.equal(Mover.isReachableToPoint(t.units[0],51,50,5,false),true);
 return {...t.report(),shortBlocked:false,obstacleAfterGoalIgnored:true};
});
test('default nonhuman Mecenary full FSM arrives through enemy movement',()=>{const t=fixture({enemy:true,n:3});t.run();assert(t.units.every(u=>u.__navigationExitReason==='arrived'));return t.report();});
test('missing collision layer withdraws navigation and cannot claim success',()=>{const t=fixture();for(let i=0;i<12;i++)t.tick();_root.collisionLayer=null;for(let i=0;i<16;i++)t.tick();assert(t.units.every(u=>!u.__groundNavigation && u.__navigationExitReason!=='arrived'));return t.report();});
// Source XML geometry only; the fixture's spawn/door points are synthetic, not the recorded player scene.
const envXML=read('data/environment/scene_environment.xml');
const medical=envXML.match(/<Environment>\s*<BackgroundURL>医务室<\/BackgroundURL>[\s\S]*?<\/Environment>/)[0];
const polygons=[...medical.matchAll(/<Collision>([\s\S]*?)<\/Collision>/g)].map(m=>[...m[1].matchAll(/<Point>([^<]+)<\/Point>/g)].map(p=>p[1].split(',').map(Number)));
function inPolygon(x,z,poly){let inside=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const [ax,az]=poly[i],[bx,bz]=poly[j];if((az>z)!==(bz>z)&&x<(bx-ax)*(z-az)/(bz-az)+ax)inside=!inside;}return inside;}
test('medical XML polygons with three synthetic hire NPCs',()=>{const t=fixture({bounds:[300,310,850,544],start:[500,400],goals:[[740,500],[350,500]],n:3,block:(x,z)=>polygons.some(p=>inPolygon(x,z,p))});t.run();assert(t.units.every(u=>u.__navigationExitReason==='arrived'));return {...t.report(),geometry:'frozen scene_environment.xml',spawnsAndDoors:'SYNTHETIC'};});
for(const count of [1,4,12,24,48])test('shared scheduler '+count+' consumers',()=>{const t=fixture({n:count});t.run();assert(t.units.every(u=>u.__navigationExitReason==='arrived'||u.__navigationExitReason==='lifetime-timeout'));assert(t.units.every(u=>!u.__groundNavigation));const arrived=t.units.filter(u=>u.__navigationExitReason==='arrived').length;assert.ok(arrived>=(count===48?47:count),'fixed seed open-scene liveness gate');return {...t.report(),arrived,total:count};});
console.log(JSON.stringify(result,null,2));
