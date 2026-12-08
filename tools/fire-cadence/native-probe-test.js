'use strict';
// Actual AS2 observer + actual source firing. Negative fixtures reject truncation,
// missing channels, false continuous declarations and incorrect successful counts.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const {eraseTypes}=require('../cf6-soldier-assets/offline/as2-source');
const {env}=require('./shoot-tests'),{checkTrace}=require('./check-native-trace');
let checks=0;
function eq(a,b,label){assert.deepEqual(a,b,label);checks++;}
function bad(fn,label){assert.throws(fn,undefined,label);checks++;}
const source=fs.readFileSync(path.resolve(__dirname,'../../scripts/test-runners/fire-cadence-timer/native-commit-probe.as'),'utf8');
function setup(options={},kind='continuous',channels=['keepshooting']){
 const e=env(),f=e.fixture(options),lines=[];e.c.trace=x=>lines.push(x);e.r.server.currentFrame=0;
 f.u.dispatcher.unsubscribe=(event,fn)=>{const rows=f.handlers.get(event),i=rows.indexOf(fn);if(i>=0)rows.splice(i,1);};
 vm.runInContext(eraseTypes(source),e.c);
 const p=e.r.attachFireCadenceProbe(f.u,'source-probe-test',kind,channels);
 assert(p);checks++;
 function ticks(n){for(let i=0;i<n;i++){e.r.server.currentFrame=e.r.帧计时器.当前帧数+1;e.tick();}}
 return {e,f,p,lines,ticks};
}
for(const interval of [40,75,80,100,150,250,15]){
 const {f,p,lines,ticks}=setup({interval});f.start();ticks(180);p.detach();
 const receipt=checkTrace(lines.join('\n'));eq(receipt.commits,f.shots.length);
 const ids=lines.flatMap((line,i)=>line.startsWith('CFN_CADENCE\t')?[i]:[]);
 for(const index of [ids[0],ids[Math.floor(ids.length/2)],ids.at(-1)]){
  bad(()=>checkTrace(lines.filter((_,i)=>i!==index).join('\n')),'missing first/middle/tail commit rejected');
 }
 bad(()=>checkTrace(lines.filter(x=>!x.startsWith('CFN_CADENCE_END\t')).join('\n')),'missing END');
 bad(()=>checkTrace(lines.filter(x=>!x.startsWith('CFN_CADENCE_BEGIN\t')).join('\n')),'missing BEGIN');
 const duplicated=lines.slice();duplicated.splice(ids.at(-1)+1,0,lines[ids.at(-1)]);
 bad(()=>checkTrace(duplicated.join('\n')),'duplicate successful commit');
 const early=lines.slice(),fields=early[ids[1]].split('\t');fields[6]='0';fields[13]=fields[11];fields[14]=fields[11];early[ids[1]]=fields.join('\t');
 bad(()=>checkTrace(early.join('\n')),'early successful commit');
 const onlyLast=lines.filter((x,i)=>!x.startsWith('CFN_CADENCE\t')||i===ids.at(-1));
 bad(()=>checkTrace(onlyLast.join('\n')),'only final commit cannot stand for entire declared chain');
 const n=lines.length;ticks(20);p.detach();eq(lines.length,n,'detach stops capture and is idempotent');
}
{
 const {f,p,lines,ticks}=setup({dual:true,interval:75,offInterval:80},'continuous',['keepshooting','keepshooting2']);
 f.start(0);f.start(1);ticks(120);p.detach();
 const receipt=checkTrace(lines.join('\n'));eq(receipt.commits,f.shots.length);eq(receipt.channels.length,2);
 bad(()=>checkTrace(lines.filter(x=>!x.startsWith('CFN_CADENCE\t')||x.split('\t')[5]!=='keepshooting2').join('\n')),'missing entire declared offhand channel');
}
{
 const {f,p,lines,ticks}=setup({interval:150});f.u.攻击模式='手枪2';f.u.状态='手枪2站立';f.u.手枪2属性.interval=150;
 f.start();ticks(60);p.detach();
 const receipt=checkTrace(lines.join('\n'));eq(receipt.commits,f.shots.length,'single pistol2 is observed through its actual primary channel');
 eq(receipt.channels.length,1);eq(receipt.channels[0].commits,14);
}
{
 const {e,f,p,lines,ticks}=setup({interval:100},'lifecycle');
 f.u.长枪射击=()=>false;f.start();eq(lines.filter(x=>x.startsWith('CFN_CADENCE\t')).length,0,'failed initial shot creates no commit row');
 f.u.长枪射击=e.c.WeaponFireCore.LONG_GUN_SHOOT;f.start();f.u.长枪射击=()=>false;ticks(10);p.detach();
 eq(checkTrace(lines.join('\n')).commits,1,'failure after success does not get logged as another commit');
}
{
 const {e,f,p,lines,ticks}=setup({interval:100});f.start();f.release();ticks(30);p.detach();
 bad(()=>checkTrace(lines.join('\n')),'stopped chain cannot be declared continuous through later completed ticks');
}
{
 const {e,f,p,lines,ticks}=setup({interval:100});f.start();ticks(6);
 e.c.ShootCore.cleanup(f.u,true);f.u.长枪={value:{shot:0}};ticks(3);f.start();ticks(6);p.detach();
 bad(()=>checkTrace(lines.join('\n')),'weapon/count epoch reset cannot hide commits in a continuous declaration');
}
bad(()=>checkTrace('compiler 0 errors only'),'no commit evidence');
console.log(JSON.stringify({suite:'native-probe-source-and-negative-oracle',passed:true,checks,
 evidence:'AS2 source bridge with BEGIN/END and explicit channels; no native receipt claimed'}));
