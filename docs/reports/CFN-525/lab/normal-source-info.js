'use strict';
// Frozen XFL nominal geometry + selected source expressions. No Flash player.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process'),crypto=require('node:crypto');
const [repoArg,outArg,commitArg]=process.argv.slice(2);
if(!repoArg||!outArg)throw Error('usage: node normal-source-info.js GAME_REPO OUTPUT_JSON [COMMIT]');
const repo=path.resolve(repoArg),commit=commitArg||'7ecf4872aba7fe6f4a1333c6ab707042e0e33e1e';
const art='flashswf/arts/原版素材库-子弹/LIBRARY/';
const AS='scripts/类定义/org/flashNight/';
const sourceFiles=[];
function read(p){
 const raw=execFileSync('git',['show',commit+':'+p],{cwd:repo,encoding:'utf8',maxBuffer:4*1024*1024});
 const blob=execFileSync('git',['rev-parse',commit+':'+p],{cwd:repo,encoding:'utf8'}).trim();
 sourceFiles.push({path:p,blob,sha256:crypto.createHash('sha256').update(raw).digest('hex')});
 return raw.replace(/^\uFEFF/,'');
}
function attrs(s){return Object.fromEntries([...s.matchAll(/([\w:]+)="([^"]*)"/g)].map(m=>[m[1],m[2]]));}
function matrix(xml){const m=xml.match(/<Matrix\b([^>]*)\/?\s*>/),v=m?attrs(m[1]):{};return {a:+(v.a??1),b:+(v.b??0),c:+(v.c??0),d:+(v.d??1),tx:+(v.tx??0),ty:+(v.ty??0)};}
function apply(p,m){return {x:m.a*p.x+m.c*p.y+m.tx,y:m.b*p.x+m.d*p.y+m.ty};}
function bounds(ps){return {left:Math.min(...ps.map(p=>p.x)),right:Math.max(...ps.map(p=>p.x)),top:Math.min(...ps.map(p=>p.y)),bottom:Math.max(...ps.map(p=>p.y))};}
function polygonArea(ps){let n=0;for(let i=0;i<ps.length;i++){const a=ps[i],b=ps[(i+1)%ps.length];n+=a.x*b.y-a.y*b.x;}return Math.abs(n)*.5;}
function take(source,marker){
 const at=source.indexOf(marker);assert.ok(at>=0,marker);
 const start=source.indexOf('function',at),open=source.indexOf('{',start);let depth=1,i=open+1,quote='',line=false,block=false;
 for(;i<source.length;i++){
  const a=source[i],b=source[i+1];
  if(line){if(a==='\n')line=false;continue;}if(block){if(a==='*'&&b==='/'){block=false;i++;}continue;}
  if(quote){if(a==='\\'){i++;continue;}if(a===quote)quote='';continue;}
  if(a==='/'&&b==='/'){line=true;i++;continue;}if(a==='/'&&b==='*'){block=true;i++;continue;}
  if(a==='"'||a==="'"){quote=a;continue;}if(a==='{')depth++;if(a==='}'&&!--depth)break;
 }
 assert.equal(depth,0);return source.slice(start,i+1).replace(/function\s+\w+\s*\(/,'function(').replace(/:\s*(Number|Object|MovieClip|String|Boolean|Void|Function)\b/g,'');
}
const bullet=read(art+'子弹-炮弹与爆炸组/普通子弹.xml');
const instances=[...bullet.matchAll(/<DOMSymbolInstance\b([^>]*)>([\s\S]*?)<\/DOMSymbolInstance>/g)];
const area=instances.find(m=>attrs(m[1]).name==='area');assert.ok(area,'named area');
const areaAttributes=attrs(area[1]);assert.equal(areaAttributes.libraryItemName,'无AS链接/Symbol 13');
const symbol13=read(art+areaAttributes.libraryItemName+'.xml');
const inner=symbol13.match(/<DOMSymbolInstance\b([^>]*)>([\s\S]*?)<\/DOMSymbolInstance>/);assert.ok(inner);
assert.equal(attrs(inner[1]).libraryItemName,'无AS链接/Symbol 12');
const symbol12=read(art+attrs(inner[1]).libraryItemName+'.xml');
const edge=symbol12.match(/<Edge\b[^>]*\bedges="([^"]+)"/);assert.ok(edge);
const coordinate=/[!|]\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g;
const points=[...edge[1].matchAll(coordinate)].map(m=>({x:+m[1]/20,y:+m[2]/20}));
assert.equal(edge[1].replace(coordinate,'').trim(),'','only line/move commands supported');
const unscaled=bounds(points);assert.deepEqual(unscaled,{left:0,right:25,top:0,bottom:25});
const localCorners=[{x:unscaled.left,y:unscaled.top},{x:unscaled.right,y:unscaled.top},{x:unscaled.right,y:unscaled.bottom},{x:unscaled.left,y:unscaled.bottom}];
const innerMatrix=matrix(inner[2]),areaMatrix=matrix(area[2]);
const nominalCorners=localCorners.map(p=>apply(apply(p,innerMatrix),areaMatrix));
const nominalBox=bounds(nominalCorners),nominalArea=polygonArea(nominalCorners);
assert.deepEqual(nominalBox,{left:-5,right:4.999847412109375,top:-5,bottom:4.999847412109375});
function worldAabb(angle){const rad=angle*Math.PI/180,m={a:Math.cos(rad),b:Math.sin(rad),c:-Math.sin(rad),d:Math.cos(rad),tx:0,ty:0};return bounds(nominalCorners.map(p=>apply(p,m)));}

const factoryPath=AS+'arki/bullet/Factory/BulletFactory.as',factory=read(factoryPath);
const angleSource=read(AS+'arki/bullet/BulletComponent/Utils/ShootingAngleCalculator.as');
const defaultsSource=read(AS+'arki/bullet/BulletComponent/Init/BulletInitializer.as');
const initPath=AS+'arki/unit/Action/Shoot/ShootInitCore.as',init=read(initPath);
const colliderPath=AS+'arki/bullet/BulletComponent/Collider/AABBCollider.as',collider=read(colliderPath);
assert.match(init,/Z轴攻击范围:\s*weaponData\.bulletsize/);
assert.match(init,/bulletProps\.Z轴攻击范围\s*=\s*wd\.Z轴攻击范围/);
const rotation=factory.match(/Obj\._rotation\s*=\s*\(zyRatio && speedX && speedY\)[\s\S]*?;/);assert.ok(rotation);
let calls=0,offset=0;
const context=vm.createContext({Math,isFinite,isNaN,LinearCongruentialEngine:{getInstance:()=>({randomOffset(){calls++;return offset;}})}});
const calculate=vm.runInContext('('+take(angleSource,'public static function calculate')+')',context);
const scatter=vm.runInContext('('+take(factory,'public static function sampleScatterOffset')+')',context);
const rotate=vm.runInContext('(function(Obj,zyRatio,speedX,speedY,scatteringAngle){'+rotation[0]+'return Obj._rotation;})',context);
const setDefaults=vm.runInContext('('+take(defaultsSource,'public static function setDefaults')+')',context);
const cases=[
 {id:'diagonal-nonzero',speedX:50,speedY:20,zyRatio:1.2,offset:3},
 {id:'horizontal-zero-y',speedX:50,speedY:0,zyRatio:0,offset:7},
 {id:'vertical-zero-x',speedX:0,speedY:50,zyRatio:1.2,offset:7},
 {id:'diagonal-zero-ratio',speedX:50,speedY:-10,zyRatio:0,offset:7},
 {id:'manual-fixed-vertical',speedX:0,speedY:50,zyRatio:1.2,offset:-2,fixedRotation:90}
];
const rotationCases=cases.map(t=>{
 calls=0;offset=t.offset;
 const obj={子弹速度:50,子弹散射度:7,武器扩散倍率:1};if(t.fixedRotation!==undefined)obj.fixedRotation=t.fixedRotation;
 const shootingAngle=calculate(obj,{方向:'右',_rotation:0});
 const scatteringAngle=shootingAngle+scatter(obj);
 const factoryRotation=rotate(obj,t.zyRatio,t.speedX,t.speedY,scatteringAngle);
 const velocityAngle=(Math.atan2(t.speedY,t.speedX)*180/Math.PI+360)%360;
 assert.equal(calls,1);
 return {...t,shootingAngle,scatteringAngle,factoryRotation,velocityAngle,scatterSourceCalls:calls,nominalWorldAabb:worldAabb(factoryRotation)};
});
assert.equal(rotationCases[1].factoryRotation,7);assert.equal(rotationCases[2].factoryRotation,7);assert.equal(rotationCases[4].factoryRotation,88);
const zRangeExamples=[5,25,100].map(bulletsize=>{const p={Z轴攻击范围:bulletsize};setDefaults(p,{是否为敌人:false,命中率:100});return {bulletsize,Z轴攻击范围:p.Z轴攻击范围,zAttackRangeSq:p.zAttackRangeSq,nominalXYBox:nominalBox};});
function matchingLines(p,s,re){return s.split(/\r?\n/).flatMap((text,i)=>re.test(text)?[{path:p,line:i+1,text:text.trim()}]:[]);}
const sizingReferences=[...matchingLines(initPath,init,/bulletsize|bulletProps\.Z轴攻击范围/),...matchingLines(AS+'arki/bullet/BulletComponent/Init/BulletInitializer.as',defaultsSource,/zAttackRangeSq|_xscale|_yscale/),...matchingLines(factoryPath,factory,/_xscale|_yscale|bulletsize/)];
assert.match(collider,/detectionArea\.getRect\(_root\.gameworld\)/);
const output={baseline:{commit,tree:execFileSync('git',['rev-parse',commit+'^{tree}'],{cwd:repo,encoding:'utf8'}).trim()},sourceFiles,
 evidence:'FROZEN_XFL_NOMINAL_GEOMETRY_AND_SELECTED_AS2_EXPRESSIONS_IN_JAVASCRIPT',nativeQuantization:'NOT_RUN',fullFactory:'NOT_RUN',
 nominalGeometry:{units:'world pixels before bullet transform; XFL edge units divided by20',symbolBounds:unscaled,innerMatrix,areaMatrix,nominalBox,nominalCorners,width:nominalBox.right-nominalBox.left,height:nominalBox.bottom-nominalBox.top,area:nominalArea,worldAabbAt0:worldAabb(0),worldAabbAt45:worldAabb(45)},
 rotation:{sourceExpression:rotation[0],scope:'ordinary, nonchain, nonmelee, no cf6DamageGroup; controlled randomOffset result; exact ShootingAngleCalculator and sampleScatterOffset bodies; subsequent full factory NOT_RUN',cases:rotationCases},
 bulletsize:{mapping:'ShootInitCore: weaponData.bulletsize -> wd.Z轴攻击范围 -> bulletProps.Z轴攻击范围; BulletInitializer.setDefaults -> zAttackRangeSq',finding:'In audited standard normal-bullet preparation/factory path, bulletsize changes Z range; it does not multiply the area transform. Extra caller-supplied scale or asset scripts are outside this controlled primitive.',examples:zRangeExamples,sourceReferences:sizingReferences},
 limitations:['Flash getRect/twip quantization, actual library linkage/loaded asset, display hierarchy and camera transform NOT_RUN','Ordinary bullet collision uses rotated display area world AABB, without chain PolygonCollider','Only the actual primitive and source heading expressions are covered; production contact/settlement and performance remain NOT_RUN']};
fs.mkdirSync(path.dirname(path.resolve(outArg)),{recursive:true});fs.writeFileSync(path.resolve(outArg),JSON.stringify(output,null,2)+'\n');
process.stdout.write(JSON.stringify({ok:true,out:path.resolve(outArg),sourceFiles:sourceFiles.length,nominalBox,nominalArea,rotationCases:rotationCases.length})+'\n');
