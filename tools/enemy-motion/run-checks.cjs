#!/usr/bin/env node
'use strict';
// Focused source-body and asset checks. The full inventory is a separate command.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const argv=process.argv.slice(2),opt={};
for(let i=0;i<argv.length;i++){
  if(!['--repo','--output','--python'].includes(argv[i])||i+1===argv.length)
    throw Error('Usage: node tools/enemy-motion/run-checks.cjs --output <outside-repo> [--repo dir] [--python executable]');
  opt[argv[i].slice(2)]=argv[++i];
}
const repo=path.resolve(opt.repo||path.join(__dirname,'../..'));
if(!opt.output)throw Error('--output is required');
const out=path.resolve(opt.output),relative=path.relative(repo,out);
if(!relative||(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative)))
  throw Error('Evidence output must stay outside the game repository');
fs.mkdirSync(out,{recursive:true});
const python=opt.python||(process.platform==='win32'?'python':'python3');
const cases=[
  ['adapter',process.execPath,['tools/enemy-motion/test-adapter.cjs']],
  ['baseline',process.execPath,['tools/enemy-motion/differential.cjs','--repo',repo,'--output',path.join(out,'baseline.json')]],
  ['candidate',process.execPath,['tools/enemy-motion/candidate.cjs','--repo',repo,'--output',path.join(out,'candidate.json')]],
  ['asset-contract',python,['-B','tools/enemy-motion/asset-contract.py','--repo',repo,'--self-test','--output',path.join(out,'asset-contract.json')]],
  ['audit-controls',python,['-B','-m','unittest','discover','-s','tools/swf-audit','-p','test_enemy_motion.py','-v']]
];
const results=[];
for(const [name,exe,args] of cases){
  const run=cp.spawnSync(exe,args,{cwd:repo,encoding:'utf8',maxBuffer:16*1024*1024,timeout:240000});
  fs.writeFileSync(path.join(out,name+'.log'),(run.stdout||'')+(run.stderr||''));
  results.push({name,status:run.status===0?'PASS':'FAIL',exitCode:run.status,error:run.error?String(run.error):null});
  if(run.status!==0){process.stderr.write(run.stderr||String(run.error||name+' failed'));break;}
}
const status=results.length===cases.length&&results.every(x=>x.status==='PASS')?'PASS':'FAIL';
const receipt={schema:'cfn521-focused-checks/v1',status,results,fullRepositoryAudit:'SEPARATE_COMMAND',
  CS6:'NOT_RUN',FP20:'NOT_RUN',actualAssetJourney:'NOT_RUN',AVM1Performance:'NOT_RUN'};
fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify(receipt));if(status!=='PASS')process.exitCode=1;
