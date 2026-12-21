// Source-body and adapter controls; no AVM1 claim.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createAdapter,VARIANTS}=require('./source_adapter');
const repo=path.resolve(process.argv[2]),a=createAdapter(repo),checks=[];
const current=VARIANTS[0];
const sourceCases=JSON.parse(fs.readFileSync(path.join(__dirname,'../inputs/independent-holdout.json'),'utf8')).cases;
function test(name,fn){fn();checks.push(name);}
function detected(name,install,check){const b=createAdapter(repo);install(b);let caught=false;try{check(b);}catch(e){caught=e instanceof assert.AssertionError;}assert.ok(caught,'mutation escaped: '+name);checks.push('mutation-detected:'+name);}
const e1={id:'e1',mode:'auto',weapon:'pierce',muzzle:[0,200,194],target:{id:'sand',x:90,y:420,z:420,box:{left:90,right:145.94,top:261.2,bottom:421.01}},noJitter:true,D:9,trace:true};
test('template registration distinct from fixed polygon proxy',()=>assert.deepEqual(a.template,[7,-5,10,10]));
test('E1 first path gate differs from parent first step',()=>{
 const r=a.shoot(e1,current);assert.equal(r.contacts.length,0);assert.ok(r.trace[0].groundGap>21.9);
 const p=r.pathChecks.find(q=>q.kind==='gunReachable');assert.ok(p&&p.gap<-.30&&p.gap>-.31);
});
test('E1 birth candidate recovers controlled contact but changes Z',()=>{const r=a.shoot(e1,VARIANTS.find(v=>v.name==='birth'));assert.equal(r.birthZ,201);assert.ok(r.contacts.length>0);});
test('M134 actual half-pierce rejects below-ground before unit phase',()=>assert.equal(a.shoot({...e1,weapon:'m134'},current).reason,'HALF_PIERCE_BIRTH_GROUND'));
test('independent center and map counterexamples survive',()=>{
 for(const id of ['H1-center-horizontal-z-freeze','H4-center-x-changes-wall-route']){
  const s=sourceCases.find(s=>s.id===id);assert.ok(s,'missing independent case '+id);
  assert.ok(a.shoot(s,current).contacts.length);assert.equal(a.shoot(s,VARIANTS.find(v=>v.name==='center')).contacts.length,0);
 }
});
test('birth counterexample gains contact by changing obstacle route',()=>{const s=sourceCases.find(s=>s.id.startsWith('H2-'));assert.equal(a.shoot(s,current).contacts.length,0);assert.ok(a.shoot(s,VARIANTS.find(v=>v.name==='birth')).contacts.length);});
test('normal same projected point rejects nonfinite 0/0',()=>{
 const p={shootX:1,shootY:2,shootZ:3,子弹速度:50};assert.equal(a.context.WeaponFireCore.projectAimPoint(p,1,2,4),false);
});
test('projection vertical finite and same-Y depth frozen',()=>{
 const p={shootX:1,shootY:2,shootZ:3,子弹速度:50};assert.equal(a.context.WeaponFireCore.projectAimPoint(p,1,102,63),true);assert.equal(p.速度X,0);
 assert.equal(a.context.WeaponFireCore.projectAimPoint(p,101,2,63),true);assert.equal(p.ZY比例,0);
});
function pointCase(){return {...e1,mode:'manual',muzzle:[0,200,350],ymin:0,pointer:{x:700,y:300,valid:true}};}
test('unrelated target cannot silently borrow ground depth',()=>{const r=a.shoot(pointCase(),current);assert.equal(r.point.source,'mouse-ground');assert.equal(r.point.worldZ,300);});
test('no pointer and keyboard priority are explicit projection nonavailability',()=>{
 assert.equal(a.shoot({...pointCase(),pointer:{x:700,y:300,valid:false}},current).projectionAvailable,false);
 assert.equal(a.shoot({...pointCase(),keyboardPriority:true},current).reason,'KEYBOARD_PRIORITY');
});
test('manual missing cache does not crash the research adapter',()=>{
 const s=pointCase();delete s.target.cachedBox;delete s.target.box;s.pointer={x:90,y:345,valid:true};
 const r=a.shoot(s,current);assert.equal(r.point.source,'mouse-target');assert.equal(r.contacts.length,0);
});
test('aim selection adds no source RNG calls',()=>{
 const s={...e1,noJitter:false,spread:7,seed:32954,maxFrames:2};
 assert.deepEqual(a.shoot(s,current).randomPrefix,a.shoot(s,VARIANTS.find(v=>v.name==='center')).randomPrefix);
});
test('normal XY area is parsed from asset and is distinct from Z range',()=>{
 assert.equal(a.normalGeometry.box.left,-5);assert.equal(a.normalGeometry.box.right,4.999847412109375);
 const s={...e1,weapon:'normal',muzzle:[0,200,275],noJitter:false,seed:12};
 const x=a.shoot(s,current),y=a.shoot({...s,zRange:100},current);
 assert.deepEqual(x.normalLocalBox,y.normalLocalBox);assert.equal(x.rngDraws,1);
});
test('source half-pierce all-MISS and effective-hit remain different',()=>{
 const H=a.context.HalfPierceBudget;H.seed(525);const allMiss=new H(5,100,false),hit=new H(5,100,false),identity={};
 assert.equal(allMiss.settle(identity,5,2,2),0);assert.equal(allMiss.carry,0);
 assert.equal(hit.settle(identity,5,2,0),2);assert.equal(hit.carry,2);
});
detected('omit half-pierce birth precheck',b=>b.context.HalfPierceBudget.bind=()=>{},b=>assert.equal(b.shoot({...e1,weapon:'m134'},current).reason,'HALF_PIERCE_BIRTH_GROUND'));
detected('hover all ground',b=>b.context.TacticalAimController.hover=()=>({_name:'bad',Z轴坐标:420,aabbCollider:{left:0,right:1,top:0,bottom:1}}),b=>assert.equal(b.shoot(pointCase(),current).point.source,'mouse-ground'));
detected('drop vertical depth slope',b=>{const old=b.context.WeaponFireCore.projectAimPoint;b.context.WeaponFireCore.projectAimPoint=function(...args){const ok=old.apply(this,args);args[0].ZY比例=0;return ok;};},b=>{
 const p={shootX:0,shootY:0,shootZ:200,子弹速度:50};b.context.WeaponFireCore.projectAimPoint(p,100,100,300);assert.equal(p.ZY比例,1);
});
detected('ignore line-of-flight map gate',b=>b.context.ChainGroup.gunReachable=()=>true,b=>{
 const s=sourceCases.find(s=>s.id.startsWith('H2-'));assert.equal(b.shoot(s,current).contacts.length,0);
});
console.log(JSON.stringify({suite:'cfn525-research-source-controls',passed:checks.length,failed:0,checks,evidence:'SOURCE_METHODS_CONTROLLED_PORTS',native:'NOT_RUN'},null,2));
