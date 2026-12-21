'use strict';
// Independent source-only reproduction of gunReachable's bounded sampling order.
// Does not import the research adapter and does not run Flash/AVM1.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process'),crypto=require('node:crypto');
const [repoArg,outArg,commitArg]=process.argv.slice(2);
if(!repoArg||!outArg)throw Error('usage: node path-order-control.js GAME_REPO OUTPUT_JSON [COMMIT]');
const repo=path.resolve(repoArg),commit=commitArg||'7ecf4872aba7fe6f4a1333c6ab707042e0e33e1e';
const sourceFiles=[];
function read(p){
 const raw=execFileSync('git',['show',commit+':'+p],{cwd:repo,encoding:'utf8',maxBuffer:4*1024*1024});
 const blob=execFileSync('git',['rev-parse',commit+':'+p],{cwd:repo,encoding:'utf8'}).trim();
 sourceFiles.push({path:p,blob,sha256:crypto.createHash('sha256').update(raw).digest('hex')});
 return raw.replace(/^\uFEFF/,'');
}
const groupPath='scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Chain/ChainGroup.as';
const groupSource=read(groupPath);
const macro=read('scripts/macros/STATE_LONG_RANGE.as');
function take(marker){
 const at=groupSource.indexOf(marker);assert.ok(at>=0,marker);
 const start=groupSource.indexOf('function',at),open=groupSource.indexOf('{',start);
 let depth=1,i=open+1,quote='',line=false,block=false;
 for(;i<groupSource.length;i++){
  const a=groupSource[i],b=groupSource[i+1];
  if(line){if(a==='\n')line=false;continue;}
  if(block){if(a==='*'&&b==='/'){block=false;i++;}continue;}
  if(quote){if(a==='\\'){i++;continue;}if(a===quote)quote='';continue;}
  if(a==='/'&&b==='/'){line=true;i++;continue;}
  if(a==='/'&&b==='*'){block=true;i++;continue;}
  if(a==='"'||a==="'"){quote=a;continue;}
  if(a==='{')depth++;if(a==='}'&&!--depth)break;
 }
 assert.equal(depth,0);
 let fn=groupSource.slice(start,i+1).replace(/function\s+\w+\s*\(/,'function(');
 fn=fn.replace(/#include\s+"\.\.\/macros\/STATE_LONG_RANGE.as"/,macro);
 fn=fn.replace(/:\s*(Number|Object|MovieClip|Boolean|Void)\b/g,'');
 const brace=fn.indexOf('{');return fn.slice(0,brace+1)+'with(this){'+fn.slice(brace+1,-1)+'}}';
}
const root={};
const context=vm.createContext({_root:root,Math,isFinite,Infinity,org:{flashNight:{arki:{bullet:{BulletComponent:{Lifecycle:{ChainObjectLifecycle:{BASIC_RANGE:900}}}}}}}});
const bind=vm.runInContext('('+take('public function bindVerticalGun')+')',context,{filename:groupPath+':bindVerticalGun'});
const reachable=vm.runInContext('('+take('public function gunReachable')+')',context,{filename:groupPath+':gunReachable'});
const fields=[...groupSource.matchAll(/(?:public|private)\s+(?:static\s+)?var\s+([\w\u0080-\uffff]+)\s*:\s*\w+/g)].map(m=>m[1]);
function run(label,order,wall){
 const bullet={_x:0,_y:0,shootX:0,shootY:0,shootZ:100,Z轴坐标:100,速度X:50,速度Y:0,ZY比例:0,stateFlags:0};
 const group=Object.fromEntries(fields.map(f=>[f,undefined]));
 Object.assign(group,{bullet,原始坐标x:0,原始坐标y:0,rcos:1,rsin:0,bindVerticalGun:bind,gunReachable:reachable});
 group.bindVerticalGun();
 const queries=[];let current;
 root.collisionLayer={hitTest(x,z,pixelExact){
  const blocked=!!wall&&x>=wall.left&&x<=wall.right&&z>=wall.zmin&&z<=wall.zmax;
  current.samples.push({x,z,pixelExact,blocked});return blocked;
 }};
 for(const distance of order){
  current={distance,samples:[]};
  current.accepted=group.gunReachable(bullet,{x:distance,y:0});
  current.checkedTravel=group.checkedTravel;
  current.blockedTravel=Number.isFinite(group.blockedTravel)?group.blockedTravel:'Infinity';
  queries.push(current);
 }
 return {label,order,wall,queries};
}
const thin={left:23.9,right:24.1,zmin:99,zmax:101};
const thick={left:23.9,right:36.1,zmin:99,zmax:101};
const runs=[run('thin-near-first',[13,50],thin),run('thin-far-first',[50,13],thin),run('thick-near-first',[13,50],thick),run('thick-far-first',[50,13],thick),run('empty-near-first',[13,50],null),run('empty-far-first',[50,13],null)];
const accepted=r=>r.queries.map(q=>q.accepted);
assert.deepEqual(accepted(runs[0]),[true,true]);
assert.deepEqual(accepted(runs[1]),[false,true]);
assert.deepEqual(accepted(runs[2]),[true,false]);
assert.deepEqual(accepted(runs[3]),[false,true]);
assert.deepEqual(accepted(runs[4]),[true,true]);
assert.deepEqual(accepted(runs[5]),[true,true]);
const checks=['thin-near-first-misses-wall','thin-far-first-detects-wall','thick-near-first-blocks-far','thick-far-first-blocks-far','empty-near-first-allows-both','empty-far-first-allows-both'];
const output={baseline:{commit,tree:execFileSync('git',['rev-parse',commit+'^{tree}'],{cwd:repo,encoding:'utf8'}).trim()},sourceFiles,
 evidence:'FROZEN_AS2_METHODS_IN_JAVASCRIPT_WITH_CONTROLLED_MAP',native:'NOT_RUN',fullQueue:'NOT_RUN',
 input:{muzzle:{x:0,y:0,z:100},velocity:{x:50,y:0},ZY比例:0,sourceStep:12,points:[{x:13,y:0},{x:50,y:0}]},checks,runs,
 conclusion:'Source gunReachable starts each additional prefix from checkedTravel. A prior short query can shift later 12px sample positions, so target traversal order is a geometric input. The narrow-wall miss is a bounded source sampling counterexample, not evidence of production hit/HP behavior.',
 limits:['Only the source path gate is executed; fixture points are supplied after the hypothetical collision gate','No target-cache sorting, collider, budget, cancellation, settlement, display, Host input or AVM1 frame cost is exercised','Map hitTest is a controlled rectangle predicate; actual map pixels and Flash coordinate quantization are NOT_RUN']};
fs.mkdirSync(path.dirname(path.resolve(outArg)),{recursive:true});fs.writeFileSync(path.resolve(outArg),JSON.stringify(output,null,2)+'\n');
process.stdout.write(JSON.stringify({ok:true,checks:checks.length,out:path.resolve(outArg),thinNearFirst:accepted(runs[0]),thinFarFirst:accepted(runs[1])})+'\n');
