'use strict';
// Read-only extraction of two real callers. JavaScript execution is not AVM1.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const [repoArg,outArg]=process.argv.slice(2);
if(!repoArg||!outArg)throw Error('usage: node consumer-readonly.js GAME_REPO OUTPUT_JSON');
const repo=path.resolve(repoArg),out=path.resolve(outArg);
const P='scripts/类定义/org/flashNight/';
function read(p){return fs.readFileSync(path.join(repo,p),'utf8').replace(/^\uFEFF/,'');}
function take(source,marker){
 const pos=source.indexOf(marker);assert.ok(pos>=0,'source marker '+marker);
 const f=source.indexOf('function',pos),open=source.indexOf('{',f);let depth=1,i=open+1,quote='',line=false,block=false;
 for(;i<source.length;i++){
  const a=source[i],b=source[i+1];
  if(line){if(a==='\n')line=false;continue;}
  if(block){if(a==='*'&&b==='/'){block=false;i++;}continue;}
  if(quote){if(a==='\\'){i++;continue;}if(a===quote)quote='';continue;}
  if(a==='/'&&b==='/'){line=true;i++;continue;}if(a==='/'&&b==='*'){block=true;i++;continue;}
  if(a==='"'||a==="'"){quote=a;continue;}if(a==='{')depth++;if(a==='}'&&!--depth)break;
 }
 assert.ok(depth===0,'balanced method');
 return source.slice(f,i+1).replace(/function\s+\w+\s*\(/,'function(').replace(/:\s*(Number|Object|MovieClip|String|Boolean|Void|Function)\b/g,'');
}
const c=vm.createContext({Math,Number,isFinite,DEFAULT_CENTER_HEIGHT:75,STANDARD_HEIGHT:175,PRONE_CENTER_HEIGHT:35});
c.UnitUtil={calculateCenterOffset:vm.runInContext('('+take(read(P+'arki/unit/UnitUtil.as'),'public static function calculateCenterOffset')+')',c)};
const create=vm.runInContext('('+take(read(P+'arki/bullet/BulletComponent/Movement/Util/TrackTargetCallbacks.as'),'public static function create')+')',c);
const target={hp:100,_x:300,_y:220,Z轴坐标:220};
const guide=create({navigationRatio:3,angleCorrection:0.1});
const missile={target,targetObject:{_x:0,_y:120},rotationAngle:0,setDesiredAngularVelocity(v){this.command=v;},changeState(s){this.state=s;}};
guide.call(missile);const first={los:missile.previousLOSAngle,command:missile.command,aimYOffset:missile.targetObject.aimYOffset};
target._x=260;target._y=245;guide.call(missile);
const second={los:missile.previousLOSAngle,command:missile.command,aimYOffset:missile.targetObject.aimYOffset};
assert.equal(first.command,0);assert.ok(second.command>0);
target.hp=0;guide.call(missile);assert.equal(missile.state,'SearchTarget');assert.equal(missile.command,0);
const live={hp:100,_x:90,_y:420,Z轴坐标:420};c.ref={autoTarget:live,longGunAction:true};
const rail=vm.runInContext('('+take(read('scripts/逻辑/装备函数/G1111.as'),'GunLifecycleBinding.onProcessShot(ref,')+')',c);
const props={子弹种类:'铁枪磁轨弹',子弹速度:50,shootX:0,shootY:200,shootZ:194};
rail({},null,props);
const aimY=345,affine=(live.Z轴坐标-props.shootZ)/(aimY-props.shootY),offset=props.shootZ-props.shootY*affine;
assert.ok(Math.abs(props.ZY比例-affine)>0.1);
const g1111={input:{target:live,muzzle:{x:0,y:200,z:194}},sourceOutput:props,computed:{sourceZExpressionAtMuzzle:200*props.ZY比例,sourceAtTargetZ:aimY*props.ZY比例,affineRatio:affine,affineOffset:offset,affineAtTargetZ:aimY*affine+offset},scope:'processShot callback isolated; default LinearBulletMovement missing zOffset means0; actual callback order must be native checked'};
const plan=(D)=>{let acc=0;return Array.from({length:D},()=>{acc+=4;const n=Math.trunc(acc/D);acc-=n*D;return n;});};
for(const D of [4,5,9])assert.equal(plan(D).reduce((a,b)=>a+b,0),4);
const report={kind:'SOURCE_METHOD_JAVASCRIPT_READONLY',native:'NOT_RUN',checks:['tracking-first-zero','tracking-second-turn','tracking-death-search','rail-unanchored-depth','fill-D4','fill-D5','fill-D9'],
 callers:{G1111:g1111,TrackTargetCallbacks:{first,second,deathState:missile.state,scope:'exact callback with controlled objects; movement integration/turn limits not executed'}},
 m134:{config:{split:5,diffusion:7,intervalMs:150,velocity:50,ZRange:25},magnetic:{intervalMs:300,suffix:'次级穿刺子弹'},fill:{D4:plan(4),D5:plan(5),D9:plan(9)}},
 reuseVerdict:{shared:'read-only chosen-target point XY/Z with explicit geometry freshness and special-point opt-out',rail:'retain laser angle limit, target search, prepare/processShot ordering, direct-hit charged branch',tracking:'retain per-tick LOS history, bounded angular velocity and flightZOffset; cannot reuse frozen straight-shot travel snapshot',counterexample:'A moving target changes second LOS; a straight-shot freeze returns zero command instead of positive guidance'}};
fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,JSON.stringify(report,null,2)+'\n');process.stdout.write(JSON.stringify({ok:true,out,checks:report.checks.length})+'\n');
