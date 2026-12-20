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
function build(reader=source,old=false){
    const r={savePath:'cf7_agent_protocol',角色名:'fixture',等级:40,经验值:40000000,技能点数:123,存档系统:{}};
    const g={_root:r,_settingsBootstrap:undefined,_settingsContextBootstraps:{},_settingsLegacyReadOnly:old?false:true,
        _settingsAuthority:null,_settingsAuthorityNamespace:undefined,_rewardCandidate:null,
        _saveInFlight:false,SettingsCanonical:canonical,SettingsCanonicalSchema:schema,
        logRewardCommit(){},boundedLogText:x=>String(x),
        org:{flashNight:{gesh:{object:{PersistedSnapshot:{cloneData:clone}}}}}};
    const names=['installSettingsAuthorityBootstrap','registerSettingsDestination','settingsProtocolV2','settingsWriteAllowed'];
    if(!old)names.push('beginSettingsAuthorityBootstrap','settingsAuthorityCurrent','flushSO','_doSaveAll',
        'beginRewardCommit','deleteSlot','newCharacter','replacePlayerContext','prepareNewCharacter','preload',
        'loadAll','loadFromMydata','resolveRewardCommit','saveShopCart','saveShopPurchased');
    const methods=reader.methods(savePath,names,g);
    return {g,r,methods};
}
function ready(f){
    f.methods.installSettingsAuthorityBootstrap(metadata());
    Object.assign(f.r,{允许存档:true,task_chains_progress:{主线:1}});
    const so={data:{preserved:'original'},flush(){throw Error('unexpected physical write');}};
    Object.assign(f.g,{SAVE_KEY:JSON.parse(source.read(savePath).text.match(/public static var SAVE_KEY:String = ("[^"]+")/)[1]),
        getTimer:()=>0,savePhysicalStats:()=>({doSaveAll:0}),
        saveApiStats:()=>({fullOrigin:{fullFromDurable:0}}),
        ServerManager:{getInstance:()=>({sendServerMessage(){}})},FrameBroadcaster:{pushUiState(){}},
        canWriteCurrentRootState:()=>true,getSO:()=>so,getSettingsAuthority:()=>null,
        _settingsPackedProjection:null,_settingsPackedReceipt:null,_settingsFlushAttempt:null,
        _fullSaveSerial:0,_dirtyGeneration:1,_rewardTiming:{},packGameState:()=>[{}]});
    f.g.org.flashNight.neur={Server:{SaveSnapshotSchema:{validateGrowthData:()=>true}}};
    return so;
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
check('ordinary_save_reward_create_delete_load_and_switch_have_no_early_effect',()=>{
    const f=build(), before=JSON.stringify(f.r);
    assert.equal(f.methods._doSaveAll('durable'),false);
    assert.equal(f.methods.beginRewardCommit('op.blocked',null,null),false);
    assert.equal(f.methods.deleteSlot(),false);assert.equal(f.methods.newCharacter(),false);
    assert.equal(f.methods.replacePlayerContext('other',{},null),false);
    assert.equal(f.methods.prepareNewCharacter(null,'new_character').success,false);
    assert.equal(f.methods.loadAll(),false);assert.equal(f.methods.loadFromMydata({},'fixture'),false);
    assert.equal(f.methods.registerSettingsDestination(metadata(),'other'),false);
    assert.equal(JSON.stringify(f.r),before);
    f.methods.preload();assert.equal(f.r._bootstrapFailed,'protocol_mismatch');
});
check('physical_flush_gate_rejects_without_touching_SO_or_statistics',()=>{
    const f=build();let flushes=0;
    assert.equal(f.methods.flushSO({flush(){flushes++;return true;}},'full'),false);
    assert.equal(flushes,0);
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
check('pending_reward_retry_cannot_reinstall_or_flush_after_capability_revocation',()=>{
    const f=build(), c={operationId:'op.pending',phase:'pending',owner:f.r.存档系统,
        savePath:f.r.savePath,role:f.r.角色名,after:{xp:40000000},so:{data:{xp:40000000}}};
    f.g._rewardCandidate=c;const before=JSON.stringify(c.so.data);
    assert.equal(f.methods.resolveRewardCommit(c.operationId),'pending');
    assert.equal(f.g._rewardCandidate,c);assert.equal(JSON.stringify(c.so.data),before);
});
check('destinations_need_the_current_contract_and_origin',()=>{
    const f=build();f.methods.installSettingsAuthorityBootstrap(metadata());
    const dest={...metadata(),slot:'bookrun_fixture'};
    assert.equal(f.methods.registerSettingsDestination(dest,dest.slot),true);
    assert.equal(f.methods.registerSettingsDestination({...dest,originNamespaceDigest:'b'.repeat(64)},dest.slot),false);
    assert.equal(f.methods.registerSettingsDestination({...dest,canonicalSchema:1},dest.slot),false);
});
check('pack_reentry_revokes_before_first_SO_mutation',()=>{
    const f=build(),so=ready(f),before=JSON.stringify(so.data);
    f.g.packGameState=()=>{f.methods.beginSettingsAuthorityBootstrap();return [{}];};
    assert.equal(f.methods._doSaveAll('durable'),false);
    assert.equal(JSON.stringify(so.data),before);
});
check('reward_prepare_clone_reentry_does_not_create_or_expose_operation',()=>{
    const f=build(),so=ready(f),before=JSON.stringify(so.data);
    f.g.org.flashNight.gesh.object.PersistedSnapshot.cloneData=x=>{
        f.methods.beginSettingsAuthorityBootstrap();return clone(x);};
    assert.equal(f.methods.beginRewardCommit('op.before',null,null),false);
    assert.equal(f.g._rewardCandidate,null);assert.equal(f.g._saveInFlight,false);
    assert.equal(JSON.stringify(so.data),before);
});
check('reward_exposure_hook_revocation_keeps_unexposed_candidate',()=>{
    const f=build(),so=ready(f),before=JSON.stringify(so.data);
    const candidate={so,owner:f.r.存档系统,savePath:f.r.savePath,role:f.r.角色名,
        before:clone(so.data),after:null,exposed:false};
    f.g._rewardCandidate=candidate;
    f.g._beforeRewardExposureHookForTests=()=>f.methods.beginSettingsAuthorityBootstrap();
    assert.equal(f.methods._doSaveAll('durable'),false);
    assert.equal(candidate.after,null);assert.equal(candidate.exposed,false);
    assert.equal(JSON.stringify(so.data),before);
});
check('reward_retry_clone_reentry_preserves_pending_without_SO_mutation',()=>{
    const f=build(),so=ready(f),before=JSON.stringify(so.data);
    const candidate={so,owner:f.r.存档系统,savePath:f.r.savePath,role:f.r.角色名,
        operationId:'op.pending',phase:'pending',after:{xp:40000000}};
    f.g._rewardCandidate=candidate;
    f.g.org.flashNight.gesh.object.PersistedSnapshot.cloneData=x=>{
        f.methods.beginSettingsAuthorityBootstrap();return clone(x);};
    assert.equal(f.methods.resolveRewardCommit(candidate.operationId),'pending');
    assert.equal(f.g._rewardCandidate,candidate);assert.equal(JSON.stringify(so.data),before);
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
check('getSO_reentry_revocation_blocks_clear_and_shop_memory_mutations',()=>{
    for(const kind of ['deleteSlot','preloadDeleted','saveShopCart','saveShopPurchased']){
        const f=build(),so=ready(f),before=JSON.stringify(so.data);
        let clears=0;
        so.clear=()=>{clears++;so.data={};};
        f.g.Cf6SoldierLootRules={prepareLegacyReplacement:()=>true};
        f.g.clearPrefetch=()=>{};
        f.g.ensureShopNode=d=>{if(!d[f.g.SAVE_KEY])d[f.g.SAVE_KEY]={};if(!d[f.g.SAVE_KEY].shop)d[f.g.SAVE_KEY].shop={};};
        f.g.getSO=()=>{f.methods.beginSettingsAuthorityBootstrap();return so;};
        if(kind==='deleteSlot'){
            assert.equal(f.methods.deleteSlot(),false);
        }else if(kind==='preloadDeleted'){
            f.g._protocol2Consumed=false;
            f.g._drugLoadoutMigrationSlot=f.r.savePath;
            f.r._launcherSaveDecision='deleted';
            f.methods.preload();
            assert.equal(f.r._bootstrapFailed,'protocol_mismatch');
        }else if(kind==='saveShopCart'){
            f.r.商城购物车=['item1'];
            f.methods.saveShopCart();
        }else{
            f.r.商城已购买物品=['item2'];
            f.methods.saveShopPurchased();
        }
        assert.equal(clears,0,kind+' must not clear SO after revocation');
        assert.equal(JSON.stringify(so.data),before,kind+' must not mutate SO data after revocation');
    }
});
const evidence={schema:'cfn499.protocol-source.v1',baseline,passed:results.length,failed:0,results,
    boundary:'Actual production AS2 functions executed by Node; no AVM1, physical SOL or CS6 claim.',
    sources:[...new Map(source.evidence.map(x=>[JSON.stringify(x),x])).values()]};
const out=process.argv.indexOf('--json');if(out>=0)fs.writeFileSync(path.resolve(process.argv[out+1]),JSON.stringify(evidence,null,2)+'\n');
console.log(JSON.stringify(out>=0?{passed:evidence.passed,failed:0,boundary:evidence.boundary}:evidence,null,2));
