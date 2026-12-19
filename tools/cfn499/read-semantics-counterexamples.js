#!/usr/bin/env node
'use strict';
// Execute the actual Web owner and the actual AS2 cancel branch. AS2 types are
// stripped only for this source-level counterexample; this is not AVM1 evidence.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const cp = require('child_process');
const root = path.resolve(__dirname, '../..');
const runtimePath = 'launcher/web/modules/settings-runtime.js';
const servicePath = 'scripts/类定义/org/flashNight/arki/ui/GameSettingsPanelService.as';
const playerCopyPath = 'launcher/web/modules/player-feedback-copy.js';
function read(file, baseline) {
  return baseline ? cp.execFileSync('git', ['show', baseline + ':' + file], {cwd:root, encoding:'utf8'})
    : fs.readFileSync(path.join(root, file), 'utf8');
}
function loadModule(file, baseline) {
  const scope = {module:{exports:{}}, console, setTimeout, clearTimeout,
    require:name => require(path.resolve(root, 'launcher/web/modules', name))};
  vm.runInNewContext(read(file, baseline), scope, {filename:file, timeout:1000});
  return scope.module.exports;
}
function readProbes(baseline) {
  const runtime = loadModule(runtimePath, baseline);
  const playerCopy = loadModule(playerCopyPath, baseline);
  const keys = runtime.KEY_IDS.map((id, index) => ({id,index,label:id,keyCode:65+index,keyName:'K'+index}));
  const settings = {setGlobalVolume:80,setBGMVolume:60,'性能等级上限':1,'是否阴影':true,'是否视觉元素':true,
    cameraZoomToggle:true,basicZoomScale:1,'开启昼夜系统':true,'暂停昼夜系统':false,'使用滤镜渲染':true,
    '立绘类型':1,jukeboxOverride:false,jukeboxTrueRandom:false,jukeboxPlayMode:'albumLoop',levelUpPolicy:'immediate'};
  const response = {v:2,operation:'snapshot',contextId:'ctx.fixture',saveOwnerId:'owner.fixture',authorityEpoch:'vm.fixture.1',
    success:false,requiresReconcile:false,writeAdmission:'allowed',warnings:[],
    state:{revision:8,stateToken:'base.fixture',persistenceState:'unconfirmed',durable:false,confirmation:'none',needsSaveRetry:false,migrationPending:false},
    outcome:{operationToken:null,sourceAuthorityEpoch:null,originMutationRequestDigest:null,targetStateToken:null,saveAttemptId:null,
      applyState:'none',applied:null,attemptState:'none',durable:false,confirmation:'none',error:'read_failed',resolution:'none'},
    snapshot:{revision:8,keySchemaVersion:2,settings,keys,defaultKeys:keys,allowedKeyCodes:keys.map(k=>({code:k.keyCode,name:k.keyName})),
      keyMigrationNotice:'',previewActive:false,challengeMode:false,modeLabel:'standard',cheatHelp:[],forceControls:{}},
    hostPrefs:{introEnabled:true,sfxEnabled:true,ambientEnabled:false,tutorialsAutoOpen:true}};
  const acceptedFailedSnapshot = runtime.normalizeSnapshot(response)!==null;
  response.state=null;response.snapshot=null;response.writeAdmission='blocked_by_context';response.reconcileAvailable=false;
  response.warnings=['current_authority_unavailable'];
  const offersRootlessReconcile = runtime.persistenceView(runtime.reduceAuthority(null,response)).canReconcile;
  const timers=[];const results={};
  const mux=new runtime.RequestMux({send:()=>true,setTimer:fn=>(timers.push(fn),timers.length),clearTimer:()=>{}});
  mux.openSession('settings.counterexample');
  for(const command of ['snapshot','cancel']) {
    mux.request(command,{v:1},{},r=>{results[command]=r;});timers[timers.length-1]();
  }
  mux.destroy();
  return {acceptedFailedSnapshot,offersRootlessReconcile,
    readTimeoutClaimsSave:playerCopy.text(results.snapshot.error,{domain:'settings'}).includes('保存设置'),
    cancelInventsPersistenceLock:results.cancel.requiresReconcile===true};
}
function cancelProbes(baseline) {
  const source=read(servicePath,baseline);
  const start=source.indexOf('private static function executeAuthorityV2(');
  const end=source.indexOf('private static function ',start+24);
  assert(start>=0 && end>start,'production cancel owner must remain locatable');
  const executable=source.slice(start,end).replace('private static function','function')
    .replace(/:\s*(?:String|Number|Boolean|Object|Array|Void|SaveManager|SettingsAuthority)\b/g,'');
  function run(command,active,restores) {
    let preview=active;
    const authority={matches:()=>true,hasPreview:()=>preview};
    const scope={SaveManager:{getInstance:()=>({getSettingsAuthority:()=>authority})},validV2Fields:()=>true,
      restoreAudioPreview:()=>{if(restores)preview=false;return restores;},snapshotV2:()=>({previewActive:preview}),
      envelopeV2:(cmd,a,success,error,snapshot)=>({success,error,snapshot})};
    vm.runInNewContext(executable,scope,{filename:servicePath,timeout:1000});
    return scope.executeAuthorityV2(command,{});
  }
  for(const command of ['cancel','panel_closed']) {
    assert.equal(run(command,true,true).success,true,'successful restore stays successful');
    assert.equal(run(command,false,false).success,true,'no lease remains an idempotent success');
  }
  const failed=run('cancel',true,false);
  assert.equal(failed.snapshot.previewActive,true,'failed restore retains the existing audio lease');
  return {partialRestoreFalselySucceeds:failed.success};
}
const baselineIndex=process.argv.indexOf('--baseline');
const baseline=baselineIndex<0 ? null : process.argv[baselineIndex+1];
if(baselineIndex>=0 && !/^[0-9a-f]{40}$/.test(baseline || ''))throw Error('--baseline requires a frozen 40-character commit SHA');
const current={...readProbes(),...cancelProbes()};
for(const [name,value] of Object.entries(current))assert.equal(value,false,'candidate rejects '+name);
const before=baseline ? {...readProbes(baseline),...cancelProbes(baseline)} : null;
if(before)for(const [name,value] of Object.entries(before))assert.equal(value,true,'frozen baseline reproduces '+name);
console.log(JSON.stringify({evidence:'production source execution; AS2 type stripping is not native AVM1',baseline,current,before,
  passed:Object.keys(current).length+(before ? Object.keys(before).length : 0)},null,2));
