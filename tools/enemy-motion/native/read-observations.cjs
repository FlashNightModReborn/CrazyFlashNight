#!/usr/bin/env node
'use strict';
const {fs,path,readJson,writeJson,options}=require('./common.cjs');
const {validateInputs}=require('./verify.cjs');
function summarize(manifest,text){
  const rows=[];
  for(const line of text.split(/\r?\n/))if(line.startsWith('ENEMY_MOTION_OBSERVER ')){
    const row=JSON.parse(line.slice('ENEMY_MOTION_OBSERVER '.length));
    if(row.runId!==manifest.runId||row.inputDigest!==manifest.inputDigest)throw Error('Foreign/stale observation identity');
    if(row.kind!=='observer-cleanup'&&row.schema!=='enemy-motion-observation/v1')throw Error('Unknown observation schema');rows.push(row);
  }
  if(!rows.length)return {status:'NOT_RUN',runId:manifest.runId,reason:'No observations for this prepared run'};
  const labels=manifest.overlay.assets.flatMap(asset=>asset.consumers.map(row=>row.label));
  const coverage=labels.map(label=>({label,entries:rows.filter(row=>row.kind==='raw-entry:'+label).length,exits:rows.filter(row=>row.kind==='raw-exit:'+label).length}));
  if(rows[0].kind!=='observer-installed')throw Error('Missing observer install boundary');
  const emissions=new Map(),settlements=[],pendingLoads=[];let sequence=0;
  for(const row of rows){
    if(row.kind==='observer-cleanup')continue;
    if(row.kind==='observer-installed')sequence=0;
    if(!Number.isInteger(row.seq)||row.seq!==sequence+1)throw Error('Observation gap/duplicate sequence');sequence=row.seq;
    if(row.kind.startsWith('raw-entry:'))pendingLoads.push(row.kind.slice('raw-entry:'.length));
    if(row.kind.startsWith('raw-exit:')&&pendingLoads.pop()!==row.kind.slice('raw-exit:'.length))throw Error('Unpaired/out-of-order authored load observation');
    if(row.kind==='emission-before'||row.kind==='settlement'){
      const target=row.kind==='settlement'?'lockedTargetUID':'targetUID';
      for(const key of ['emissionId','worldUID','actorUID','actionUID','ownerGeneration',target])
        if(!Number.isSafeInteger(row[key])||((key==='ownerGeneration'||key==='emissionId')?row[key]<=0:row[key]===0))
          throw Error('Missing or invalid emission identity: '+key);
    }
    if(row.kind==='emission-before'){if(emissions.has(row.emissionId))throw Error('Duplicate emission identity');emissions.set(row.emissionId,row);}
    if(row.kind==='settlement'){const source=emissions.get(row.emissionId);if(!source||source.actorUID!==row.actorUID||source.worldUID!==row.worldUID||source.actionUID!==row.actionUID||source.ownerGeneration!==row.ownerGeneration||source.targetUID!==row.lockedTargetUID)throw Error('Settlement lacks matching emission-time identity');settlements.push(row);}
  }
  const cleanup=rows.filter(row=>row.kind==='observer-cleanup');
  const cleanupConfirmed=cleanup.length===1&&cleanup[0].observerEnabled===false&&cleanup[0].leaseStopped===true&&cleanup[0].conflict===false;
  return {status:'OBSERVATIONS_PARSED_NOT_QUALIFIED',runId:manifest.runId,inputDigest:manifest.inputDigest,
    rows:rows.length,coverage,allElevenObserved:coverage.length===11&&pendingLoads.length===0&&coverage.every(row=>row.entries>0&&row.entries===row.exits),pendingLoadExits:pendingLoads,cleanupConfirmed,
    unattributedEmissions:rows.filter(row=>row.kind==='emission-unattributed').length,emissions:emissions.size,settlements:settlements.length,sourceChangedSettlements:settlements.filter(row=>row.sourceStillCurrent===false).length,
    depthMismatches:rows.filter(row=>typeof row.actualDepth==='number'&&row.depthMatches===false).map(row=>({seq:row.seq,actual:row.actualDepth,ledger:row.ledgerDepth,hook:row.hookInstalled,owner:row.ownerMode})),
    nativeAssetExecution:'NOT_ACCEPTED_WITHOUT_COMPILE_AND_RUNTIME_RECEIPTS',journey:'NOT_RUN',performanceQualification:'NOT_RUN',
    blockers:['actual begin/action frame and attack ordering','same-frame action reentry','actual transformation and battle liveness','same-work native ABBA and whole-frame/GC data']};
}
if(require.main===module){try{const args=options(process.argv.slice(2),['--repo','--manifest','--trace','--out']);if(!args.manifest||!args.trace)throw Error('--manifest and --trace required');
  const repo=path.resolve(args.repo||path.join(__dirname,'../../..')),manifest=readJson(args.manifest);if(manifest.mode!=='integration')throw Error('Integration manifest required');validateInputs(repo,manifest);
  const result=summarize(manifest,fs.readFileSync(args.trace,'utf8'));if(args.out)writeJson(args.out,result);console.log(JSON.stringify(result,null,2));if(result.status==='NOT_RUN')process.exitCode=2;
}catch(error){console.error(String(error.stack));process.exitCode=1;}}
module.exports={summarize};
