'use strict';
// Executes production SaveManager function bodies with explicitly in-memory ports.
// This is not AVM1, real SOL durability, CS6 compilation, or Host integration evidence.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const cp = require('node:child_process');
const assert = require('node:assert/strict');
const {createSource} = require('../player-stat-refresh/source');
const root = path.resolve(__dirname, '../..');
const baseline = '9ea2a04af6b508eedc337e793954f28b1d137cc8';
const savePath = 'scripts/类定义/org/flashNight/neur/Server/SaveManager.as';
const schemaPath = 'scripts/类定义/org/flashNight/neur/Server/SaveSnapshotSchema.as';
const source = createSource(root);
const definitionSources = [];
function actorDefinition(relativePath) {
    const file=source.read(relativePath);
    definitionSources.push({path:relativePath,sha256:file.hash});
    return JSON.parse(file.text).actor;
}
const leeActor=actorDefinition('data/stages/books/lee-trial.json');
const cowboyActor=actorDefinition('data/stages/books/cowboy-test.json');
const results = [];
const noop = () => {};
const clone = x => JSON.parse(JSON.stringify(x));
function check(name, run) { try { run(); } catch(error) { error.message=name+': '+error.message; throw error; } results.push({name, status:'passed'}); }
// AVM1 Number(null/empty/whitespace) is NaN, unlike JavaScript.
function as2Number(value) {
    return value == null || typeof value === 'string' && value.trim() === '' ? NaN : Number(value);
}
function fixture(level = 40, xp = 40000000) {
    return {version:'3.0', lastSaved:'2026-12-19 08:00:00',
        0:['fixture','男',1000,level,xp,170,123,'无',1000*Number(level),0,[],0,[],''],
        1:Array(28).fill(null), 2:null, 3:0, 4:[[],0], 5:[], 6:null, 7:[0,0,0,0,0],
        inventory:{背包:[],装备栏:{},药剂栏:[],仓库:[],战备箱:[]},
        collection:{材料:{},情报:{}}, infrastructure:{}, others:{},
        tasks:{tasks_to_do:[],tasks_finished:{},task_chains_progress:{}},
        pets:{宠物信息:[[],[],[],[],[]],宠物领养限制:5},
        shop:{商城已购买物品:[],商城购物车:[]}, ext:{}};
}
function build(reader = source) {
    const counts = {resetContext:0, contextReset:0, writes:0, migrated:0, published:0};
    const r = {savePath:'cf7_agent_growth_source',gameworld:{},_saveExt:{},
        基础身价值:1000, 当前玩家总数:1, 存档系统:{}, 基建系统:{},
        UI系统:{防御性刷新等级经验:noop},技能表对象:{},
        根据等级得升级所需经验:l=>Math.floor(13*l*l*l*l+500),
        发布消息:noop, 更新主角被动技能:noop};
    const schema = source.methods(schemaPath,
        ['savedGrowthNumber','validateGrowthData','validate','normalizeLearnedSkillLevels',
         'normalizeTaskAndPetShapes','isEmptyOwnObject','repairEmptyArrayShape','repairPetsInfoShape','defaultPetsInfo'],
        {Array,Number:as2Number,isNaN,Math});
    const scene = {
        StageRunSession:{normalizeSaveData:()=>({changed:false}),resetForRestart:noop,restorePendingSettlement:()=>({success:true}),canNavigateAwayFromStage:()=>true},
        Cf6CheckpointService:{leave:noop},StageManager:{getInstance:()=>({clear:noop})},
        BookDefinition:{supports:()=>false},WastelandRecruitService:{isBook:()=>false},
        LeeTrialDefinition:{ready:()=>true,get:()=>({actor:leeActor})}
    };
    const org = {flashNight:{neur:{Server:{SaveSnapshotSchema:schema}},
        gesh:{object:{PersistedSnapshot:{clone,cloneData:clone}}},
        arki:{scene,unit:{PlayerStatRefreshCoordinator:{production:()=>({resetContext:()=>counts.resetContext++})}},
            skill:{SkillLoadoutService:{refreshFeaturePreferences:noop}},ui:{MeridianPanelService:{resetContext:noop}}}}};
    function Inventory(value) {this.toObject=()=>value;}
    const so = {data:{}};
    const globals = {Array,Number:as2Number,isNaN,Math,trace:noop,_root:r,org,
        _rewardCandidate:null,_saveInFlight:false,_settingsContextBootstraps:{},_prefetchGen:0,
        _protocol2Consumed:false,_skipPrefetch:true,_prefetchedData:undefined,
        _bootstrapSnapshot:undefined,_bootstrapSnapshotSource:undefined,_repairPending:false,
        _drugLoadoutMigrationSlot:undefined,_rewardInboxSchemaRejected:false,_drugLoadoutSchemaRejected:false,
        _drugLoadoutMigrationPending:false,_rewardInboxMigrationPending:false,_settingsMigrationPending:false,
        _dirtyMark:false,LATEST_VERSION:'3.0',SAVE_KEY:'test',
        ServerManager:{getInstance:()=>({isSocketConnected:false,sendServerMessage:noop})},
        Cf6SoldierLootRules:{acceptSaveRead:()=>true,prepareLegacyReplacement:()=>true},
        WeatherSystem:{getInstance:()=>({restoreClockTime:noop,exportClockExt:()=>null})},
        ItemObtainIndex:{getInstance:()=>({loadFromSave:noop,exportToSave:()=>({})})},
        DrugSlotAffinityService:{normalizeSavedFeature:feature=>({ok:true,feature:feature||{version:3}})},
        RewardInboxService:{resetSession:noop,normalizeSaveData:()=>({ok:true,changed:false})},
        DrugInputService:{resetSession:noop},KeyManager:{clearPendingKeySettingsMigration:noop},
        ArrayInventory:Inventory,EquipmentInventory:Inventory,DrugInventory:Inventory,
        DictCollection:Inventory,InformationCollection:Inventory,
        PlayerAssetTransaction:{current:()=>null},settingsWriteAllowed:()=>true,settingsProtocolV2:()=>false,
        savePhysicalStats:()=>({packGameState:0}),packSettings:()=>({}),packTimestamp:()=>fixture().lastSaved,
        normalizeCompanionData:noop,SaveSnapshotSchema:schema,
        normalizeDrugLoadoutSchema:()=>({ok:true,changed:false}),rebindKillStatsExtensions:noop,
        persistedDrugKeyValidator:()=>noop,applySettings:noop,clearPrefetch:noop,
        markRuntimeSaveLoaded:()=>counts.published++,
        sanitizeSlot:slot=>slot,resetPerCharacterMemory:()=>{counts.contextReset++;r._saveExt={};},
        getSO:()=>so,migrate:()=>{counts.migrated++;return true;},syncTopLevelFromMydata:noop,
        flushSO:()=>{counts.writes++;return true;},runC4LateScanIfApplicable:noop};
    const methods = reader.methods(savePath,
        ['validateMydata','_applyCore','loadFromMydata','unpackGameState','packGameState','replacePlayerContext','loadAll','preload','applyRepairResolved','isRepairPending',
        'migrate','convert_2_7_to_3_0','buildMigratedTaskChainsProgress','ensureLegacyMainlineInTasks'],globals);
    // Execute the real 2.6 dispatch; unrelated inventory/material mutation has no character ownership.
    r.存档系统.convert_tiers=noop;r.存档系统.convert_material_info=noop;
    r.存档系统.convert_2_6=source.fn('scripts/通信/通信_lsy_存档迁移.as','_root.存档系统.convert_2_6 =',{_root:r});
    return {r,methods,counts,so,schema};
}

// Negative control: the exact frozen production unpack, not a reimplemented clamp.
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'cfn488-save-baseline-'));
let negative;
try {
    fs.mkdirSync(path.dirname(path.join(temporary,savePath)),{recursive:true});
    fs.writeFileSync(path.join(temporary,savePath),cp.execFileSync('git',['show',baseline+':'+savePath],{cwd:root,maxBuffer:1024*1024}));
    const oldSource = createSource(temporary);
    const f = build(oldSource);
    assert.equal(f.methods.unpackGameState(fixture()),true);
    assert.equal(f.r.经验值,33280500);
    negative={baseline,level:40,inputXp:40000000,outputXp:f.r.经验值,lostXp:40000000-f.r.经验值,
        function:oldSource.evidence.find(x=>x.marker==='function unpackGameState(')};
    check('frozen_read_path_detects_6719500_loss',()=>assert.equal(negative.lostXp,6719500));
    const invalid = fixture(40,Infinity);
    f.r.等级=7;f.r.经验值=999;const resets=f.counts.resetContext;
    assert.equal(f.methods.unpackGameState(invalid),true);
    assert.notEqual(f.r.等级,7);assert.equal(f.counts.resetContext,resets+1);
    check('frozen_reader_accepts_infinity_and_mutates_context',()=>assert.equal(f.r.经验值,33280500));
} finally {fs.rmSync(temporary,{recursive:true,force:true});}

for (const [label,level,xp] of [
    ['zero_new',1,0],['actual_lee_zero',leeActor.level,0],['actual_cowboy_zero',cowboyActor.level,0],
    ['synthetic_level30_zero',30,0],['synthetic_cap60_zero',60,0],['below_current',40,500],
    ['threshold_minus_one',40,33280499],['threshold_exact',40,33280500],['threshold_plus_one',40,33280501],
    ['several_levels',40,40000000],['cap60',60,200000000],['cap100',100,2000000000],
    ['safe_max',40,9007199254740991],['legacy_numeric_strings','40','40000000'],['uncapped_saved_level',101,0]
]) check('read_pack_repeat_'+label,()=>{
    const f=build(),data=fixture(level,xp),before=JSON.stringify(data),numericXp=Number(xp),numericLevel=Number(level);
    assert.equal(f.methods.loadFromMydata(data,'source-fixture'),true);
    for(let i=0;i<4;i++) {
        assert.deepEqual([f.r.等级,f.r.经验值,f.r.技能点数,f.r.身价],[numericLevel,numericXp,123,numericLevel*1000]);
        const packed=f.methods.packGameState();
        assert.deepEqual(Array.from(packed[0]).slice(3,5),[numericLevel,numericXp]);
        assert.equal(f.methods.loadFromMydata(clone(packed),'restart-fixture'),true);
    }
    assert.equal(JSON.stringify(data[0]),JSON.stringify(JSON.parse(before)[0]));
    assert.equal(f.counts.writes,0);
});
for(const [field,index] of [['xp',4],['sp',6],['worth',8]])
for (const [label,value] of [
    ['undefined',undefined],['null',null],['nan',NaN],['infinity',Infinity],['negative_infinity',-Infinity],
    ['negative',-1],['fraction',1.5],['beyond_safe',9007199254740992],['bool',true],
    ['object',{}],['array',[]],['empty',''],['whitespace','  '],
    ['control_whitespace',' \t\r\n'],['unicode_whitespace','\u3000'],['text','broken']
].filter(([label])=>field!=='worth' || label!=='beyond_safe')) for(const entry of ['unpackGameState','loadFromMydata','replacePlayerContext','loadAll','preload'])
    check('invalid_'+field+'_'+entry+'_'+label,()=>{
        const f=build(),data=fixture(),prior={sentinel:'old snapshot'};data[0][index]=value;
        if(entry==='preload'||entry==='loadAll') data.version='2.7';
        const originalVersion=data.version;
        Object.assign(f.r,{mydata:prior,等级:7,经验值:777,技能点数:13,身价:7000});
        f.so.data.test=data;const originalSlot=f.r.savePath;
        let result;
        if(entry==='replacePlayerContext') result=f.methods[entry]('cf7_agent_rejected',data,null);
        else if(entry==='preload'||entry==='loadAll') result=f.methods[entry]();
        else result=f.methods[entry](data,'invalid-source');
        if(entry!=='preload') assert.equal(result,false);
        assert.equal(f.r.mydata,prior);assert.equal(f.r.savePath,originalSlot);
        assert.deepEqual([f.r.等级,f.r.经验值,f.r.技能点数,f.r.身价],[7,777,13,7000]);
        assert.deepEqual([f.counts.resetContext,f.counts.contextReset,f.counts.migrated,f.counts.writes],[0,0,0,0]);
        assert.equal(data[0][index],value);assert.equal(data.version,originalVersion);
    });
for(const [label,points,worth] of [['zero',0,0],['independent',5000000,1],
    ['safe_sp_max',9007199254740991,9007199254740992],['numeric_strings','5000','123456'],
    ['large_derived_worth',17,9007199254740991*1000]]) check('independent_sp_and_worth_'+label,()=>{
    const f=build(),data=fixture(35,0);data[0][6]=points;data[0][8]=worth;
    assert(f.methods.loadFromMydata(data,'independent-growth'));
    assert.deepEqual([f.r.等级,f.r.经验值,f.r.技能点数,f.r.身价],[35,0,Number(points),Number(worth)]);
    const packed=f.methods.packGameState();assert.equal(packed[0][6],Number(points));
    // Existing pack rederives worth; admission does not invent a stored-worth equality constraint.
    assert.equal(packed[0][8],35000);assert(f.methods.loadFromMydata(clone(packed)));assert.equal(f.r.技能点数,Number(points));
});
check('safe_level_with_large_derived_worth_roundtrips',()=>{
    const f=build(),data=fixture(9007199254740991,0);const worth=data[0][8];
    assert(f.methods.loadFromMydata(data));assert.equal(f.r.经验值,0);
    const packed=f.methods.packGameState();assert.equal(packed[0][8],worth);assert(f.methods.loadFromMydata(clone(packed)));
});
check('growth_tuple_requires_all_four_slots',()=>{const f=build();assert.equal(f.schema.validateGrowthData(fixture()[0].slice(0,8)),false);});
check('schema_rejects_blank_strings_without_avm1_number_shim',()=>{
    const portable=source.methods(schemaPath,['savedGrowthNumber','validateGrowthData'],{Array,Number,isNaN,Math,parseFloat});
    for(const value of ['', '  ', '\t\r\n', '\u3000']) {
        const data=fixture();data[0][4]=value;assert.equal(portable.validateGrowthData(data[0]),false);
    }
    for(const value of ['0', ' 40000000 ', '4e7']) {
        const data=fixture();data[0][4]=value;assert.equal(portable.validateGrowthData(data[0]),true);
    }
});
for(const index of [4,6,8]) for(const src of ['sol','json_shadow']) for(const value of [Infinity,-1,'broken'])
    check('launcher_snapshot_preload_preserves_context_'+index+'_'+src+'_'+value,()=>{
        const f=build(),data=fixture(),prior={sentinel:'old snapshot'};data[0][index]=value;
        Object.assign(f.r,{mydata:prior,等级:7,经验值:777,技能点数:13,身价:7000,
            _launcherSaveDecision:'snapshot',_launcherSnapshot:data,_launcherSnapshotSource:src});
        f.so.data.test=data;
        f.methods.preload();assert.equal(f.r.mydata,prior);
        assert.equal(f.methods.loadAll(),false);assert.equal(f.r.mydata,prior);
        assert.deepEqual([f.r.等级,f.r.经验值,f.r.技能点数,f.r.身价],[7,777,13,7000]);
        assert.deepEqual([f.counts.resetContext,f.counts.contextReset,f.counts.writes],[0,0,0]);
        if(src==='json_shadow') assert.equal(f.r._saveRestoreError,true);
    });
for(const index of [4,6,8]) for(const value of [Infinity,-1,'broken',40000000])
    check('forced_repair_preserves_growth_admission_'+index+'_'+value,()=>{
        const f=build(),data=fixture(),prior={sentinel:'old snapshot'};data[0][index]=value;
        Object.assign(f.r,{mydata:prior,_launcherSaveDecision:'repairable',_launcherSnapshot:data,_launcherSnapshotSource:'sol'});
        f.methods.preload();assert.equal(f.r.mydata,prior);assert.equal(f.methods.isRepairPending(),true);
        f.methods.applyRepairResolved({success:true,forced:true});
        if(value===40000000) {assert.equal(f.r.mydata,data);assert.equal(f.methods.isRepairPending(),false);}
        else {assert.equal(f.r.mydata,prior);assert.equal(f.methods.isRepairPending(),true);}
        assert.deepEqual([f.counts.resetContext,f.counts.contextReset,f.counts.writes],[0,0,0]);
    });
for(const value of [undefined,null,NaN,Infinity,-1,0,1.5,9007199254740992,true,{},''])
    check('invalid_level_'+String(value),()=>{const f=build(),data=fixture();data[0][3]=value;assert.equal(f.methods.unpackGameState(data),false);assert.equal(f.counts.resetContext,0);});
check('temporary_actor_and_origin_restore_are_isolated',()=>{
    const f=build(),origin=fixture(),before=JSON.stringify(origin);
    assert(f.methods.replacePlayerContext('cf7_agent_origin',origin,null));
    assert.equal(f.r.经验值,40000000);
    const run={bookId:'lee-trial',slot:'bookrun_growth_fixture',originSlot:'cf7_agent_origin'};
    assert(f.methods.replacePlayerContext(run.slot,null,run));
    assert.deepEqual([f.r.等级,f.r.经验值,f.r.技能点数],[leeActor.level,0,0]);
    const temporarySnapshot=clone(f.methods.packGameState());
    f.r.经验值=9999999;
    assert(f.methods.replacePlayerContext('cf7_agent_origin',origin,null));
    assert.deepEqual([f.r.等级,f.r.经验值,f.r.技能点数],[40,40000000,123]);
    assert.equal(JSON.stringify(origin[0]),JSON.stringify(JSON.parse(before)[0]));
    assert.equal(temporarySnapshot[0][4],0);
    assert.equal(f.counts.writes,0);
});
for(const version of [undefined,'2.6','2.7']) for(const [level,xp] of [[40,40000000],[30,0]])
    check('legacy_migration_'+String(version)+'_'+xp,()=>{
        const f=build(),data=fixture(level,xp),before=JSON.stringify(data[0]);data.version=version;
        assert.equal(f.methods.migrate(data,{}),true);assert.equal(data.version,'3.0');
        assert.equal(JSON.stringify(data[0]),before);assert(f.methods.loadFromMydata(data,'migrated'));
        assert.deepEqual([f.r.等级,f.r.经验值,f.r.技能点数],[level,xp,123]);
        assert.equal(f.counts.writes,0);
    });
// The schema's format gate remains before all payload/character mutation.
check('old_version_requires_existing_migration',()=>{const f=build(),d=fixture();d.version='2.7';assert.equal(f.methods.loadFromMydata(d),false);assert.equal(f.counts.resetContext,0);});
check('default_shape_rejections_remain',()=>{const f=build(),d=fixture();delete d.inventory;assert.equal(f.methods.loadFromMydata(d),false);assert.equal(f.counts.resetContext,0);});
const evidence={schema:'cfn488.save-conservation.v1',baseline,
    boundary:'Exact AS2 production function extraction executed in Node; memory ports. No AVM1, real SOL/Host, migration I/O, or native compilation claim.',
    negativeControl:negative,passed:results.length,failed:0,definitionSources,
    sources:[...new Map(source.evidence.map(x=>[x.path+'|'+x.marker,x])).values()],results};
const jsonIndex=process.argv.indexOf('--json');
if(jsonIndex!==-1) fs.writeFileSync(path.resolve(process.argv[jsonIndex+1]),JSON.stringify(evidence,null,2)+'\n');
process.stdout.write(JSON.stringify(evidence,null,2)+'\n');
