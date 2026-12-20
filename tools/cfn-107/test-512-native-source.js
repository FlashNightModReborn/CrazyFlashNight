'use strict';
// Smoke the NEW native assertions against production methods in the source
// port. Real CS6/FP20, twip quantization and native placement remain pending.
const fs=require('node:fs');
const {environment}=require('./persistent-tests');
const {pistolFixture,equippedRifle}=require('./test-aim-rig-integration');
const {sourceTransform,option}=require('./issue512-source');
const ref=option('--baseline'),base=sourceTransform(ref,option('--snapshot'));
const source=(text,file)=>file.endsWith('GunPoseContractTest.as')||file.endsWith('PersistentGunNativeTest.as')?text:base?base(text,file):text;
const prefix='scripts/类定义/org/flashNight/arki/unit/Action/Shoot/';
const cases=[];
const e=environment(source);
e.rt.load(prefix+'tests/GunPoseContractTest.as');
const contract=e.c.GunPoseContractTest;
contract.passed=contract.failed=0;contract.bindingSides();
cases.push({name:'native authored binding assertion bodies',passed:contract.failed===0,checks:contract.passed+contract.failed,failed:contract.failed,logs:e.rt.logs});
for(const cowboy of [false,true])for(const mode of ['长枪','手枪','手枪2','双枪'])for(const mirror of [false,true]){
 if(cowboy&&mode==='长枪')continue; // its separate native owner suite already uses real clips
 const x=mode==='长枪'?equippedRifle('hero',mirror,source):pistolFixture(mode,cowboy,mirror,source);
 const runtime=x.rt||x.e.rt;
 x.c.ServerManager.instance.sampleWorldAim=()=>false;
 runtime.load(prefix+'PersistentGunNativeTest.as');
 const suite=x.c.PersistentGunNativeTest;
 suite.body=x.m;suite.current={mode,cowboy};suite.index=cases.length;suite.passed=suite.failed=0;
 suite.checkBindingJoints();suite.checkTransitionRecovery();
 cases.push({name:(cowboy?'cowboy ':'hero ')+mode+(mirror?' left':' right'),passed:suite.failed===0,
  checks:suite.passed+suite.failed,failed:suite.failed,logs:runtime.logs});
}
const report={suite:'cfn-512-new-native-assertions-source-smoke',sourceRef:ref||'working-tree',
 passed:cases.every(x=>x.passed),checks:cases.reduce((n,x)=>n+x.checks,0),cases,
 evidence:'Only the added native assertion method bodies in Node; not CS6, FP20 or native matrix evidence.'};
if(option('--output'))fs.writeFileSync(option('--output'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
if(!report.passed)process.exitCode=1;
