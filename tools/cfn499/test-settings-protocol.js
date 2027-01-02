'use strict';
// Execute the production AS2 functions with memory-only ports. This is not AVM1/CS6 evidence.
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const cp=require('node:child_process'), assert=require('node:assert/strict');
const {createSource}=require('../player-stat-refresh/source');
const root=path.resolve(__dirname,'../..');
const baseline='035a76f1eab3644a5ba6d23597b2da831c4aff5d';
const savePath='scripts/类定义/org/flashNight/neur/Server/SaveManager.as';
const canonicalPath='scripts/类定义/org/flashNight/neur/Server/SettingsCanonical.as';
const schemaPath='scripts/类定义/org/flashNight/neur/Server/SettingsCanonicalSchema.as';
const source=createSource(root), schema={};
for(const match of source.read(schemaPath).text.matchAll(/public static var (\w+):(Number|String) = ([^;]+);/g))
    schema[match[1]]=JSON.parse(match[3]);
const canonical=source.methods(canonicalPath,['supportsLiveMetadata','isOpaque','isDigest','isValidSlot'],{SettingsCanonicalSchema:schema});
const clone=x=>x===undefined?undefined:JSON.parse(JSON.stringify(x));
const results=[];
function check(name,run){run();results.push(name);}
function metadata(){return {protocol:schema.PROTOCOL,canonicalSchema:schema.CANONICAL_SCHEMA,
    receiptSchema:schema.RECEIPT_SCHEMA,digestSchema:schema.DIGEST_SCHEMA,keySchema:schema.KEY_SCHEMA,
    contractFingerprint:schema.CONTRACT_FINGERPRINT,contextId:'ctx.fixture',saveOwnerId:'owner.fixture',
    authorityEpoch:'vm.fixture',originNamespaceDigest:'a'.repeat(64),slot:'cf7_agent_protocol',writeAdmission:'allowed'};}
const wirePath=savePath.replace('SaveManager.as','ArchiveCommitWire.as');
const wire=source.methods(wirePath,['hex','validBinding','validOperation','payload','outcome','checkShape','encodeSnapshot'],{
    XML:class XML{}, LiteJSON:class LiteJSON {stringifySafeCached(data){return JSON.stringify(data);}}
});
const managerSource=source.read(savePath).text;
const reasons=JSON.parse(managerSource.match(/var SAVE_REASON_IDS:Array\s*=\s*(\[[^\]]+\])/)[1]);
const bind=(slot,rev=1)=>({slot,rev,saveId:'1'.repeat(32),grant:'2'.repeat(32)});
function build(reader=source,old=false){
    const r={savePath:'cf7_agent_protocol',角色名:'fixture',等级:40,经验值:40000000,技能点数:123,存档系统:{},允许存档:true};
    const sent=[], notices=[];
    const server={isSocketConnected:true,sendTaskWithCallback(task,payload,unused,reply){
        assert.equal(task,'archive');sent.push({payload:clone(payload),reply});
    }};
    const transactions={current:()=>null,canCapture:tx=>tx==null};
    const g={_root:r,_settingsBootstrap:undefined,_settingsContextBootstraps:{},_settingsLegacyReadOnly:!old,
        _settingsAuthority:null,_settingsAuthorityNamespace:undefined,_rewardCandidate:null,
        SettingsCanonical:{...canonical,encode:sample=>sample.canonical},SettingsCanonicalSchema:schema,
        _active:null,_pending:null,_transfer:null,_reconnect:false,_exitHold:null,_exitPrompt:null,_requestSerial:0,_linkEpoch:1,
        _store:bind(r.savePath),_runtimeSaveLoaded:true,_runtimeSaveSource:'json',_dirtyGeneration:1,_busyCount:0,
        _queryCount:0,_reasonRegistry:null,SAVE_REASON_IDS:reasons,DEBOUNCE_MS:300,_lastReward:null,
        _protocol2Consumed:false,_bootstrapSnapshot:null,_jsonParser:JSON,ArchiveCommitWire:wire,
        now:10,getTimer:()=>g.now,ServerManager:{getInstance:()=>server},FrameBroadcaster:{pushUiState(){}},
        trace:message=>notices.push(message),KeyManager:{keyMigrationGeneration:()=>1,clearPendingKeySettingsMigration(){}},
        ReadRuntimeSettingsRaw:()=>({canonical:'fixed'}),getSettingsAuthority:()=>g._settingsAuthority,
        buildSnapshot:()=>({version:'3.0',level:r.等级}),SaveSnapshotSchema:{normalizeMaps(){}},
        validateMydata:snapshot=>snapshot?.version==='3.0',validateItemsForWrite:()=>true,hasPendingChanges:()=>!!r.存档系统.dirtyMark,
        canWriteCurrentRootState:()=>true,PlayerAssetTransaction:transactions,
        org:{flashNight:{gesh:{object:{PersistedSnapshot:{cloneData:clone}}},arki:{
            item:{PlayerAssetTransaction:transactions},pause:{PauseManager:{setRewardCommitPending(){}}}}}}};
    const names=['installSettingsAuthorityBootstrap','registerSettingsDestination','settingsProtocolV2','settingsWriteAllowed'];
    if(!old) names.push('beginSettingsAuthorityBootstrap','settingsAuthorityCurrent','captureSettingsAuthority',
        'saveReasonRegistry','isRegisteredSaveReason','storeReady','sameBinding','sameCapture','canBeginCheckpoint',
        'canBeginSettingsWrite','requestSave','dispatchPending','checkpoint','beginCheckpoint','freezeAttempt',
        'dispatch','receiveExchange','sendExchange','elapsed','onSaveFrame','finishAttempt','settleConfirmedSave',
        'beginRewardCommit','commitRewardCandidate','cancelRewardCommit','resolveRewardDomain','resolveRewardCommit',
        'replacePlayerContext','prepareNewCharacter','preload','loadAll','loadFromMydata');
    return {g,r,sent,notices,methods:reader.methods(savePath,names,g)};
}
function ready(f){
    const m=metadata();
    assert.equal(f.methods.installSettingsAuthorityBootstrap(m),true);
    f.g._settingsAuthorityNamespace=m.saveOwnerId+'|'+m.authorityEpoch;
    f.g._settingsAuthority={sameOwner:()=>true,contextId:()=>m.contextId,ownerId:()=>m.saveOwnerId,
        originDigest:()=>m.originNamespaceDigest,writeAdmission:()=> 'allowed',requiresSave:()=>false,
        capture:()=>true,installRecovery(){},projection:()=>({stateToken:'s',canonical:'fixed'}),
        stateToken:()=> 's',sample:x=>x,freezeReceipt:()=>null,confirmPacked(){}};
    assert.equal(f.methods.canBeginCheckpoint(),true);
}
function respond(f,index,status,patch={}){
    const {payload,reply}=f.sent[index];
    const ok=status==='confirmed';
    reply({...payload,task:'archive',success:ok,status,rev:ok?payload.baseRev+1:0,
        grant:'3'.repeat(32),digest:ok?'A'.repeat(64):'',error:ok?'':'not_published',...patch});
    f.methods.onSaveFrame();
}
const legacyRoot=fs.mkdtempSync(path.join(os.tmpdir(),'cfn499-old-'));
try{
    fs.mkdirSync(path.dirname(path.join(legacyRoot,savePath)),{recursive:true});
    fs.writeFileSync(path.join(legacyRoot,savePath),cp.execFileSync('git',['show',baseline+':'+savePath],{cwd:root,maxBuffer:2e6}));
    check('frozen_missing_metadata_reproduces_ordinary_write_bypass',()=>{
        const f=build(createSource(legacyRoot),true);
        assert.equal(f.methods.installSettingsAuthorityBootstrap(undefined),true);
        assert.equal(f.g._settingsLegacyReadOnly,true);
        assert.equal(f.methods.settingsWriteAllowed(),true);
    });
}finally{fs.rmSync(legacyRoot,{recursive:true,force:true});}
check('current_initial_and_missing_capabilities_are_fail_closed',()=>{
    const f=build();assert.equal(f.methods.settingsWriteAllowed(),false);
    assert.equal(f.methods.installSettingsAuthorityBootstrap(undefined),false);
    assert.equal(f.methods.settingsWriteAllowed(),false);
});
check('compatible_bootstrap_admits_only_exact_slot',()=>{
    const f=build();assert.equal(f.methods.installSettingsAuthorityBootstrap(metadata()),true);
    assert.equal(f.methods.settingsWriteAllowed(),true);f.r.savePath='other';
    assert.equal(f.methods.settingsWriteAllowed(),false);
});
for(const field of ['protocol','canonicalSchema','receiptSchema','digestSchema','keySchema','contractFingerprint']){
    check('missing_and_future_'+field+'_revoke_prior_admission',()=>{
        for(const bad of [undefined,99,'2']){
            const f=build();f.methods.installSettingsAuthorityBootstrap(metadata());
            const m=metadata();if(bad===undefined)delete m[field];else m[field]=bad;
            assert.equal(f.methods.installSettingsAuthorityBootstrap(m),false);
            assert.equal(f.methods.settingsWriteAllowed(),false);
        }
    });
}
check('missing_authority_denies_checkpoints_creation_load_and_admitted_transfer',()=>{
    const {g,r,methods:m,sent}=build(), before=JSON.stringify(r);
    assert.equal(m.canBeginCheckpoint(),false);
    assert.equal(m.canBeginSettingsWrite(),false);
    assert.equal(m.checkpoint('manual_save',{kind:'manual'}),'unavailable');
    assert.equal(m.beginRewardCommit('op.blocked',null,null),false);
    assert.equal(m.prepareNewCharacter({characterName:'未准入'}).error,'creation_not_admitted');
    g._transfer={admission:bind('other')};
    assert.equal(m.replacePlayerContext('other',{},null),false);
    g._transfer=null;
    g._store.rev=0;
    assert.equal(m.prepareNewCharacter({characterName:'未授权'}).error,'settings_recovery_required');
    g._store.rev=1;
    g._bootstrapSnapshot={version:'3.0'};
    assert.equal(m.loadAll(),false);assert.equal(m.loadFromMydata({},'fixture'),false);
    assert.equal(m.registerSettingsDestination(metadata(),'other'),false);
    assert.equal(JSON.stringify(r),before);
    m.preload();assert.equal(r._bootstrapFailed,'save_binding_required');
    assert.equal(g._protocol2Consumed,false);assert.equal(sent.length,0);
});
check('revoked_cart_request_stays_queued_until_readmission',()=>{
    const f=build(),{g,methods:m,sent}=f;
    m.requestSave('shop.cart_edit',true);
    m.onSaveFrame();
    assert.equal(sent.length,0);assert.equal(g._active,null);assert.equal(g._pending.immediate,true);
    ready(f);m.onSaveFrame();
    assert.equal(sent.length,1);assert.equal(sent[0].payload.op,'commit');
    respond(f,0,'not_committed');
    assert.equal(g._active,null);assert.equal(g._store.rev,1);assert.equal(g._pending,null);
});
check('a_contradictory_refusal_needs_an_exact_query_before_releasing_the_writer',()=>{
    const f=build();ready(f);
    const {g,methods:m,sent}=f;
    m.requestSave('shop.cart_edit',true);m.onSaveFrame();
    const original=sent[0].payload;
    respond(f,0,'not_committed',{rev:original.baseRev+1,digest:'B'.repeat(64)});
    assert.equal(g._active.phase,'unknown');assert.equal(g._store.rev,1);
    g.now+=1200;m.onSaveFrame();
    assert.equal(sent.length,2);assert.deepEqual(sent[1].payload,{...original,op:'query'});
    respond(f,1,'not_committed');
    assert.equal(g._active,null);assert.equal(g._store.rev,1);assert.equal(g._pending,null);
});
check('reconnection_preserves_pending_authority_and_revokes_writers',()=>{
    const f=build(), m=metadata();f.methods.installSettingsAuthorityBootstrap(m);
    const pending={sameOwner:()=>true,contextId:()=>m.contextId,ownerId:()=>m.saveOwnerId,
        originDigest:()=>m.originNamespaceDigest,writeAdmission:()=> 'blocked_by_operation'};
    f.g._settingsAuthority=pending;f.g._settingsAuthorityNamespace=m.saveOwnerId+'|'+m.authorityEpoch;
    assert.equal(f.methods.settingsWriteAllowed(),false);
    assert.equal(f.methods.installSettingsAuthorityBootstrap(m),true);
    assert.equal(f.methods.settingsWriteAllowed(),false);assert.equal(f.g._settingsAuthority,pending);
    f.methods.beginSettingsAuthorityBootstrap();assert.equal(f.methods.settingsWriteAllowed(),false);
    assert.equal(f.g._settingsAuthority,pending);
});
check('new_namespace_cannot_reuse_old_same_slot_authority',()=>{
    const f=build(), m=metadata();f.methods.installSettingsAuthorityBootstrap(m);
    f.g._settingsAuthority={sameOwner:()=>true,contextId:()=>m.contextId,ownerId:()=>m.saveOwnerId,
        originDigest:()=>m.originNamespaceDigest,writeAdmission:()=> 'allowed'};
    f.g._settingsAuthorityNamespace=m.saveOwnerId+'|'+m.authorityEpoch;
    assert.equal(f.methods.settingsWriteAllowed(),true);
    f.methods.installSettingsAuthorityBootstrap({...m,authorityEpoch:'vm.reconnected'});
    assert.equal(f.methods.settingsWriteAllowed(),false);
});
check('reward_revoked_after_begin_restores_before_exposure_without_observer',()=>{
    const f=build();ready(f);
    const {g,methods:m,sent}=f,events=[];
    assert.equal(m.beginRewardCommit('op.pending',committed=>{events.push(committed);return true;},{}),true);
    m.beginSettingsAuthorityBootstrap();
    assert.equal(m.commitRewardCandidate('op.pending','reward.stash_take',null,()=>events.push('done'),{}),'not_committed');
    assert.equal(m.resolveRewardCommit('op.pending'),'not_committed');assert.deepEqual(events,[false]);
    assert.equal(g._rewardCandidate,null);assert.equal(sent.length,0);
});
check('destinations_need_the_current_contract_and_origin',()=>{
    const f=build();f.methods.installSettingsAuthorityBootstrap(metadata());
    const dest={...metadata(),slot:'bookrun_fixture'};
    assert.equal(f.methods.registerSettingsDestination(dest,dest.slot),true);
    assert.equal(f.methods.registerSettingsDestination({...dest,originNamespaceDigest:'b'.repeat(64)},dest.slot),false);
    assert.equal(f.methods.registerSettingsDestination({...dest,canonicalSchema:1},dest.slot),false);
});
check('capture_revocation_prevents_dispatch_and_defers_negative_callback',()=>{
    const f=build();ready(f);
    const {g,methods:m,sent}=f,events=[];
    g.buildSnapshot=()=>{m.beginSettingsAuthorityBootstrap();return {version:'3.0'};};
    assert.equal(m.checkpoint('manual_save',{kind:'manual',done:status=>events.push(status)}),'pending');
    assert.equal(g._active.phase,'settling');assert.match(g._active.error,/capture_changed/);
    assert.equal(sent.length,0);assert.deepEqual(events,[]);
    m.onSaveFrame();m.onSaveFrame();
    assert.equal(sent.length,0);assert.deepEqual(events,['not_committed']);assert.equal(g._store.rev,1);
});
check('reward_capture_reentry_neither_publishes_nor_replays_the_candidate',()=>{
    const f=build();ready(f);
    const {g,methods:m,sent}=f,events=[];
    assert.equal(m.beginRewardCommit('op.cut',committed=>{events.push(['settle',committed,!!g._active]);return true;},{}),true);
    g._settingsAuthority.freezeReceipt=()=>{m.beginSettingsAuthorityBootstrap();return null;};
    assert.equal(m.commitRewardCandidate('op.cut','reward.stash_take',null,
        status=>events.push(['done',status,!!g._active]),{}),'pending');
    assert.equal(m.resolveRewardCommit('op.cut'),'pending');assert.equal(sent.length,0);
    assert.match(g._active.error,/capture_changed/);assert.deepEqual(events,[]);
    m.onSaveFrame();m.onSaveFrame();
    assert.equal(m.resolveRewardCommit('op.cut'),'not_committed');
    assert.deepEqual(events,[['settle',false,true],['done','not_committed',false]]);
    assert.equal(sent.length,0);assert.equal(g._store.rev,1);
});
check('unknown_reward_after_revocation_queries_the_same_bytes_and_settles_once',()=>{
    const f=build();ready(f);
    const {g,r,methods:m,sent}=f,events=[];
    assert.equal(m.beginRewardCommit('op.reward',ok=>{events.push(['settle',ok]);return true;},{}),true);
    assert.equal(m.commitRewardCandidate('op.reward','reward.stash_take',null,
        (status,proof)=>events.push(['done',status,proof.operationId]),{}),'pending');
    assert.equal(sent.length,1);
    const source=sent[0].payload;
    assert.equal(source.op,'commit');
    m.beginSettingsAuthorityBootstrap();
    respond(f,0,'confirmed',{saveId:'4'.repeat(32)});
    assert.equal(g._active.phase,'unknown');
    assert.equal(m.resolveRewardCommit('op.reward'),'pending');assert.deepEqual(events,[]);
    assert.equal(m.cancelRewardCommit('op.reward'),false);
    r.等级++;g.now+=1200;
    m.onSaveFrame();
    assert.equal(sent.length,2);assert.deepEqual(sent[1].payload,{...source,op:'query'});
    respond(f,1,'confirmed');respond(f,0,'not_committed');
    assert.equal(m.resolveRewardCommit('op.reward'),'committed');
    assert.deepEqual(events,[['settle',true],['done','confirmed','op.reward']]);
    assert.equal(g._store.rev,2);assert.equal(m.settingsWriteAllowed(),false);assert.equal(sent.length,2);
});
check('wrong_live_owner_cannot_settle_the_original_settings_attempt',()=>{
    const f=build();ready(f);
    const {g,r,methods:m,sent}=f,events=[],owner=r.存档系统;
    g._settingsAuthority.requiresSave=()=>true;
    assert.equal(m.checkpoint('manual_save',{kind:'manual'}),'busy');
    assert.equal(m.checkpoint('settings.apply',{kind:'settings'}),'invalid');
    const patch='{"settings":"fixture"}';
    assert.equal(m.checkpoint('settings.save',{kind:'settings',patch,operationId:'op.settings',
        done:(status,proof)=>events.push([status,proof.operationId])}),'pending');
    assert.equal(sent.length,1);assert.equal(sent[0].payload.patch,patch);
    r.存档系统={};respond(f,0,'confirmed');
    assert.equal(g._store.rev,1);assert.deepEqual(events,[]);
    r.存档系统=owner;m.onSaveFrame();
    assert.equal(g._store.rev,2);assert.deepEqual(events,[['confirmed','op.settings']]);
});
check('empty_or_malformed_identity_fields_cannot_obtain_admission',()=>{
    for(const patch of [
        {contextId:''},{saveOwnerId:''},{authorityEpoch:''},{slot:''},
        {contextId:'bad space'},{originNamespaceDigest:'not-a-digest'},{originNamespaceDigest:'A'.repeat(64)}
    ]){
        const f=build();f.methods.installSettingsAuthorityBootstrap(metadata());
        assert.equal(f.methods.installSettingsAuthorityBootstrap({...metadata(),...patch}),false);
        assert.equal(f.methods.settingsWriteAllowed(),false);
    }
});
check('revoked_bootstrap_does_not_consume_pending_role_or_restore_deleted_slot',()=>{
    const f=build();ready(f);
    const {g,r,methods:m,sent}=f;
    r._launcherSaveDecision='deleted';r._launcherSnapshot={version:'3.0'};r._launcherSnapshotSource='json';
    m.beginSettingsAuthorityBootstrap();m.preload();
    assert.equal(r._bootstrapFailed,'save_binding_required');assert.equal(g._protocol2Consumed,false);
    assert.equal(r._launcherSaveDecision,'deleted');assert.equal(r.mydata,undefined);
    assert.equal(m.installSettingsAuthorityBootstrap(metadata()),true);m.preload();
    assert.equal(r._bootstrapFailed,'invalid_role_snapshot');assert.equal(r.mydata,undefined);
    assert.equal(sent.length,0);
});
check('direct_physical_save_and_slot_delete_entrypoints_remain_retired',()=>{
    assert.doesNotMatch(managerSource,/\bfunction\s+(?:flushSO|getSO|_doSaveAll|deleteSlot|saveShopCart|saveShopPurchased)\s*\(/);
});
const evidence={schema:'cfn499.protocol-source.v1',baseline,passed:results.length,failed:0,results,
    boundary:'Production AS2 methods in Node, synthetic settings projection, role data and in-memory transport. No CS6 or Host persistence evidence.',
    sources:[...new Map(source.evidence.map(x=>[JSON.stringify(x),x])).values()]};
const out=process.argv.indexOf('--json');if(out>=0)fs.writeFileSync(path.resolve(process.argv[out+1]),JSON.stringify(evidence,null,2)+'\n');
console.log(JSON.stringify(out>=0?{passed:evidence.passed,failed:0,boundary:evidence.boundary}:evidence,null,2));
