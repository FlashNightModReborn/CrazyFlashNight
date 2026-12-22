#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict');
const {fs,path,sha256,readJson,bom,frozenFile}=require('./common.cjs');
const {validateTrace,inspectSwf}=require('./verify.cjs');
const {scripts,instrumentXml}=require('./overlay.cjs');
const {prepareLoaderXfl}=require('./loader-xfl.cjs');
const {summarize}=require('./read-observations.cjs');
const repo=path.resolve(__dirname,'../../..'),matrix=readJson(path.join(__dirname,'matrix.json'));
let passed=0;function check(name,fn){fn();passed++;console.log('OFFLINE '+name);}
const manifest={runId:'synthetic-parser-only',inputDigest:'a'.repeat(64),mode:'contract',variant:'candidate',seed:521,requiredContractIds:matrix.requiredContractIds,performanceCases:matrix.performanceCases,notSigned:matrix.notSignedByContractFixture};
const focused='1'.repeat(32),decorate=row=>({schema:'enemy-motion-native/v1',runId:manifest.runId,inputDigest:manifest.inputDigest,mode:manifest.mode,variant:manifest.variant,...row});
const rows=[decorate({kind:'begin',playerVersion:'WIN 20,0,0,286',seed:521}),...matrix.requiredContractIds.map(id=>decorate({kind:'assert',id,ok:true})),decorate({kind:'summary',passed:matrix.requiredContractIds.length,failed:0,cleanup:true}),decorate({kind:'end',status:'PASS'})];
const trace=data=>'FocusedTestRunId enemy-motion-contract Start: '+focused+'\n'+data.map(row=>'ENEMY_MOTION_NATIVE '+JSON.stringify(row)).join('\n')+'\nFocusedTestRunId enemy-motion-contract Complete: '+focused+'\n';
check('missing output remains NOT_RUN',()=>assert.equal(validateTrace('',manifest).status,'NOT_RUN'));
check('synthetic positive parser unit control',()=>assert.equal(validateTrace(trace(rows),manifest).status,'PASS'));
check('foreign run cannot pass',()=>assert.equal(validateTrace(trace(rows.map(row=>({...row,runId:'old-run'}))),manifest).status,'NOT_RUN'));
check('stale input rejected',()=>assert.throws(()=>validateTrace(trace([...rows.slice(0,1),{...rows[1],inputDigest:'b'.repeat(64)},...rows.slice(2)]),manifest)));
check('duplicate assertion rejected',()=>assert.throws(()=>validateTrace(trace([...rows.slice(0,2),rows[1],...rows.slice(2)]),manifest)));
check('missing contract rejected',()=>assert.throws(()=>validateTrace(trace(rows.filter(row=>row.id!==matrix.requiredContractIds[0])),manifest)));
check('false assertion rejected',()=>assert.throws(()=>validateTrace(trace(rows.map(row=>row.id===matrix.requiredContractIds[0]?{...row,ok:false}:row)),manifest)));
check('wrong player rejected',()=>assert.throws(()=>validateTrace(trace(rows.map(row=>row.kind==='begin'?{...row,playerVersion:'WIN 32,0,0,465'}:row)),manifest)));
check('missing terminal rejected',()=>assert.throws(()=>validateTrace(trace(rows.slice(0,-1)),manifest)));
check('duplicate focused block rejected',()=>assert.throws(()=>validateTrace(trace(rows)+trace(rows),manifest)));
check('failure sentinel rejected',()=>assert.throws(()=>validateTrace(trace(rows)+'[FAIL] late native failure\n',manifest)));
check('noncurrent SWF rejected',()=>{const body=Buffer.from('wrong identity'),header=Buffer.alloc(8);header.write('FWS');header[3]=15;header.writeUInt32LE(body.length+8,4);assert.throws(()=>inspectSwf(Buffer.concat([header,body]),manifest));});
const sample='<DOMSymbolItem><DOMLayer name="control"><DOMFrame index="7"><script><![CDATA[onClipEvent(load){ return; }]]></script></DOMFrame></DOMLayer><DOMLayer name="movement"><DOMFrame index="7"><script><![CDATA[onClipEvent(load){ _global.org.flashNight.arki.spatial.move.GroundTargetMotion.followEnemyAxes(_parent,160,_parent.enemyMotionOwner); }]]></script></DOMFrame></DOMLayer></DOMSymbolItem>';
check('XML frame/layer and finally',()=>{const p=instrumentXml(sample,{path:'fixture.xml',frames0:[7]},'candidate');assert.equal(p.consumers.length,1);assert.equal(p.consumers[0].layer,'movement');assert.match(p.output,/try \{/);assert.match(p.output,/finally/);assert.equal(scripts(p.output).length,2);assert.ok(p.output.includes('onClipEvent(load){ return; }'));});
check('missing XML consumer rejected',()=>assert.throws(()=>instrumentXml(sample,{path:'fixture.xml',frames0:[8]},'candidate')));
check('duplicate XML consumer rejected',()=>assert.throws(()=>instrumentXml(sample.replace('</DOMSymbolItem>',sample.match(/<DOMLayer name="movement">[\s\S]*?<\/DOMLayer>/)[0]+'</DOMSymbolItem>'),{path:'fixture.xml',frames0:[7]},'candidate')));
check('unclosed XML rejected',()=>assert.throws(()=>scripts('<DOMFrame><![CDATA[abc')));
check('BOM and mandatory case IDs',()=>{for(const rel of ['scripts/类定义/org/flashNight/arki/spatial/move/EnemyMotionTest.as','scripts/类定义/org/flashNight/neur/Server/CombatMotionTelemetry.as'])bom(fs.readFileSync(path.join(repo,rel)),rel);
  const source=fs.readFileSync(path.join(repo,'scripts/类定义/org/flashNight/arki/spatial/move/EnemyMotionTest.as'),'utf8');for(const id of matrix.requiredContractIds)assert.ok(source.includes('"'+id+'"'),id);});
const p0=readJson(path.join(repo,'docs/reports/CFN-521/P0_MANIFEST.json'));
for(const variant of ['baseline','candidate','local-guard'])check('P0 '+variant+' exactly eleven consumers',()=>{let total=0;for(const asset of p0.assets){const bytes=variant!=='candidate'?frozenFile(repo,p0.baseline,asset.path):fs.readFileSync(path.join(repo,asset.path));assert.equal(sha256(bytes),variant!=='candidate'?asset.source_before_sha256:asset.source_after_sha256);const result=instrumentXml(bytes.toString('utf8'),asset,variant);total+=result.consumers.length;for(const row of result.consumers)assert.ok(result.output.includes('raw-entry:'+row.label)&&result.output.includes('raw-exit:'+row.label));if(variant==='local-guard')assert.match(result.output,/cfnA1Admitted/);}assert.equal(total,11);});
check('isolated loader stage and output',()=>{
  const root=path.join(repo,'tmp/enemy-motion-native');fs.mkdirSync(root,{recursive:true});const out=fs.mkdtempSync(path.join(root,'offline-loader-'));
  const canonical=path.join(repo,'scripts/TestLoader/DOMDocument.xml'),before=sha256(fs.readFileSync(canonical));
  try{const generated=prepareLoaderXfl(repo,out),dom=fs.readFileSync(path.join(out,'contract-xfl/DOMDocument.xml'),'utf8'),settings=fs.readFileSync(path.join(out,'contract-xfl/PublishSettings.xml'),'utf8');
    assert.match(dom,/frameRate="30"/);assert.match(dom,/width="1024"/);assert.match(dom,/height="576"/);assert.ok(!dom.includes('<DOMSymbolInstance'));
    assert.ok(settings.includes(path.join(out,'TestLoader.swf').replaceAll('\\','/')));assert.match(settings,/<flashDefaultName>0<\/flashDefaultName>/);
    const sourceRoots=['scripts/macros','scripts/类定义/org/flashNight/arki/bullet/BulletComponent/macros'];
    const macros=sourceRoots.flatMap(dir=>fs.readdirSync(path.join(repo,dir)).filter(name=>name.endsWith('.as')).map(name=>[name,dir]));
    assert.ok(macros.some(([name])=>name==='FLAG_MELEE.as'));
    assert.ok(macros.some(([name])=>name==='STATE_LOCK_SHOOTER.as'));
    assert.equal(generated.files.length,3+new Set(macros.map(([name])=>name)).size);
    for(const file of generated.files)assert.equal(sha256(fs.readFileSync(path.join(repo,file.path))),file.sha256);
    for(const [name,dir]of macros)assert.deepEqual(fs.readFileSync(path.join(out,'macros',name)),fs.readFileSync(path.join(repo,dir,name)));assert.equal(sha256(fs.readFileSync(canonical)),before);
  }finally{fs.rmSync(out,{recursive:true,force:true});}
});
const integration={...manifest,mode:'integration',overlay:{assets:[{consumers:[{label:'fixture:7'}]}]}};
const observationRows=[{kind:'observer-installed',seq:1},{kind:'raw-entry:fixture:7',seq:2},{kind:'raw-exit:fixture:7',seq:3},
  {kind:'emission-before',seq:4,emissionId:1,actorUID:10,worldUID:11,actionUID:12,ownerGeneration:1,targetUID:13},
  {kind:'settlement',seq:5,emissionId:1,actorUID:10,worldUID:11,actionUID:12,ownerGeneration:1,lockedTargetUID:13,sourceStillCurrent:false},
  {kind:'observer-cleanup',observerEnabled:false,leaseStopped:true,conflict:false}];
const observationTrace=data=>data.map(row=>'ENEMY_MOTION_OBSERVER '+JSON.stringify({schema:'enemy-motion-observation/v1',runId:integration.runId,inputDigest:integration.inputDigest,...row})).join('\n');
check('no integration observations remains NOT_RUN',()=>assert.equal(summarize(integration,'').status,'NOT_RUN'));
check('parsed observations cannot qualify native journey',()=>{const result=summarize(integration,observationTrace(observationRows));assert.equal(result.status,'OBSERVATIONS_PARSED_NOT_QUALIFIED');assert.equal(result.journey,'NOT_RUN');assert.equal(result.allElevenObserved,false);assert.equal(result.cleanupConfirmed,true);assert.equal(result.sourceChangedSettlements,1);});
check('production negative Dictionary IDs',()=>assert.equal(summarize(integration,observationTrace(observationRows.map(row=>{
  if(!row.emissionId)return row;
  return {...row,actorUID:-10,worldUID:-11,actionUID:-12,targetUID:-13,lockedTargetUID:-13};
}))).settlements,1));
check('observation gaps rejected',()=>assert.throws(()=>summarize(integration,observationTrace(observationRows.filter(row=>row.seq!==2)))));
check('consume-time identity substitution rejected',()=>assert.throws(()=>summarize(integration,observationTrace(observationRows.map(row=>row.kind==='settlement'?{...row,actorUID:99}:row)))));
check('consume-time owner generation substitution rejected',()=>assert.throws(()=>summarize(integration,observationTrace(observationRows.map(row=>row.kind==='settlement'?{...row,ownerGeneration:2}:row)))));
for(const field of ['actionUID','targetUID','actorUID','worldUID','ownerGeneration','emissionId'])
  check('missing identity '+field,()=>assert.throws(()=>summarize(integration,observationTrace(observationRows.map(row=>{
    const copy={...row};delete copy[field];if(field==='targetUID')delete copy.lockedTargetUID;return copy;
  }))),/identity/));
check('unpaired authored load rejected',()=>assert.throws(()=>summarize(integration,observationTrace(observationRows.map(row=>row.kind==='raw-exit:fixture:7'?{...row,kind:'raw-exit:other:7'}:row)))));
check('persistent cleanup conflict is not clean',()=>assert.equal(summarize(integration,observationTrace(observationRows.map(row=>row.kind==='observer-cleanup'?{...row,conflict:true}:row))).cleanupConfirmed,false));
console.log(JSON.stringify({schema:'enemy-motion-native-offline-tests/v1',status:'PASS',offlineAssertions:passed,nativeStatus:'NOT_RUN',note:'Synthetic parser controls and source checks only. No compiler, MovieClip, timing, depth, asset or Host execution.'}));
