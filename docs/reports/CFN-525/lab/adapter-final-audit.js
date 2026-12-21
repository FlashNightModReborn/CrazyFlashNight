'use strict';
// Final independent review probes. Prior adapter-audit.js/results remain intact.
// Source methods in JS are not AVM1 execution.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const Module=require('node:module'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const [repoArg,adapterArg,outArg]=process.argv.slice(2);
if(!repoArg||!adapterArg||!outArg)throw Error('usage: node adapter-final-audit.js GAME_REPO SOURCE_ADAPTER OUTPUT_JSON');
const repo=path.resolve(repoArg),adapterPath=path.resolve(adapterArg),raw=fs.readFileSync(adapterPath,'utf8');
const m=new Module(adapterPath,module);m.filename=adapterPath;m.paths=Module._nodeModulePaths(path.dirname(adapterPath));m._compile(raw,adapterPath);
const a=m.exports.createAdapter(repo),variant={name:'current'};
const base={id:'audit-horizontal',target:{id:'far',x:500,y:275,z:275,box:{left:495,right:505,top:185,bottom:215}},muzzle:[0,200,275],mode:'auto',weapon:'m134',D:9,speed:50,count:5,zRange:25,noJitter:true,spread:0,seed:1,ymin:0,ymax:800,maxFrames:12,trace:true};
const horizontal=a.shoot(base,variant);
assert.deepEqual(Array.from(a.template),[7,-5,10,10]);
assert.equal(horizontal.trace[0].proxy.x,50);assert.equal(horizontal.trace[0].proxy.y,205);
const low=a.shoot({...base,id:'audit-halfpierce-low',muzzle:[0,200,194],target:{id:'sandbag',x:90,y:420,z:420,box:{left:90,right:145.94,top:261.2,bottom:421.01}}},variant);
assert.equal(low.reason,'HALF_PIERCE_BIRTH_GROUND');assert.equal(low.firstContact,null);
const jitter=a.shoot({...base,id:'audit-source-random',noJitter:false,spread:7},variant);
const randomSource=fs.readFileSync(path.join(repo,'scripts/类定义/org/flashNight/naki/RandomNumberEngine/LinearCongruentialEngine.as'),'utf8');
const match=randomSource.match(/public function randomOffset\(range:Number\):Number\s*\{([\s\S]*?)\n\s*\}/);
assert.ok(match);
const randomCtx=vm.createContext({seed:1});
const sourceRandom=vm.runInContext('(function(range){'+match[1].replace(/:Number/g,'')+'})',randomCtx);
const expectedPrefix=jitter.randomPrefix.map(([span])=>[span,sourceRandom(span)]);
assert.deepEqual(jitter.randomPrefix,expectedPrefix);

// Missing geometry must not crash after the real hover-center fallback.
const absent=a.shoot({...base,id:'final-hover-without-aabb',mode:'manual',pointer:{x:250,y:105,valid:true},target:{id:'fallback',x:250,y:180,z:180}},variant);
assert.equal(absent.point.source,'mouse-target');assert.equal(absent.point.ambiguous,true);assert.deepEqual(absent.contacts,[]);
const absentStrict=a.shoot({...base,id:'final-strict-without-aabb',mode:'manual',pointer:{x:250,y:105,valid:true},target:{id:'fallback',x:250,y:180,z:180}},{name:'strict',strict:true});
assert.equal(absentStrict.point.source,'mouse-ground');assert.deepEqual(absentStrict.contacts,[]);

// Nominal geometry was independently parsed from the three frozen XFL blobs.
const expectedBox={left:-5,right:4.999847412109375,top:-5,bottom:4.999847412109375};
assert.deepEqual(a.normalGeometry.box,expectedBox);
const resetSourceRandom=seed=>{randomCtx.seed=seed;};
const normalInput={...base,weapon:'normal',noJitter:false,spread:7,seed:10,maxFrames:2};
const normalHorizontal=a.shoot({...normalInput,id:'final-normal-horizontal'},variant);
resetSourceRandom(10);const normalOffset=sourceRandom(7);
assert.equal(normalOffset,-7);
assert.equal(normalHorizontal.rngDraws,1);assert.deepEqual(normalHorizontal.randomPrefix,[[7,normalOffset]]);
assert.deepEqual(normalHorizontal.normalLocalBox,expectedBox);
assert.equal(normalHorizontal.displayRotation,normalOffset);
assert.equal(normalHorizontal.trace[0].parentAfter.x,50);assert.equal(normalHorizontal.trace[0].parentAfter.y,200);
const normalVerticalTarget={id:'vertical',x:0,y:475,z:475,box:{left:-5,right:5,top:385,bottom:415}};
const normalVertical=a.shoot({...normalInput,id:'final-normal-vertical',target:normalVerticalTarget},variant);
assert.equal(normalVertical.rngDraws,1);assert.equal(normalVertical.displayRotation,normalOffset);
assert.equal(normalVertical.trace[0].parentAfter.x,0);assert.equal(normalVertical.trace[0].parentAfter.y,250);
const normalDiagonal=a.shoot({...normalInput,id:'final-normal-diagonal',target:{id:'diag',x:500,y:475,z:475,box:{left:495,right:505,top:385,bottom:415}}},variant);
assert.equal(normalDiagonal.rngDraws,1);
assert.ok(Math.abs(normalDiagonal.displayRotation-(Math.atan2(20,50)*180/Math.PI+360)%360)<1e-12);
const normalManual=a.shoot({...normalInput,id:'final-normal-manual-vertical',mode:'manual',pointer:{x:0,y:400,valid:true},target:normalVerticalTarget},variant);
assert.equal(normalManual.rngDraws,1);assert.equal(normalManual.displayRotation,90+normalOffset);
assert.equal(normalManual.trace[0].parentAfter.x,0);assert.equal(normalManual.trace[0].parentAfter.y,250);

// Direction and equality are caller-side gates, outside extracted Polygon code.
const near={id:'near',x:-100,y:275,z:275,box:{left:-110,right:-90,top:185,bottom:215}};
const far={id:'far-left',x:-300,y:275,z:275,box:{left:-310,right:-290,top:185,bottom:215}};
const leftAim={id:'aim-left',x:-500,y:275,z:275,box:{left:-510,right:-490,top:185,bottom:215}};
const leftOrders={};
for(const weapon of ['m134','pierce']){
 const result=a.shoot({...base,id:'final-left-'+weapon,weapon,facing:-1,target:leftAim,targets:[far,near],maxFrames:1},variant);
 leftOrders[weapon]=result.trace[0].rejects.map(v=>v[0]);assert.deepEqual(leftOrders[weapon],['near','far-left']);
}
const tangent={id:'tangent',x:52,y:275,z:275,box:{left:50,right:55,top:200,bottom:210}};
const tangency=a.shoot({...base,id:'final-right-x-tangency',targets:[tangent],maxFrames:1},variant);
assert.equal(tangency.firstContact.target,'tangent');assert.equal(tangency.firstContact.frame,1);

// Probe source path-cache order sensitivity with a controlled narrow map wall.
// This is a limitation of bounded source sampling; it is not an invented fix.
function pathOrder(order){
 const b={_x:0,_y:0,shootX:0,shootY:0,shootZ:100,Z轴坐标:100,速度X:50,速度Y:0,ZY比例:0,stateFlags:0};
 const g={};
 const groupSource=fs.readFileSync(path.join(repo,'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Chain/ChainGroup.as'),'utf8');
 for(const field of groupSource.matchAll(/(?:public|private)\s+(?:static\s+)?var\s+([\w\u0080-\uffff]+)\s*:\s*\w+/g))g[field[1]]=undefined;
 Object.assign(g,{bullet:b,原始坐标x:0,原始坐标y:0,rcos:1,rsin:0});
 g.bindVerticalGun=a.context.ChainGroup.bindVerticalGun;g.gunReachable=a.context.ChainGroup.gunReachable;
 g.bindVerticalGun();
 const samples=[];a.root.__pathSample=(distance,x,y,z)=>samples.push({distance,x,y,z});
 a.root.collisionLayer={hitTest(x,z){return x>=23.9&&x<=24.1&&z===100;}};
 return {order,accepted:order.map(x=>g.gunReachable(b,{x,y:0})),samples};
}
const nearFirst=pathOrder([13,50]),farFirst=pathOrder([50,13]);
assert.deepEqual(nearFirst.accepted,[true,true]);assert.deepEqual(farFirst.accepted,[false,true]);
const checks=['source-template','first-horizontal-proxy','halfpierce-birth-gate','source-chain-rng-prefix','missing-aabb-no-crash','missing-aabb-strict-ground','nominal-normal-area','normal-one-rng-call','horizontal-source-heading','vertical-source-heading','diagonal-source-heading-still-consumes-rng','manual-fixed-heading','normal-explicit-movement','left-halfpierce-target-order','left-pierce-target-order','source-right-tangency','bounded-path-near-first','bounded-path-far-first'];
const result={scope:'SOURCE_METHODS_WITH_CONTROLLED_PORTS',native:'NOT_RUN',adapterSha256:crypto.createHash('sha256').update(raw).digest('hex'),normalGeometrySha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(path.dirname(adapterPath),'normal_geometry.js'))).digest('hex'),checks,
 template:Array.from(a.template),horizontalFirstFrame:horizontal.trace[0],halfPierceLow:{reason:low.reason,firstContact:low.firstContact,exitFrame:low.exitFrame},
 random:{prefix:jitter.randomPrefix,sourceMatched:true},boundedPathOrder:{nearFirst,farFirst},absentAabb:{status:'RETURNED',reason:absent.reason,point:absent.point,strictPoint:absentStrict.point},
 normal:{nominalBox:normalHorizontal.normalLocalBox,sourceOffset:normalOffset,cases:[normalHorizontal,normalVertical,normalDiagonal,normalManual].map(v=>({id:v.id,displayRotation:v.displayRotation,velocity:v.velocity,rngDraws:v.rngDraws,randomPrefix:v.randomPrefix,firstMovement:v.trace[0].parentAfter}))},
 leftOrders,rightTangency:tangency.firstContact,
 boundary:'No settlement, hit budget, FP20 display geometry, Host input or production frame-cost execution.'};
fs.mkdirSync(path.dirname(path.resolve(outArg)),{recursive:true});
fs.writeFileSync(path.resolve(outArg),JSON.stringify(result,null,2)+'\n');
process.stdout.write(JSON.stringify({ok:true,checks:checks.length,adapterSha256:result.adapterSha256,normalGeometrySha256:result.normalGeometrySha256,out:path.resolve(outArg)})+'\n');
