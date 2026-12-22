// Node source-body models only. No AVM1/compiler/runtime evidence is claimed.
const fs = require('fs');
const assert = require('assert/strict');
const crypto = require('crypto');
const path = require('path');
const {execFileSync} = require('child_process');
const args = process.argv.slice(2);
const options = {};
for (let i = 0; i < args.length; i++) {
  if (!['--repo', '--baseline', '--output'].includes(args[i]) || i + 1 >= args.length)
    throw new Error('Usage: node tools/test-ground-navigation.js [--repo directory] [--baseline commit] [--output json]');
  options[args[i].slice(2)] = args[++i];
}
const root = path.resolve(options.repo || path.join(__dirname, '..')) + path.sep;
const baselineInput = options.baseline || '7dec25f1acabc77ae7a2dad04075d83f9700a5bf';
const baselineRef = execFileSync('git', ['rev-parse', '--verify', baselineInput + '^{commit}'], {cwd:root, encoding:'utf8'}).trim();
function frozenSource(relative) {
  return execFileSync('git', ['show', baselineRef + ':' + relative], {cwd: root, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024});
}
const followerPath = root + 'scripts/类定义/org/flashNight/arki/spatial/move/GroundPathFollower.as';
const walkPath = root + 'scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as';
const moverPath = root + 'scripts/类定义/org/flashNight/arki/spatial/move/Mover.as';
const enemyWalkPath = root + 'scripts/逻辑/单位函数/单位函数_lsy_敌人模板迁移.as';
const source = fs.readFileSync(followerPath, 'utf8');
const walkSource = fs.readFileSync(walkPath, 'utf8');
const baseline = frozenSource('scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as');
const enemySource = fs.readFileSync(enemyWalkPath, 'utf8');
const enemyBaseline = frozenSource('scripts/逻辑/单位函数/单位函数_lsy_敌人模板迁移.as');
function closing(s, start, open, close) {
  let depth = 0, quote = '', comment = '';
  for (let i = start; i < s.length; i++) {
    const c = s[i], n = s[i + 1];
    if (comment === '//') { if (c === '\n') comment = ''; continue; }
    if (comment === '/*') { if (c === '*' && n === '/') { comment = ''; i++; } continue; }
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '/' && (n === '/' || n === '*')) { comment = c + n; i++; continue; }
    if (c === open) depth++;
    if (c === close && --depth === 0) return i;
  }
  throw new Error('Unclosed source block');
}
function eraseTypes(s) { return s.replace(/:\s*(MovieClip|Object|Number|String|Boolean|Void|Function|Array|Vector)\b/g, ''); }
function compileAt(s, at, useScope) {
  const p = s.indexOf('(', at), q = closing(s, p, '(', ')');
  const a = s.indexOf('{', q), b = closing(s, a, '{', '}');
  const params = eraseTypes(s.slice(p + 1, q));
  const body = eraseTypes(s.slice(a + 1, b));
  return { fn: new Function(params, useScope ? 'with(this) {' + body + '}' : body), end: b + 1 };
}
function compileAssignment(s, label) { return compileAt(s, s.indexOf(label + ' = function'), false).fn; }
function compileClass(s) {
  const fields = [];
  const fieldRx = /(?:public|private)\s+var\s+(\w+):\w+(?:\s*=\s*([^;]+))?;/g;
  for (const m of s.matchAll(fieldRx)) fields.push([m[1], m[2]]);
  function F(owner) {
    for (const [key, expr] of fields) this[key] = expr === undefined ? undefined : new Function('return (' + expr + ');')();
    this.GroundPathFollower(owner);
  }
  const rx = /(?:public|private)\s+(?:static\s+)?function\s+(\w+)\s*\(/g;
  let m;
  while ((m = rx.exec(s))) {
    const compiled = compileAt(s, m.index, true);
    F.prototype[m[1]] = compiled.fn;
    rx.lastIndex = compiled.end;
  }
  return F;
}
const Follower = compileClass(source);
const oldWalk = compileAssignment(baseline, '_root.主角函数.行走公共体');
const newWalk = compileAssignment(walkSource, '_root.主角函数.行走公共体');
const oldEnemyWalk = compileAssignment(enemyBaseline, '_root.敌人函数.行走');
const newEnemyWalk = compileAssignment(enemySource, '_root.敌人函数.行走');
const enemyMove = compileAssignment(enemySource, '_root.敌人函数.移动');
const enemyState = compileAssignment(enemySource, '_root.敌人函数.状态改变');
const moverSource = fs.readFileSync(moverPath, 'utf8');
const move2D = compileAt(moverSource, moverSource.indexOf('public static function move2D('), true).fn;
const resolveCollision = compileAt(moverSource, moverSource.indexOf('private static function resolveCollision('), true).fn;
let assertions = 0, parityCases = 0, enemyParityCases = 0, scenarioNames = [];
function check(value, message) { assertions++; assert.ok(value, message); }
function fixture(config = {}) {
  const events = [];
  const world = {};
  global.CollisionLayerRenderer = {revision: 1};
  global.DepthManager = {instance: {updateDepth(u, y) { events.push(['depth', y]); }}};
  global.Mover = {directions2D: {左: {x:-1,y:0}, 右:{x:1,y:0}, 上:{x:0,y:-1}, 下:{x:0,y:1}}, resolveCollision, move2D};
  global.org = {flashNight: {arki: {unit: {Action: {Shoot: {ShootCore: {}}}}, scene: {StageRunSession: {}}}}};
  org.flashNight.arki.unit.Action.Shoot.ShootCore.isAnyShooting = function(u) {
    events.push(['shoot-query']); return !!u._shooting;
  };
  org.flashNight.arki.scene.StageRunSession.observeMovementDecision = function(u, up, reason) {
    events.push(['player-observe',up,reason]);
  };
  global._root = {暂停: false, 控制目标: 'player', gameworld: world, server: {gameFrame: 0, currentFrame: 0}, 主角函数: {},
    collisionLayer: {hitTest(x,z) { return config.block ? config.block(x,z) : false; }}};
  org.flashNight.arki.unit.UnitAI = {core:{AIEnvironment:{isPaused() {
    return _root.暂停 === true || world.__stageIntroExecutionHeld === true || world.__combatAdmitted === false;
  }}}};
  const u = {_name:'npc', _parent:world, _x:0, _y:100, Z轴坐标:100, hp:100, NPC:true,
    操控编号:-1, 思考标签:true, 待机:false, 攻击模式:'空手', 状态:'空手站立', 方向:'右',
    左行:false,右行:false,上行:false,下行:false, 动作A:false,动作B:false, 强制奔跑:false,
    移动射击:false,上下移动射击:false, 被动技能:{},
    stop() {events.push(['stop']);}, play() {events.push(['play']);},
    gotoAndStop(state) {events.push(['goto',state]);},
    man:{stop() {events.push(['man-stop']);}, play() {events.push(['man-play']);}},
    aabbCollider: {updateFromUnitArea(u) {events.push(['collider',u._x,u.Z轴坐标]);}},
    方向改变(dir) { events.push(['face',dir]); this.方向=dir; },
    状态改变(state) { events.push(['state',state]); this.状态=state; }
  };
  const speed = {行走X速度:4, 行走Y速度:2, 跑X速度:8, 跑Y速度:4, ...config.speeds};
  for (const key of Object.keys(speed)) Object.defineProperty(u, key, {configurable:true,
    get() { events.push(['speed',key]); return speed[key]; }, set(v) {speed[key]=v;}});
  _root.主角函数.移动 = function(dir, step) {
    events.push(['move',dir,step]);
    if (this.飞行浮空) return;
    move2D.call(Mover, this, dir, step);
  };
  u.移动 = _root.主角函数.移动;
  _root.敌人函数 = {行走:newEnemyWalk, 状态改变:enemyState, 移动:function(dir, step) {
    events.push(['move',dir,step]); enemyMove.call(this, dir, step);
  }};
  if (config.template === 'enemy') {
    u.操控编号 = undefined;
    u.行走 = _root.敌人函数.行走;
    u.移动 = _root.敌人函数.移动;
    u.状态改变 = _root.敌人函数.状态改变;
  }
  const owner = {self:u, target:null, __navigationGeneration:1};
  u.unitAI = {type:'Mecenary', data:owner};
  const service = {isCurrent(r,g,rev) {
    return world.__navigationService === this && r.scene === this && r.service === this && r.revision === rev
      && r.generation === g && r.owner.__navigationRequest === r && r.status === 'ready';
  }};
  world.__navigationService = service;
  function route(path) {
    const end = path[path.length-1];
    const r = {owner,generation:owner.__navigationGeneration,scene:service,service,revision:1,
      sx:u._x,sz:u.Z轴坐标,gx:end.x,gz:end.y,speedX:4,speedZ:2,status:'ready',path};
    owner.__navigationRequest=r;
    return r;
  }
  function begin(path) { const f = new Follower(owner); check(f.start(u,route(path),0),'start admitted'); f.issue(u,0); return f; }
  function frame(f,n,{execute=true,host=n,issue=true}={}) {
    _root.server.gameFrame=n; _root.server.currentFrame=host;
    if (issue && n%4===0 && f.status==='moving') f.issue(u,n);
    if (execute) { if (config.template === 'enemy') newEnemyWalk.call(u); else newWalk(u,false); }
  }
  return {u,owner,world,service,events,speed,route,begin,frame};
}
function snapshot(u) {return {x:u._x,y:u._y,z:u.Z轴坐标,state:u.状态,face:u.方向,
  back:u.移动射击倒退,rotation:u._rotation, keys:[u.左行,u.右行,u.上行,u.下行],a:u.动作A,b:u.动作B};}
function parity(config, mutate, player) {
  function run(fn) { const t=fixture(config); mutate(t.u); t.events.length=0; fn(t.u,player);
    return {state:snapshot(t.u),events:t.events}; }
  assert.deepEqual(run(newWalk),run(oldWalk)); parityCases++; assertions++;
}
for (let mask=0;mask<16;mask++) for (const mode of ['空手','长枪','双枪'])
for (const state of ['站立','跑']) for (const player of [false,true]) for (let variant=0;variant<6;variant++) {
  parity({},u=>{
    u.左行=!!(mask&1);u.右行=!!(mask&2);u.上行=!!(mask&4);u.下行=!!(mask&8);
    u.攻击模式=mode;u.状态=mode+state;u.强制奔跑=variant===1;
    if(variant===2)u.man.换弹标签=true;
    if(variant===3){u.动作A=true;u._shooting=true;}
    if(variant===4){u.移动射击=true;u.上下移动射击=true;u._shooting=true;u.man.__allowRunShoot=true;u.方向='左';}
    if(variant===5){u.man.换弹标签=true;u.man.__allowRunReload=true;u.移动射击=true;u.上下移动射击=true;}
  },player);
}
for (const field of ['__cf6TraversalOwner','__cf6ElevatorPoseOwner','__cf6VehicleOwner','__d12TurretRooted'])
  parity({},u=>{u[field]=true;u.右行=true;},false);
parity({},u=>{_root.暂停=true;u.右行=true;},false);
parity({},u=>{_root.gameworld.__combatAdmitted=false;u.右行=true;},false);
parity({},u=>{u.飞行浮空=true;u.右行=true;},true);
function scenario(name,fn) {fn();scenarioNames.push(name);}
scenario('long segment retains current waypoint beyond old 48-frame window',()=>{
  const t=fixture(),f=t.begin([{x:600,y:100}]);
  for(let n=1;n<=70;n++)t.frame(f,n);
  check(f.index===0 && f.status==='moving' && t.u._x===280,'long segment has real forward progress without skip');
  for(let n=71;n<=160&&f.status==='moving';n++)t.frame(f,n);
  check(f.status==='arrived' && t.u._x===600,'long segment finishes by position');
});
scenario('L turn clears obstacle without cutting corners',()=>{
  const t=fixture({block:(x,z)=>x>10&&x<35&&z>108&&z<135}), f=t.begin([{x:40,y:100},{x:40,y:140},{x:80,y:140}]);
  for(let n=1;n<=60&&f.status==='moving';n++) t.frame(f,n);
  check(f.status==='arrived'&&t.u._x===80&&t.u.Z轴坐标===140,'L route complete');
});
scenario('half-axis-step tolerance converges non-lattice endpoint',()=>{
  const t=fixture({speeds:{行走X速度:6,行走Y速度:2.5}}),f=t.begin([{x:41,y:109}]);
  for(let n=1;n<=30&&f.status==='moving';n++)t.frame(f,n);
  check(f.status==='arrived'&&Math.abs(t.u._x-41)<=3&&Math.abs(t.u.Z轴坐标-109)<=1.25,'half-step convergence');
});
scenario('only actual blocked move observations consume budget',()=>{
  const t=fixture({block:(x,z)=>x>0}),f=t.begin([{x:100,y:100}]);
  for(let n=1;n<=20;n++){t.frame(f,n,{execute:false});f.issue(t.u,n);}
  check(f.status==='moving'&&f._blockedX===0&&f.index===0,'issue is not an observation');
  for(let n=21;n<=25;n++)t.frame(f,n);
  check(f.status==='moving','five blocked attempts are insufficient');t.frame(f,26);
  check(f.status==='blocked'&&t.u.__groundNavigation===undefined&&!t.u.右行,'six attempts detach own input');
});
scenario('missing movement calls reset consecutive failure window',()=>{
  const t=fixture({block:(x,z)=>x>0}),f=t.begin([{x:100,y:100}]);
  for(let n=1;n<=3;n++)t.frame(f,n);
  for(let n=4;n<=7;n++)t.frame(f,n,{execute:false});
  for(let n=8;n<=10;n++)t.frame(f,n);
  check(f.status==='moving'&&f._blockedX===3,'gap did not count as movement failure');
});
scenario('pause discontinuity resets feedback without charging paused frames',()=>{
  const t=fixture({block:(x,z)=>x>0}),f=t.begin([{x:100,y:100}]);
  for(let n=1;n<=3;n++)t.frame(f,n);
  for(let host=4;host<=104;host++){_root.暂停=true;_root.server.currentFrame=host;newWalk(t.u,false);}
  _root.暂停=false;
  t.frame(f,4,{host:105});
  check(f.status==='moving'&&f._blockedX===1,'pause reset uses render clock only as discontinuity marker');
});
scenario('same-frame reentry observes once and advances at most one point',()=>{
  const t=fixture({block:(x,z)=>x>0}),f=t.begin([{x:100,y:100}]);
  for(let n=1;n<=5;n++){t.frame(f,n);newWalk(t.u,false);}
  check(f.status==='moving'&&f._blockedX===5,'same frame not counted twice');
});
for (const template of ['human','enemy']) {
  scenario(template+' same active frame never moves twice',()=>{
    const t=fixture({template}),f=t.begin([{x:100,y:130}]);
    t.frame(f,1);
    const after=snapshot(t.u),count=t.events.length;
    t.frame(f,1);
    check(t.u._x===4&&t.u.Z轴坐标===102&&!t.events.slice(count).some(([name])=>["move","state","goto","collider"].includes(name)),'one physical step, no duplicate state write');
    assert.deepEqual(snapshot(t.u),after);
    t.frame(f,2);
    check(f.status==='moving'&&t.u._x===8&&t.u.Z轴坐标===104,'second frame sees no spurious displacement');
  });
}
scenario('external displacement before first movement is not arrival',()=>{
  const t=fixture(),f=t.begin([{x:100,y:100}]);
  t.u._x=100;t.frame(f,1);
  check(f.status==='interrupted'&&!f.isArrivalCurrent(t.u),'first granted frame keeps original start');
});
scenario('one moving axis does not hide the other blocked axis',()=>{
  const t=fixture({block:(x,z)=>x>0}),f=t.begin([{x:100,y:130}]);
  for(let n=1;n<=6;n++)t.frame(f,n);
  check(f.status==='blocked'&&t.u.Z轴坐标===112,'x blockage remains observable');
});
scenario('external key ownership wins; attack input is untouched',()=>{
  const t=fixture(),f=t.begin([{x:100,y:100}]);
  t.u.右行=false;t.u.左行=true;t.u.动作A=true;t.frame(f,1);
  check(f.status==='interrupted'&&t.u.左行&&t.u.动作A&&t.u._x===-4,'foreign input retained and executed');
});
scenario('AI replacement does not clear new owner keys',()=>{
  const t=fixture(),f=t.begin([{x:100,y:100}]);t.u.unitAI={type:'Hero',data:{self:t.u}};t.frame(f,1);
  check(f.status==='interrupted'&&t.u.右行,'new owner keys preserved');
});
scenario('same-value manual takeover does not lose the new player input',()=>{
  const t=fixture(),f=t.begin([{x:100,y:100}]);t.u.操控编号=0;t.frame(f,1);
  check(f.status==='interrupted'&&t.u.右行&&t.u._x===4,'manual identical mask preserved');
});
scenario('explicit 4/8/16-frame leases do not change physical following cadence',()=>{
  for(const cadence of [4,8,16]) {
    const t=fixture(),f=t.begin([{x:600,y:100}]);f.issue(t.u,0,cadence+4);
    for(let n=1;n<=65;n++) {
      if(n%cadence===0)f.issue(t.u,n,cadence+4);
      t.frame(f,n,{issue:false});
    }
    check(f.status==='moving'&&f.index===0&&t.u._x===260,'cadence '+cadence+' retains original movement speed');
  }
});
scenario('expired lease yields without inventing a blockage',()=>{
  const t=fixture(),f=t.begin([{x:100,y:100}]);
  for(let n=1;n<=9;n++)t.frame(f,n,{issue:false});
  check(f.status==='interrupted'&&f.reason==='lease-expired'&&f._blockedX===0,'expired input authority is not stuck');
});
scenario('revision and world ordinary identity invalidate old route',()=>{
  let t=fixture(),f=t.begin([{x:100,y:100}]);CollisionLayerRenderer.revision++;t.frame(f,1);
  check(f.status==='invalid'&&t.u._x===0,'revision rejected before physical move');
  t=fixture();f=t.begin([{x:100,y:100}]);t.world.__navigationService={};t.frame(f,1);
  check(f.status==='invalid','service identity replaced');
});
scenario('door recreation at same coordinates invalidates route',()=>{
  const t=fixture();t.owner.target={_x:100,_y:100,Z轴坐标:100,_parent:t.world,__navigationDoorIdentity:{}};
  const f=t.begin([{x:100,y:100}]);t.owner.target.__navigationDoorIdentity={};t.frame(f,1);
  check(f.status==='invalid','same MovieClip wrapper cannot preserve replaced door identity');
});
scenario('external displacement cannot impersonate path completion',()=>{
  const t=fixture(),f=t.begin([{x:100,y:100}]);t.frame(f,1);t.u._x=100;t.frame(f,2);
  check(f.status==='interrupted'&&f.reason==='external-displacement','teleport not arrival');
});
scenario('arrival is bound to first terminal position before the next AI update',()=>{
  const t=fixture(),f=t.begin([{x:4,y:100}]);t.frame(f,1);t.frame(f,2);
  check(f.status==='arrived'&&f.terminalX===4&&f.terminalFrame===2&&f.isArrivalCurrent(t.u),'fresh arrival receipt');
  t.u._x=8;check(!f.isArrivalCurrent(t.u),'post-arrival displacement invalidates receipt');
  t.u._x=4;_root.server.gameFrame=11;check(!f.isArrivalCurrent(t.u),'old receipt expires without new success');
});
scenario('arrival cannot survive target recreation or scene/revision replacement',()=>{
  for(const mutation of ['door','scene','revision','generation','skill']) {
    const t=fixture();t.owner.target={_x:4,_y:100,Z轴坐标:100,_parent:t.world,__navigationDoorIdentity:{}};
    const f=t.begin([{x:4,y:100}]);t.frame(f,1);t.frame(f,2);
    if(mutation==='door')t.owner.target.__navigationDoorIdentity={};
    if(mutation==='scene')t.world.__navigationService={};
    if(mutation==='revision')CollisionLayerRenderer.revision++;
    if(mutation==='generation')t.owner.__navigationGeneration++;
    if(mutation==='skill')t.u.状态='技能';
    check(!f.isArrivalCurrent(t.u),'post-arrival '+mutation+' invalidates receipt');
  }
});
scenario('busy movement yields to existing shooting and reload contract',()=>{
  const t=fixture(),f=t.begin([{x:100,y:100}]);t.u.攻击模式='长枪';t.u.状态='长枪站立';t.u.动作A=true;
  t.frame(f,1);check(f.status==='idle'&&t.u.动作A&&t.u._x===0,'fire preserved; movement restriction retained');
});
for(const [field,value] of [['待机',true],['浮空',true],['飞行浮空',true],['倒地',true],['硬直中',true],['_封印冻结',true],['_warlordActionAiHeld',true],['操控编号',0]]) {
  scenario('control gate '+field,()=>{
    const t=fixture(),f=t.begin([{x:100,y:100}]);t.u[field]=value;t.frame(f,1);
    check(f.status==='interrupted'&&f._blockedX===0,field+' is not collision blockage');
  });
}
scenario('zero/nonfinite speed never accumulates blockage',()=>{
  for(const speed of [0,NaN,Infinity]){
    const t=fixture(),f=t.begin([{x:100,y:100}]);t.u.行走X速度=speed;t.frame(f,1);
    check(f.status==='interrupted'&&f.reason==='speed-unavailable','invalid speed yields');
  }
});
scenario('stale source position rejected when queued route becomes ready',()=>{
  const t=fixture(),r=t.route([{x:100,y:100}]);t.u._x=4;const f=new Follower(t.owner);
  check(!f.start(t.u,r,0)&&f.reason==='start-moved','start position binding');
});

// The default enemy template is a separate consumer: pause restores the timeline,
// then the current state selects walk/run speed. Its untouched branch is compared
// to the frozen source, including contradictory input and getter/callback order.
function enemyParity(mutate) {
  function run(fn) {
    const t=fixture({template:'enemy'}); mutate(t.u,t); t.events.length=0; fn.call(t.u);
    return {state:snapshot(t.u),pausedState:t.u.__enemyPauseWalkState,events:t.events};
  }
  assert.deepEqual(run(newEnemyWalk),run(oldEnemyWalk)); enemyParityCases++; assertions++;
}
for (let mask=0;mask<16;mask++) for (const mode of ['空手','兵器','长枪'])
for (const state of ['站立','行走','跑','技能']) for (const pause of ['none','paused','same','changed','held','unadmitted']) {
  enemyParity(u=>{
    u.左行=!!(mask&1);u.右行=!!(mask&2);u.上行=!!(mask&4);u.下行=!!(mask&8);
    u.攻击模式=mode;u.状态=mode+state;
    if(pause==='paused')_root.暂停=true;
    if(pause==='same')u.__enemyPauseWalkState=u.状态;
    if(pause==='changed')u.__enemyPauseWalkState='被击';
    if(pause==='held')_root.gameworld.__stageIntroExecutionHeld=true;
    if(pause==='unadmitted')_root.gameworld.__combatAdmitted=false;
  });
}
scenario('default enemy follows actual walk and run speeds without a control index',()=>{
  for (const running of [false,true]) {
    const t=fixture({template:'enemy'});
    if(running)t.u.状态='空手跑';
    const f=t.begin([{x:120,y:100},{x:120,y:140}]);
    for(let n=1;n<=80&&f.status==='moving';n++)t.frame(f,n);
    check(f.status==='arrived'&&t.u._x===120&&t.u.Z轴坐标===140,'enemy '+(running?'run':'walk')+' route complete');
    const steps=t.events.filter(e=>e[0]==='move');
    check(steps.every(e=>e[2]===(e[1]==='右'||e[1]==='左'?(running?8:4):(running?4:2))),'enemy template retains per-axis speed');
  }
});
scenario('enemy no movement call and pauses are not blocked observations',()=>{
  const t=fixture({template:'enemy',block:(x,z)=>x>0}),f=t.begin([{x:100,y:100}]);
  for(let n=1;n<=3;n++)t.frame(f,n);
  _root.暂停=true;_root.server.currentFrame=104;newEnemyWalk.call(t.u);
  check(f.status==='moving'&&f._blockedX===3&&!t.u.右行,'original enemy pause clears input without observing a failure');
  _root.暂停=false;t.frame(f,4,{host:105});
  check(f.status==='interrupted'&&f.reason==='input-overridden','resume yields after original pause cleared the issued mask');
});
scenario('enemy uses the same live request and per-axis blockage proof',()=>{
  let t=fixture({template:'enemy',block:(x,z)=>x>0}),f=t.begin([{x:100,y:130}]);
  for(let n=1;n<=6;n++)t.frame(f,n);
  check(f.status==='blocked'&&t.u.Z轴坐标===112,'enemy x blockage cannot be hidden by z progress');
  t=fixture({template:'enemy'});f=t.begin([{x:100,y:100}]);CollisionLayerRenderer.revision++;t.frame(f,1);
  check(f.status==='invalid'&&t.u._x===0,'enemy rejects changed revision before moving');
});
scenario('enemy default capability is exact; custom walk move and state remain excluded',()=>{
  for(const name of ['行走','移动','状态改变']) {
    const t=fixture({template:'enemy'}),r=t.route([{x:100,y:100}]),original=t.u[name];
    t.u[name]=function(){return original.apply(this,arguments);};
    const f=new Follower(t.owner);
    check(!f.start(t.u,r,0)&&f.reason==='movement-unsupported','custom '+name+' cannot inherit the default ground contract');
  }
  const t=fixture();t.u.操控编号=undefined;
  check(!new Follower(t.owner).start(t.u,t.route([{x:100,y:100}]),0),'undefined control is not broadened to humanoid');
});
scenario('enemy manual and custom-owner takeover preserve even identical inputs',()=>{
  for(const mutation of ['manual','vehicle','walk','move','state']) {
    const t=fixture({template:'enemy'}),f=t.begin([{x:100,y:100}]);
    if(mutation==='manual')t.u.操控编号=0;
    if(mutation==='vehicle')t.u.__cf6VehicleOwner={};
    if(mutation==='walk')t.u.行走=function(){};
    if(mutation==='move')t.u.移动=function(){};
    if(mutation==='state')t.u.状态改变=function(){};
    t.frame(f,1);
    check(f.status==='interrupted'&&t.u.右行,'enemy '+mutation+' ownership retains same-value keys');
  }
});
scenario('enemy terminal receipt is invalid after external movement or template takeover',()=>{
  for(const mutation of ['position','template']) {
    const t=fixture({template:'enemy'}),f=t.begin([{x:4,y:100}]);t.frame(f,1);t.frame(f,2);
    check(f.status==='arrived'&&f.isArrivalCurrent(t.u),'enemy fresh arrival');
    if(mutation==='position')t.u._x=8;else t.u.行走=function(){};
    check(!f.isArrivalCurrent(t.u),'enemy terminal rejects '+mutation);
  }
});

// Bar westbound grid route, x=772.5. A MovieClip stores x in twips.
// Only this fixture rounds the physical result of Mover, not the requested speed.
scenario('fractional speeds terminate on both sides of half-step grid corners',()=>{
  for(const template of ['human','enemy']) for(const sign of [-1,1]) for(const speed of [2.99,3.0999999999999996,3.1,3.11]) {
    const t=fixture({template,speeds:{行走X速度:speed,行走Y速度:speed/2}});
    const step=Math.round(speed*20)/20;
    let x=772.5-sign*step*3.5;
    Object.defineProperty(t.u,'_x',{get(){return x;},set(v){x=Math.round(v*20)/20;}});
    const f=t.begin([{x:772.5,y:100},{x:772.5,y:115}]);
    for(let n=1;n<=26&&f.status==='moving';n++) t.frame(f,n);
    check(f.status==='arrived'&&Math.abs(x-772.5)<=step/2+1e-6&&Math.abs(t.u.Z轴坐标-115)<=speed/4+1e-6,
      'no reversal loop at half step '+template+' speed '+speed+' direction '+sign);
  }
});
scenario('decimal Z half-step must not alternate forever',()=>{
  const t=fixture({template:'enemy',speeds:{行走Y速度:1.4999999999999998}});
  const f=t.begin([{x:0,y:100.75},{x:12,y:100.75}]);
  for(let n=1;n<=12&&f.status==='moving';n++)t.frame(f,n);
  check(f.status==='arrived'&&t.u._x===12,'half-step vertical corner');
});
scenario('final door point accepts only the explicit strict arrival rectangle',()=>{
  const t=fixture(),r=t.route([{x:40,y:120}]);r.arrivalX=50;r.arrivalZ=25;
  const f=new Follower(t.owner);check(f.start(t.u,r,0),'terminal rectangle start');f.issue(t.u,0);t.frame(f,1);
  check(f.status==='arrived'&&f.index===1,'inside terminal rectangle may arrive without requiring the exact door point');
  check(f.terminalX===0&&f.terminalZ===100&&f.terminalFrame===1&&f.isArrivalCurrent(t.u),'terminal receipt captures the actual accepted position');
  const edge=fixture(),edgeRoute=edge.route([{x:50,y:125}]);edgeRoute.arrivalX=50;edgeRoute.arrivalZ=25;
  const edgeFollower=new Follower(edge.owner);check(edgeFollower.start(edge.u,edgeRoute,0),'boundary start');edgeFollower.issue(edge.u,0);edge.frame(edgeFollower,1);
  check(edgeFollower.status==='moving','rectangle boundary is strict on both axes');edge.frame(edgeFollower,2);
  check(edgeFollower.status==='arrived'&&edgeFollower.terminalX===4&&edgeFollower.terminalZ===102,'first position strictly inside is accepted');
});
scenario('human hire stand timeline can restore only the original door foot twip',()=>{
  const xfl=fs.readFileSync(root+'flashswf/arts/things0/LIBRARY/sprite/佣兵npc.xml','utf8');
  assert.match(xfl,/index="1"[^>]*name="空手站立"/);
  assert.match(xfl,/this\.swapDepths\(this\._y\);\s*Z轴坐标\s*=\s*this\._y;/);
  for(const template of ['human','enemy'])for(const speed of [2.41,2.01]){
    const t=fixture({template,speeds:{行走Y速度:speed}});
    t.owner.target={_x:0,_y:127,_parent:t.world,__navigationDoorIdentity:{}};
    const r=t.route([{x:0,y:127}]);r.arrivalX=50;r.arrivalZ=25;
    const f=new Follower(t.owner);check(f.start(t.u,r,0),'stand repro start');f.issue(t.u,0);
    t.frame(f,1);t.u._y=Math.round(t.u._y*20)/20;
    t.frame(f,2);
    if(template==='human'&&speed===2.01){
      check(f.status==='moving'&&t.u.Z轴坐标>104,'standing Y on the exact boundary requires another step');
      t.u._y=Math.round(t.u._y*20)/20;t.frame(f,3);
    }
    const z=f.terminalZ,display=t.u._y;
    check(f.isArrivalCurrent(t.u)&&display!==z,'distinct raw and display foot');
    t.u.Z轴坐标=display;
    check(f.isArrivalCurrent(t.u)===(template==='human')&&f.terminalZ===z,'only the human stand writeback is accepted');
    t.u.Z轴坐标=display+.002;check(!f.isArrivalCurrent(t.u),'no broad epsilon for Z');
    t.u._y=t.u.Z轴坐标=display+.05;check(!f.isArrivalCurrent(t.u),'one twip of actual movement is rejected');
    t.u._y=display;t.u.Z轴坐标=display;t.u._x+=.05;check(!f.isArrivalCurrent(t.u),'one twip on X is rejected');
    t.u._x=0;t.u.状态='空手行走';check(!f.isArrivalCurrent(t.u),'no writeback while walking');
  }
});
scenario('finishing a real turn inside the doorway does not add a corrective step',()=>{
  for(const template of ['human','enemy']){
    const t=fixture({template}),r=t.route([{x:4,y:100},{x:52,y:100}]);
    r.arrivalX=50;r.arrivalZ=25;
    const f=new Follower(t.owner);check(f.start(t.u,r,0),'door start');f.issue(t.u,0);
    t.frame(f,1);check(f.status==='moving'&&t.u._x===4,'first reach the corner');
    t.frame(f,2);check(f.isArrivalCurrent(t.u)&&f.terminalFrame===2&&f.index===2&&t.u._x===4,'no extra step');
    t.u._x=8;check(!f.isArrivalCurrent(t.u),'even a displacement inside the door invalidates the receipt');
  }
});
scenario('door rectangle cannot skip unfinished intermediate corners',()=>{
  const t=fixture(),r=t.route([{x:0,y:140},{x:40,y:140},{x:40,y:120}]);r.arrivalX=50;r.arrivalZ=25;
  const f=new Follower(t.owner);check(f.start(t.u,r,0),'corner route start inside final rectangle');f.issue(t.u,0);t.frame(f,1);
  check(f.status==='moving'&&f.index===0&&t.u._x===0&&t.u.Z轴坐标===102,'initial proximity to door does not skip the first corner');
  const seen=[];
  for(let n=2;n<=60&&f.status==='moving';n++){t.frame(f,n);seen.push([t.u._x,t.u.Z轴坐标]);}
  check(seen.some(p=>p[0]===0&&p[1]===140)&&seen.some(p=>p[0]===40&&p[1]===140),'both required intermediate points physically visited');
  check(f.status==='arrived'&&f.index===3&&f.isArrivalCurrent(t.u),'only the final point uses the exit rectangle after both corners');
});

const result={evidence:'NODE_SOURCE_BODY_MODEL_ONLY',native:'NOT_RUN',baseline:baselineRef,baselineSources:[
    {file:walkPath,sha256:crypto.createHash('sha256').update(baseline).digest('hex')},
    {file:enemyWalkPath,sha256:crypto.createHash('sha256').update(enemyBaseline).digest('hex')}],parityCases,enemyParityCases,assertions,scenarios:scenarioNames,
  sources:[followerPath,walkPath,enemyWalkPath,moverPath].map(file=>({file,sha256:crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')}))};
if (options.output) fs.writeFileSync(path.resolve(options.output),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({evidence:result.evidence,native:result.native,parityCases,enemyParityCases,assertions,scenarios:scenarioNames.length}));
