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
 function verify(gameFrames, observed=lines) {
  return checkTrace(observed.join('\n'), [{runId:'source-probe-test',kind,channels,gameFrames}]);
 }
 return {e,f,p,lines,ticks,verify};
}
for(const interval of [40,75,80,100,150,250,15]){
 const {f,p,lines,ticks,verify}=setup({interval});f.start();ticks(180);p.detach();
 const receipt=verify(180);eq(receipt.commits,f.shots.length);
 const ids=lines.flatMap((line,i)=>line.startsWith('CFN_CADENCE\t')?[i]:[]);
 for(const index of [ids[0],ids[Math.floor(ids.length/2)],ids.at(-1)]){
  bad(()=>verify(180,lines.filter((_,i)=>i!==index)),'missing first/middle/tail commit rejected');
 }
 bad(()=>verify(180,lines.filter(x=>!x.startsWith('CFN_CADENCE_END\t'))),'missing END');
 bad(()=>verify(180,lines.filter(x=>!x.startsWith('CFN_CADENCE_BEGIN\t'))),'missing BEGIN');
 const duplicated=lines.slice();duplicated.splice(ids.at(-1)+1,0,lines[ids.at(-1)]);
 bad(()=>verify(180,duplicated),'duplicate successful commit');
 const early=lines.slice(),fields=early[ids[1]].split('\t');fields[6]='0';fields[13]=fields[11];fields[14]=fields[11];early[ids[1]]=fields.join('\t');
 bad(()=>verify(180,early),'early successful commit');
 const onlyLast=lines.filter((x,i)=>!x.startsWith('CFN_CADENCE\t')||i===ids.at(-1));
 bad(()=>verify(180,onlyLast),'only final commit cannot stand for entire declared chain');
 const n=lines.length;ticks(20);p.detach();eq(lines.length,n,'detach stops capture and is idempotent');
}
{
 const {f,p,lines,ticks,verify}=setup({dual:true,interval:75,offInterval:80},'continuous',['keepshooting','keepshooting2']);
 f.start(0);f.start(1);ticks(120);p.detach();
 const receipt=verify(120);eq(receipt.commits,f.shots.length);eq(receipt.channels.length,2);
 eq(receipt.channels.map(row=>row.commits),[54,51]);
 bad(()=>verify(120,lines.filter(x=>!x.startsWith('CFN_CADENCE\t')||x.split('\t')[5]!=='keepshooting2')),'missing all offhand commits while markers remain');
 bad(()=>verify(120,lines.filter(x=>!x.split('\t').includes('keepshooting2'))),'missing offhand markers and commits together');
 bad(()=>verify(121),'wrong game-frame span');
}
{
 const {f,p,ticks,verify}=setup({interval:150});f.u.攻击模式='手枪2';f.u.状态='手枪2站立';f.u.手枪2属性.interval=150;
 f.start();ticks(60);p.detach();
 const receipt=verify(60);eq(receipt.commits,f.shots.length,'single pistol2 is observed through its actual primary channel');
 eq(receipt.channels.length,1);eq(receipt.channels[0].commits,14);
}
{
 const {e,f,p,lines,ticks,verify}=setup({interval:100},'lifecycle');
 f.u.长枪射击=()=>false;f.start();eq(lines.filter(x=>x.startsWith('CFN_CADENCE\t')).length,0,'failed initial shot creates no commit row');
 f.u.长枪射击=e.c.WeaponFireCore.LONG_GUN_SHOOT;f.start();f.u.长枪射击=()=>false;ticks(10);p.detach();
 eq(verify(10).commits,1,'failure after success does not get logged as another commit');
}
{
 const {f,p,ticks,verify}=setup({interval:100});f.start();f.release();ticks(30);p.detach();
 bad(()=>verify(30),'stopped chain cannot be declared continuous through later completed ticks');
}
{
 const {e,f,p,ticks,verify}=setup({interval:100});f.start();ticks(6);
 e.c.ShootCore.cleanup(f.u,true);f.u.长枪={value:{shot:0}};ticks(3);f.start();ticks(6);p.detach();
 bad(()=>verify(15),'weapon/count epoch reset cannot hide commits in a continuous declaration');
}
{
 const {f,p,lines,ticks,verify}=setup({interval:100});
 f.start();ticks(6);p.detach();
 bad(()=>verify(6,['compiler 0 errors only']),'no commit evidence');
 bad(()=>checkTrace(lines.join('\n')),'expectations required even for complete log');
 bad(()=>checkTrace(lines.join('\n'),[
  {runId:'source-probe-test',kind:'continuous',channels:['keepshooting'],gameFrames:6},
  {runId:'another-experiment',kind:'continuous',channels:['keepshooting'],gameFrames:6},
 ]),'missing entire expected experiment');
}
console.log(JSON.stringify({suite:'native-probe-source-and-negative-oracle',passed:true,checks,
 evidence:'AS2 source bridge with BEGIN/END and explicit channels; no native receipt claimed'}));
