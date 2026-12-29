'use strict';
// #535 persistent regression entry. Executes production AS2 method bodies after
// type/modifier erasure, with explicit non-AVM1 collaborators. This is NOT an AVM1
// emulator, a Flash build, a garbage-collection test, or a native performance test.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const cp = require('node:child_process');
const crypto = require('node:crypto');

const argv = process.argv.slice(2);
function option(name, fallback) {
  const i = argv.indexOf(name);
  if (i < 0) return fallback;
  if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error('Missing ' + name + ' value');
  return argv[i + 1];
}
const repo = path.resolve(option('--repo', path.join(__dirname, '..')));
const out = option('--out', null);
const baselineRef = option('--baseline-ref', '7ff12665d100a0a0f0a22fef9f8e30035bba9071');
const stage = option('--stage', 'all');
// #541 retired the production wrapper. The default candidate needs no historical
// object; an explicitly requested comparator reads the wrapper only from Git.
const historicalSalvoRef = option('--historical-salvo-ref', null);
const releaseRoute = historicalSalvoRef ? 'historical salvo comparator' : 'formal unwrapped release';
const releaseVariant = historicalSalvoRef ? 'candidate-with-historical-wrapper' : 'candidate';
if(!['all','baseline','minimal','candidate'].includes(stage))throw new Error('Unknown --stage: '+stage);
const {loadStaticClass, eraseTypes, functionBody} = require(path.join(repo, 'tools/cf6-soldier-assets/offline/as2-source'));
const {loadClass} = require(path.join(repo,'tools/fire-cadence/timer-source'));
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'cfn535-source-'));
const sourcePaths = {
  turret:'scripts/类定义/CfxAncientTurretPatch.as',
  input:'scripts/类定义/org/flashNight/arki/unit/Action/Skill/WeaponSkillInputService.as',
  intent:'scripts/类定义/org/flashNight/arki/unit/Action/Input/UnitActionIntentService.as',
  resource:'scripts/类定义/org/flashNight/arki/skill/SkillResourceService.as',
  number:'scripts/类定义/org/flashNight/arki/unit/Action/Regeneration/ResourceNumber.as',
  cooldown:'scripts/类定义/org/flashNight/arki/unit/Action/Skill/ManualCooldownService.as',
  combatLoad:'scripts/类定义/org/flashNight/arki/unit/CombatLoad.as',
  unitUtil:'scripts/类定义/org/flashNight/arki/unit/UnitUtil.as',
  template:'scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as',
  context:'scripts/类定义/org/flashNight/arki/unit/Action/Skill/ContextControlService.as',
  salvo:'scripts/类定义/CfxSalvoPatch.as',
  ancientBoot:'scripts/类定义/CfxAncientBoot.as',
  d12:'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/D12BastionController.as',
  eventComponent:'scripts/类定义/org/flashNight/arki/component/Buff/Component/EventListenerComponent.as',
  gauntlet:'scripts/逻辑/装备函数/剑圣手甲.as',
  chest:'scripts/逻辑/装备函数/剑圣胸甲.as',
  shoes:'scripts/逻辑/装备函数/剑圣装甲鞋.as',
  unified61:'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Initializer/UnifiedType61Runtime.as',
  hud:'scripts/类定义/org/flashNight/arki/hud/PlayerHudService.as',
  gunBinding:'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/GunLifecycleBinding.as',
  dressup:'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Initializer/DressupInitializer.as',
  ammo:'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/WeaponAmmoRuntime.as',
  reloader:'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/ReloadManager.as',
};
const manifests = {}, cases = [], observations = {};
const cache = new Map(), activeMutations = new Map();
function readSource(key, revision) {
  const filename = sourcePaths[key] || key;
  if (!revision && activeMutations.has(filename)) return activeMutations.get(filename);
  const cacheKey = (revision || 'candidate') + ':' + filename;
  if (cache.has(cacheKey)) return cache.get(cacheKey);
  const bytes = revision ? cp.execFileSync('git', ['show', revision + ':' + filename], {cwd:repo,maxBuffer:32*1024*1024})
    : fs.readFileSync(path.join(repo, filename));
  manifests[cacheKey] = {path:filename, source:revision || 'working-tree', bytes:bytes.length,
    sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
  const text = bytes.toString('utf8'); cache.set(cacheKey,text); return text;
}
function replaceExactlyOnce(source,before,after) {
  const index=source.indexOf(before);
  if(index<0 || source.indexOf(before,index+before.length)>=0)throw new Error('Mutation anchor must occur exactly once: '+before);
  return source.slice(0,index)+after+source.slice(index+before.length);
}
function withSourceMutation(key,id,mutate,fn) {
  const filename=sourcePaths[key],original=readSource(key,null),changed=mutate(original);
  if(changed===original)throw new Error('Mutation changed no source: '+id);
  manifests['mutation:'+id]={path:filename,source:'INTENTIONAL_TEMPORARY_MUTATION_NOT_PRODUCTION',
    originalSha256:crypto.createHash('sha256').update(original).digest('hex'),
    mutatedSha256:crypto.createHash('sha256').update(changed).digest('hex')};
  activeMutations.set(filename,changed);
  try{return fn();}finally{activeMutations.delete(filename);}
}
function sourceClass(context, key, className, revision) {
  // The patch's legacy class omits explicit access modifiers. Adding public to
  // the declaration for the existing extractor changes no executable body.
  const source = readSource(key,revision).replace(/^(\s*)static\s+(function|var)\b/gm,'$1public static $2');
  const tempPath = path.join(temporary,(revision || 'candidate') + '-' + className + '.as');
  fs.writeFileSync(tempPath,source);
  return loadStaticClass(context,tempPath,className,['Error','LiteJSON','PlayerHudBuffProjection']);
}
function extractCallable(context,key,pattern,name,revision) {
  const source=readSource(key,revision),match=pattern.exec(source);
  if(!match)throw new Error('Missing source callable '+name+' in '+sourcePaths[key]);
  const normalized=name+'=function('+source.slice(match.index+match[0].length);
  vm.runInContext(name+'='+eraseTypes(functionBody(normalized,name),['Error','IBuff','EventListenerComponent']),context,
    {filename:sourcePaths[key]+':'+name});
  return context[name];
}

// Architecture A comparator: an isolated, token-safe singleton AS2 source body.
// It is deliberately a strong local alternative: no stale snapshot, no ref-token
// ABA, no query pruning, and no descriptor reuse. It rejects a second concurrent
// control instead of providing B's bounded priority collection. This is a design
// experiment, not production code and not the independent external-state oracle.
const MINIMAL_LOCAL_SOURCE = `class MinimalLocalContext {
    public static function register(unit:Object, owner:Object, mode:String, priority:Number,
            selection:Object, isValid:Function, canExecuteCallback:Function, executeCallback:Function):Object {
        if (!unit || !owner || !mode || !selection || selection.isContextControl === true
                || !isFinite(priority) || typeof isValid != "function"
                || typeof canExecuteCallback != "function" || typeof executeCallback != "function") return null;
        if (unit.__localContext != null && unit.__localContext.active === true) return null;
        var token:Object = {active:true,unit:unit,owner:owner,mode:mode,priority:priority,
            version:unit.version,dispatcher:unit.dispatcher,selection:selection,isValid:isValid,
            canExecuteCallback:canExecuteCallback,executeCallback:executeCallback};
        selection.isContextControl = true;
        selection.contextToken = token;
        unit.__localContext = token;
        return token;
    }
    public static function revoke(token:Object):Boolean {
        if (token == null || token.active !== true) return false;
        token.active = false;
        if (token.unit.__localContext === token) delete token.unit.__localContext;
        if (token.selection.contextToken === token) token.selection.contextToken = null;
        token.unit = token.owner = token.selection = null;
        token.isValid = token.canExecuteCallback = token.executeCallback = null;
        return true;
    }
    public static function resolve(unit:Object, mode:String):Object {
        if (!unit) return null;
        if (!mode) mode = unit.攻击模式 ? unit.攻击模式 : _root.攻击模式;
        if (!mode) return null;
        var token:Object = unit.__localContext;
        if (token != null && token.active === true && token.mode === mode
                && token.unit === unit && token.version === unit.version && token.dispatcher === unit.dispatcher
                && token.selection.contextToken === token && token.isValid(unit, token.owner, token)) return token.selection;
        return unit.主动战技[mode];
    }
    public static function isCurrent(unit:Object, selection:Object, mode:String):Boolean {
        var actualMode:String = unit.攻击模式 ? unit.攻击模式 : _root.攻击模式;
        return selection != null && actualMode === mode && resolve(unit,mode) === selection;
    }
    public static function canExecute(unit:Object, selection:Object, mode:String):Boolean {
        if (!unit || !selection || selection.isContextControl !== true || !isCurrent(unit,selection,mode)) return false;
        if (_root.gameworld.__combatAdmitted === false || _root.暂停 || !(unit.hp > 0) || HuofengInput.locked(unit)) return false;
        var input:Object = _root.GameInput;
        if (input.passiveActive === true && unit._name === _root.控制目标
                && (!input.isInputAdmitted() || !input.isCurrentActor(unit))) return false;
        var token:Object = selection.contextToken;
        return token != null && token.canExecuteCallback(unit,token.owner,token) === true;
    }
    public static function execute(unit:Object, selection:Object, mode:String):Boolean {
        if (!canExecute(unit,selection,mode) || !isCurrent(unit,selection,mode)) return false;
        var token:Object = selection.contextToken;
        return token.executeCallback(unit,token.owner,token) === true;
    }
}`;
function minimalClass(context) {
  const file=path.join(temporary,'MinimalLocalContext.as');
  fs.writeFileSync(file,'\uFEFF'+MINIMAL_LOCAL_SOURCE);
  manifests['isolated-minimal-local-as2']={source:'ISOLATED_ALTERNATIVE_AS2_NOT_PRODUCTION',bytes:Buffer.byteLength(MINIMAL_LOCAL_SOURCE),
    sha256:crypto.createHash('sha256').update(MINIMAL_LOCAL_SOURCE).digest('hex')};
  return loadStaticClass(context,file,'ContextControlService');
}
function frameRelease(context, revision) {
  const source = readSource('template',revision);
  const marker = /_root\.主角函数\.释放主动战技\s*=\s*function\s*\(/.exec(source);
  if (!marker) throw new Error('Missing production direct release');
  const normalized = 'directRelease=function(' + source.slice(marker.index + marker[0].length);
  vm.runInContext('directRelease=' + eraseTypes(functionBody(normalized,'directRelease')),context,
    {filename:sourcePaths.template});
  return context.directRelease;
}
function nested(target, names, value) {
  let cursor=target; for(const key of names.slice(0,-1)) cursor=cursor[key]||(cursor[key]={});
  cursor[names[names.length-1]]=value;
}
function environment(revision, minimal=false) {
  const trace=[], events=[], cooldownTasks=[], resources={dirty:0,commits:[],dirtyFailure:false};
  const world={__combatAdmitted:true};
  const root={暂停:false,控制目标:'hero',攻击模式:'空手',当前玩家总数:1,gameworld:world,
    GameInput:{passiveActive:false,gateOpen:true,cancelSerial:1,configInc:1,
      isInputAdmitted(){return this.gateOpen;},isCurrentActor(unit){return world.hero===unit;},
      getKeyboardEpoch(){return 1;},isInputCurrent(epoch,serial,config){return this.isInputAdmitted()&&epoch===this.getKeyboardEpoch()&&serial===this.cancelSerial&&config===this.configInc;}},
    帧计时器:{当前帧数:100},技能点数:20,存档系统:{},服务器:{},主角函数:{},
    主动战技函数:{空手:{},长枪:{}},玩家信息界面:{玩家必要信息界面:{}}};
  const context=vm.createContext({_root:root,_global:{},org:{},trace(value){trace.push(String(value));},getTimer(){return 10000;},
    StageReturnFlow:{worldIdentity(){return 'fixture-world';}},ItemUtil:{},DrugInputService:{},
    HuofengInput:{locked(){return false;}},LongGunSubWeaponCore:{canReloadManual(){return true;}}});
  sourceClass(context,'intent','UnitActionIntentService',revision);
  sourceClass(context,'resource','SkillResourceService',revision);
  sourceClass(context,'number','ResourceNumber',revision);
  sourceClass(context,'cooldown','ManualCooldownService',revision);
  if (!revision) {
    sourceClass(context,'unitUtil','UnitUtil',null);
    sourceClass(context,'combatLoad','CombatLoad',null);
    nested(context.org,['flashNight','arki','unit','CombatLoad'],context.CombatLoad);
  }
  sourceClass(context,'input','WeaponSkillInputService',revision);
  if(minimal)minimalClass(context);
  else if(!revision)sourceClass(context,'context','ContextControlService',null);
  context.ManualCooldownService.setSchedulerForTests(fn=>cooldownTasks.push(fn));
  nested(context.org,['flashNight','arki','unit','Action','Regeneration','ResourceNumber'],context.ResourceNumber);
  nested(context.org,['flashNight','arki','unit','Action','Skill','WeaponSkillInputService'],context.WeaponSkillInputService);
  nested(context.org,['flashNight','arki','unit','Action','Input','UnitActionIntentService'],context.UnitActionIntentService);
  if(context.ContextControlService)nested(context.org,['flashNight','arki','unit','Action','Skill','ContextControlService'],context.ContextControlService);
  nested(context.org,['flashNight','arki','skill','SkillResourceService'],context.SkillResourceService);
  nested(context.org,['flashNight','arki','scene','StageReturnFlow'],context.StageReturnFlow);
  nested(context.org,['flashNight','arki','unit','Action','Huofeng','HuofengRules'],{profileActive(){return false;}});
  nested(context.org,['flashNight','arki','unit','Action','Huofeng','HuofengInput'],{locked(){return false;}});
  nested(context.org,['flashNight','arki','item','PlayerAssetTransaction'],{markDirtyRequired(){resources.dirty++;if(resources.dirtyFailure)throw new Error('injected dirty rejection');}});
  context._global.org=context.org;
  const release=frameRelease(context,revision);
  function skill(name,options={}) {
    const descriptor={名字:name,冷却时间:options.cooldown || 0,消耗hp:options.hp===undefined?2:options.hp,
      消耗mp:options.mp===undefined?3:options.mp,消耗sp:options.sp===undefined?1:options.sp,
      战技函数:{原子释放:options.atomic===true,
        释放许可判定(unit){return options.allowed===undefined?true:options.allowed;},
        释放(unit){resources.commits.push(name);if(options.onRelease)options.onRelease(unit);return options.released!==false;}}};
    return descriptor;
  }
  function unit() {
    const u={_name:'hero',_parent:world,__enemyActionRuntime:{},hp:100,mp:100,_y:0,攻击模式:'空手',主动战技:{},version:1,
      __attackModeSwitchSerial:0,__cf7InputIdentity:{},长枪:{name:'probe'},手枪:{},手枪2:{},
      dispatcher:{publish(...args){events.push(args);}},释放主动战技:release};
    world.hero=u;return u;
  }
  return {c:context,root,world,trace,events,cooldownTasks,resources,skill,unit};
}
function test(name, variant, fn, expectedFailure=false) {
  let error=null, details;
  try {details=fn();} catch(ex) {error=ex;}
  const assertion=error&&error.name==='AssertionError';
  const expected=expectedFailure ? !!assertion : !error;
  const row={name,variant,status:error?(expected?'EXPECTED_FAIL':'FAIL'):(expected?'PASS':'UNEXPECTED_PASS'),
    evidence:variant==='negative-mutation'?'INTENTIONAL_TEMPORARY_PRODUCTION_SOURCE_MUTATION_KILLED_BY_ASSERTION_NOT_AVM1':
      variant==='historical-wrapper-negative'?'REINJECTED_RETIRED_WRAPPER_BREAKS_CURRENT_RECEIPT_ASSERTION_NOT_HISTORICAL_VERSION_REGRESSION':
      variant==='minimal-local'?'ISOLATED_ALTERNATIVE_AS2_BODY_WITH_ADAPTERS_NOT_PRODUCTION_NOT_AVM1':
      'PRODUCTION_AS2_METHOD_BODY_WITH_EXPLICIT_ADAPTERS_NOT_AVM1',expectedFailure,
    ...(error?{reason:error.message,stack:expected?undefined:error.stack}:{}),...(details?{observed:details}:{})};
  cases.push(row);console.log(JSON.stringify(row));
}
function snapshot(e,u) {return {hp:u.hp,mp:u.mp,sp:e.root.技能点数,dirty:e.resources.dirty,
  commits:e.resources.commits.slice(),events:e.events.slice(),cooldownTasks:e.cooldownTasks.length};}

function baselineSlots() {
  const c=vm.createContext({_root:{暂停:false},trace(){},getTimer(){return 10000;}});
  const p=sourceClass(c,'turret','CfxAncientTurretPatch',baselineRef);
  // Presentation refresh is outside the base-slot ownership proof.
  p.refreshSkillBar=()=>{};p.diag=()=>{};
  return {c,p};
}
function runBaselineSlotCases() {
  for(const replacement of ['B','empty','null']) {
    test('E1 same table A -> deploy -> '+replacement+' -> tick -> recall','baseline',()=>{
      const {p}=baselineSlots();const A={name:'A'},B={name:'B'};
      const u={攻击模式:'空手',主动战技:{空手:A}},r={自机:u,turretOn:true};
      p.ensureBareSkill(r,u);const recall=r.recallDesc;
      const expected=replacement==='B'?B:replacement==='null'?null:undefined;
      u.主动战技.空手=expected;p.ensureBareSkill(r,u);p.restoreBareSkill(r,u);
      observations['baseline-slot-'+replacement]={expected:expected&&expected.name || String(expected),actual:u.主动战技.空手&&u.主动战技.空手.name,
        retainedSaved:r.savedBareSkill===A,retainedRecall:r.recallDesc===recall};
      assert.equal(u.主动战技.空手,expected,'must preserve the live producer value, never the saved A');
    },true);
  }
  test('E1 uninterrupted deploy/recall positive control','baseline',()=>{
    const {p}=baselineSlots();const A={name:'A'},u={攻击模式:'空手',主动战技:{空手:A}},r={自机:u,turretOn:true};
    p.ensureBareSkill(r,u);p.restoreBareSkill(r,u);assert.equal(u.主动战技.空手,A);
  });
  test('E1 later producer owns slot without intervening ensure','baseline',()=>{
    const {p}=baselineSlots();const A={name:'A'},B={name:'B'},u={攻击模式:'空手',主动战技:{空手:A}},r={自机:u,turretOn:true};
    p.ensureBareSkill(r,u);u.主动战技.空手=B;p.restoreBareSkill(r,u);assert.equal(u.主动战技.空手,B);
  });
  test('E1 whole table replacement before restore is independently protected','baseline',()=>{
    const {p}=baselineSlots();const A={name:'A'},B={name:'B'},u={攻击模式:'空手',主动战技:{空手:A}},r={自机:u,turretOn:true};
    p.ensureBareSkill(r,u);u.主动战技={空手:B};p.restoreBareSkill(r,u);assert.equal(u.主动战技.空手,B);
  });
  test('E1 whole table replacement with later ensure is a separate counterexample','baseline',()=>{
    const {p}=baselineSlots();const A={name:'A'},B={name:'B'},u={攻击模式:'空手',主动战技:{空手:A}},r={自机:u,turretOn:true};
    p.ensureBareSkill(r,u);u.主动战技={空手:B};p.ensureBareSkill(r,u);p.restoreBareSkill(r,u);assert.equal(u.主动战技.空手,B);
  },true);
}
function runFixedSlotTrace(variant) {
  test('E1/E7 identical activate/60 reads/B/60 reads/revoke trace',variant,()=>{
    const baseline=variant==='baseline',minimal=variant==='minimal-local';
    const e=baseline?environment(baselineRef):capabilityFixture(minimal),u=baseline?e.unit():e.u;
    const A=e.skill('A'),B=e.skill('B');let value=A,reads=0,writes=0,externalWrites=0,token;
    Object.defineProperty(u.主动战技,'空手',{enumerable:true,configurable:true,get(){reads++;return value;},set(next){writes++;value=next;}});
    let activate,query,revoke;
    if(baseline){
      const p=sourceClass(e.c,'turret','CfxAncientTurretPatch',baselineRef),ref={自机:u,turretOn:true};
      p.refreshSkillBar=()=>{};p.diag=()=>{};
      activate=()=>p.ensureBareSkill(ref,u);
      query=()=>{p.ensureBareSkill(ref,u);return u.主动战技.空手;};
      revoke=()=>p.restoreBareSkill(ref,u);
    }else{
      activate=()=>{token=e.bind('recall').token;};query=()=>e.svc.resolve(u,'空手');revoke=()=>e.svc.revoke(token);
    }
    activate();for(let i=0;i<60;i++)query();u.主动战技.空手=B;externalWrites++;
    for(let i=0;i<60;i++)query();revoke();
    observations[variant+'-fixed-slot-trace']={sequence:['activate','query x 60','external set B','query x 60','revoke'],
      queries:120,slotReads:reads,totalSlotWrites:writes,externalSlotWrites:externalWrites,controlSlotWrites:writes-externalWrites,
      expectedFinalBase:'B',actualFinalBase:value.名字,nativeTime:'NOT_RUN',
      note:'One fixed sequence, identical external-state oracle. Counts are source-level plain-object property operations, not native MC access cost.'};
    assert.equal(value,B,'independent live-state oracle requires the latest producer B after control retirement');
  },variant==='baseline');
}
function runCommonCases(revision, variant) {
  test('E3 ordinary non-atomic payment/event/cooldown transaction',variant,()=>{
    const e=environment(revision),u=e.unit();u.主动战技.空手=e.skill('A',{cooldown:100});
    const r=e.c.WeaponSkillInputService.updateUnit(u,true,true,null,100);
    assert.equal(r.released,true);assert.equal(e.resources.commits.join(','),'A');
    assert.deepEqual(snapshot(e,u),{hp:98,mp:97,sp:19,dirty:1,commits:['A'],events:[['WeaponSkill','空手']],cooldownTasks:1});
  });
  test('E3 dirty marker failure precedes any resource debit',variant,()=>{
    const e=environment(revision),u=e.unit();u.主动战技.空手=e.skill('A');e.resources.dirtyFailure=true;
    const r=e.c.WeaponSkillInputService.releaseUnit(u,100);assert.equal(r.released,false);
    assert.deepEqual(snapshot(e,u),{hp:100,mp:100,sp:20,dirty:1,commits:[],events:[],cooldownTasks:0});
  });
  test('E3 atomic failure has no ordinary event or shared cooldown',variant,()=>{
    const e=environment(revision),u=e.unit();u.主动战技.空手=e.skill('atomic',{atomic:true,released:false,cooldown:100});
    const r=e.c.WeaponSkillInputService.updateUnit(u,true,true,null,100);assert.equal(r.released,false);
    assert.deepEqual(snapshot(e,u),{hp:100,mp:100,sp:20,dirty:0,commits:['atomic'],events:[],cooldownTasks:0});
  });
  test('E3 atomic success keeps its own payment and one ordinary event',variant,()=>{
    const e=environment(revision),u=e.unit();u.主动战技.空手=e.skill('atomic',{atomic:true});
    const r=e.c.WeaponSkillInputService.releaseUnit(u,100);assert.equal(r.released,true);
    assert.deepEqual(snapshot(e,u),{hp:100,mp:100,sp:20,dirty:0,commits:['atomic'],events:[['WeaponSkill','空手']],cooldownTasks:0});
  });
  for(const fault of ['negative-mp','string-hp','fraction-sp','overflow-sp','insufficient-sp','insufficient-hp','nonfinite-mp']) {
    test('E3 rejected resource '+fault+' cannot partially pay or emit',variant,()=>{
      const e=environment(revision),u=e.unit(),skill=e.skill('A');u.主动战技.空手=skill;
      if(fault==='negative-mp')skill.消耗mp=-1;
      if(fault==='string-hp')skill.消耗hp='2';
      if(fault==='fraction-sp')skill.消耗sp=1.5;
      if(fault==='overflow-sp')skill.消耗sp=9007199254740992;
      if(fault==='insufficient-sp')skill.消耗sp=21;
      if(fault==='insufficient-hp')skill.消耗hp=100;
      if(fault==='nonfinite-mp')skill.消耗mp=Infinity;
      const r=e.c.WeaponSkillInputService.releaseUnit(u,100);assert.equal(r.released,false);
      assert.deepEqual(snapshot(e,u),{hp:100,mp:100,sp:20,dirty:0,commits:[],events:[],cooldownTasks:0});
    });
  }
  test('E2 direct entry rejects stale expected descriptor',variant,()=>{
    const e=environment(revision),u=e.unit(),A=e.skill('A'),B=e.skill('B');u.主动战技.空手=B;
    assert.equal(u.释放主动战技(A,'空手'),false);assert.equal(e.resources.commits.length,0);
    assert.deepEqual(snapshot(e,u),{hp:100,mp:100,sp:20,dirty:0,commits:[],events:[],cooldownTasks:0});
  },variant==='baseline');
  test('E3 permission reentry cannot replace the selected release function',variant,()=>{
    const e=environment(revision),u=e.unit(),A=e.skill('A');u.主动战技.空手=A;
    A.战技函数.释放许可判定=()=>{A.战技函数.释放=()=>{e.resources.commits.push('replacement');return true;};return true;};
    assert.equal(e.c.WeaponSkillInputService.releaseUnit(u,100).released,false);
    assert.deepEqual(snapshot(e,u),{hp:100,mp:100,sp:20,dirty:0,commits:[],events:[],cooldownTasks:0});
  },variant==='baseline');
  test('E2 hold waits for ready then latches one attempt until release',variant,()=>{
    const e=environment(revision),u=e.unit();u.主动战技.空手=e.skill('A');
    e.c.ManualCooldownService.start(e.c.ManualCooldownService.WEAPON_SKILL_KEY,100);
    for(let i=0;i<5;i++)e.c.WeaponSkillInputService.updateUnit(u,true,true,null,100+i);
    assert.equal(e.resources.commits.length,0);
    e.c.ManualCooldownService.reset(e.c.ManualCooldownService.WEAPON_SKILL_KEY);
    e.c.WeaponSkillInputService.updateUnit(u,true,true,null,106);
    e.c.WeaponSkillInputService.updateUnit(u,true,true,null,107);assert.equal(e.resources.commits.length,1);
    e.c.WeaponSkillInputService.updateUnit(u,false,true,null,108);
    e.c.WeaponSkillInputService.updateUnit(u,true,true,null,109);assert.equal(e.resources.commits.length,2);
  });
  test('E2 business denial also consumes current hold',variant,()=>{
    const e=environment(revision),u=e.unit();u.主动战技.空手=e.skill('denied',{allowed:false});
    e.c.WeaponSkillInputService.updateUnit(u,true,true,null,100);
    u.主动战技.空手=e.skill('new');e.c.WeaponSkillInputService.updateUnit(u,true,true,null,101);
    assert.equal(e.resources.commits.length,0);assert.equal(u.__weaponSkillInputConsumed,true);
  });
  test('E2 selected ordinary identity cannot drift at intent take',variant,()=>{
    const e=environment(revision),u=e.unit();u.主动战技.空手=e.skill('A');const B=e.skill('B');
    const take=e.c.UnitActionIntentService.take;
    e.c.UnitActionIntentService.take=function(...args){const result=take(...args);u.主动战技.空手=B;return result;};
    e.c.WeaponSkillInputService.releaseUnit(u,100);
    assert.deepEqual(e.resources.commits,[],'old A request must be rejected, not silently execute B');
    assert.equal(u.hp,100);assert.equal(u.mp,100);assert.equal(e.root.技能点数,20);assert.equal(e.events.length,0);
  },variant==='baseline');
  for(const fault of ['cancel','mode','equipment','actor','ttl','admission']) {
    test('E2 mailbox invalidates '+fault,variant,()=>{
      const e=environment(revision),u=e.unit();e.root.GameInput.passiveActive=true;
      const svc=e.c.UnitActionIntentService;
      assert.equal(svc.submit(u,1,1,100,1,{skill:e.skill('A')},10),true);
      let frame=100;
      if(fault==='cancel')e.root.GameInput.cancelSerial++;
      if(fault==='mode')u.攻击模式='长枪';
      if(fault==='equipment')u.长枪={name:'replacement'};
      if(fault==='actor')e.world.hero={_name:'hero'};
      if(fault==='ttl')frame=102;
      if(fault==='admission'){e.root.GameInput.gateOpen=false;e.root.GameInput.cancelSerial++;}
      assert.equal(svc.take(u,1,1,frame,false),null);assert.equal(e.resources.commits.length,0);
    });
  }
  test('E3 D12 until-exit ownership retains its shared cooldown contract',variant,()=>{
    const e=environment(revision),u=e.unit(),ref={自机:u,是否为主角:true,sharedCooldownUntilFrame:0,skillCooldownFrames:750,skillCooldownMs:25000};
    u.主动战技.空手=e.skill('D12',{atomic:true,cooldown:25000,onRelease(){u.__weaponSkillUntilExit=ref;}});
    const r=e.c.WeaponSkillInputService.updateUnit(u,true,true,null,100);
    assert.equal(r.released,true);assert.equal(r.startSharedCooldown,false);assert.equal(e.cooldownTasks.length,0);
    const commit=extractCallable(e.c,'d12',/public\s+static\s+function\s+commitSharedCooldown\s*\(/,'d12Commit',revision);
    commit(ref,150);assert.equal(u.__weaponSkillUntilExit,undefined);assert.equal(ref.sharedCooldownUntilFrame,900);
    assert.equal(e.cooldownTasks.length,1);commit(ref,200);assert.equal(ref.sharedCooldownUntilFrame,900);assert.equal(e.cooldownTasks.length,1);
  });
  test('E3 subweapon quick-load queues its own TTL intent without ordinary payment/event/CD',variant,()=>{
    const e=environment(revision),u=e.unit();u.攻击模式='长枪';u.主动战技.长枪={名字:'快装',isSubweaponControl:true,冷却时间:1000};
    e.c.ManualCooldownService.start(e.c.ManualCooldownService.WEAPON_SKILL_KEY,1000);
    const before=e.cooldownTasks.length;
    const r=e.c.WeaponSkillInputService.updateUnit(u,true,true,null,100);assert.equal(r.released,true);assert.equal(r.startSharedCooldown,false);
    const intent=e.c.UnitActionIntentService.peek(u,1,101);assert.equal(intent.kind,e.c.UnitActionIntentService.KIND_SUBWEAPON_RELOAD);
    assert.equal(intent.ttlFrames,2);assert.equal(e.c.UnitActionIntentService.take(u,1,intent.kind,103,false),null);
    assert.equal(e.cooldownTasks.length,before);assert.equal(e.resources.commits.length,0);assert.equal(e.events.length,0);assert.equal(e.resources.dirty,0);
  });
}

function runInputContextCases() {
  test('E2 context input commits once with no ordinary resources/event/cooldown', 'candidate',()=>{
    const e=capabilityFixture(),x=e.bind('context');e.u.主动战技.空手=e.skill('base');
    // Shared cooldown and held-skill ownership govern ordinary skills, not the
    // independently admitted control transaction.
    e.c.ManualCooldownService.start(e.c.ManualCooldownService.WEAPON_SKILL_KEY,1000);
    e.u.__weaponSkillUntilExit={};const before=e.cooldownTasks.length;
    const r=e.c.WeaponSkillInputService.updateUnit(e.u,true,true,null,100);
    assert.equal(r.released,true);assert.equal(r.startSharedCooldown,false);assert.equal(r.skill,x.selection);
    e.c.WeaponSkillInputService.updateUnit(e.u,true,true,null,101);assert.equal(x.owner.commits,1);
    assert.equal(e.cooldownTasks.length,before);assert.equal(e.resources.dirty,0);assert.equal(e.resources.commits.length,0);assert.equal(e.events.length,0);
    assert.equal(e.u.hp,100);assert.equal(e.u.mp,100);assert.equal(e.root.技能点数,20);assert.equal(e.u.__skillResourceAttempt,undefined);
  });
  test('E2 context blocked while held cannot fall through to ready base','candidate',()=>{
    const e=capabilityFixture(),x=e.bind('context');x.owner.allowed=false;e.u.主动战技.空手=e.skill('base');
    for(let i=0;i<5;i++)e.c.WeaponSkillInputService.updateUnit(e.u,true,true,null,100+i);
    assert.equal(x.owner.commits,0);assert.equal(e.resources.commits.length,0);assert.equal(e.resources.dirty,0);
    x.owner.allowed=true;e.c.WeaponSkillInputService.updateUnit(e.u,true,true,null,106);
    assert.equal(x.owner.commits,1);assert.equal(e.resources.commits.length,0);
  });
  test('E2 context execution failure consumes hold without false success','candidate',()=>{
    const e=capabilityFixture(),owner={count:0},selection={名字:'reject'};
    e.svc.register(e.u,owner,'空手',10,selection,()=>true,()=>true,()=>{owner.count++;return false;});
    const r=e.c.WeaponSkillInputService.updateUnit(e.u,true,true,null,100);assert.equal(r.released,false);
    e.c.WeaponSkillInputService.updateUnit(e.u,true,true,null,101);assert.equal(owner.count,1);
    assert.equal(e.events.length,0);assert.equal(e.cooldownTasks.length,0);
  });
  test('E2 old context selection rejected after take replaces activation','candidate',()=>{
    const e=capabilityFixture(),A=e.bind('A'),take=e.c.UnitActionIntentService.take;let B;
    e.c.UnitActionIntentService.take=function(...args){const intent=take(...args);e.svc.revoke(A.token);B=e.bind('B');return intent;};
    const r=e.c.WeaponSkillInputService.releaseUnit(e.u,100);assert.equal(r.released,false);
    assert.equal(A.owner.commits,0);assert.equal(B.owner.commits,0);assert.equal(e.svc.resolve(e.u,'空手'),B.selection);
  });
  test('E2 '+releaseRoute+' preserves pinned arguments and receiver',releaseVariant,()=>{
    const e=environment(null),u=e.unit(),A=e.skill('A'),B=e.skill('B');u.主动战技.空手=B;
    const salvo=installReleaseEntry(e,u);
    if(salvo){salvo.diag=()=>{};salvo.rewrite=()=>{};}
    assert.equal(u.释放主动战技(A,'空手'),false);assert.equal(e.resources.commits.length,0);
    assert.equal(u.释放主动战技(B,'空手'),true);assert.equal(e.resources.commits.join(','),'B');
  });
  test('E2 permission cancel followed by reopened gate cannot commit an old epoch','candidate',()=>{
    const e=capabilityFixture(),owner={commits:0},selection={名字:'cancel'};e.root.GameInput.passiveActive=true;
    e.svc.register(e.u,owner,'空手',10,selection,()=>true,
      ()=>{e.root.GameInput.cancelSerial++;e.root.GameInput.gateOpen=true;return true;},
      ()=>{owner.commits++;return true;});
    assert.equal(e.svc.execute(e.u,selection,'空手'),false);assert.equal(owner.commits,0);
  });
  test('E2 one-time preflight cancellation cannot become a fresh mailbox generation','candidate',()=>{
    const e=capabilityFixture(),owner={commits:0,permissions:0},selection={名字:'preflight-cancel'};e.root.GameInput.passiveActive=true;
    e.svc.register(e.u,owner,'空手',10,selection,()=>true,()=>{
      if(++owner.permissions===1)e.root.GameInput.cancelSerial++;
      return true;
    },()=>{owner.commits++;return true;});
    const result=e.c.WeaponSkillInputService.updateUnit(e.u,true,true,null,100);
    assert.equal(owner.commits,0,'the same physical input cannot adopt a new admission generation after permission reentry');
    assert.ok(result==null||result.released===false);assert.equal(e.root.GameInput.isInputAdmitted(),true);
  });
  test('E2 direct context entry preserves a higher priority combat intent','candidate',()=>{
    const e=capabilityFixture(),x=e.bind('context'),intent=e.c.UnitActionIntentService;
    assert.equal(intent.submit(e.u,1,99,100,1,{owner:'higher'},1000),true);
    assert.equal(e.u.释放主动战技(x.selection,'空手'),false);assert.equal(x.owner.commits,0);
    assert.equal(intent.peek(e.u,1,100).kind,99);
  });
  test('E3 throwing ordinary callback cannot leave a resource-attempt owner','candidate',()=>{
    const e=environment(null),u=e.unit();u.主动战技.空手=e.skill('throw',{atomic:true,onRelease(){throw new Error('injected business failure');}});
    assert.throws(()=>e.c.WeaponSkillInputService.updateUnit(u,true,true,null,100),/injected business failure/);
    assert.equal(u.__skillResourceAttempt,undefined);assert.equal(u.__weaponSkillInputConsumed,true);
    assert.equal(e.events.length,0);assert.equal(e.cooldownTasks.length,0);
  });
}

function runEventCompatibilityCases() {
  test('E3 dedicated gauntlet signal reuses real filter, active refresh and detach lifetime','candidate',()=>{
    const e=environment(null),u=e.unit(),rows=[],counts={activate:0,refresh:0,deactivate:0};
    u.技能名='刀剑乱舞';e.c.ref={自机:u};
    const filter=extractCallable(e.c,'gauntlet',/filter\s*:\s*function\s*\(/,'gauntletFilter',null);
    const file=path.join(temporary,'EventListenerComponent.as');fs.writeFileSync(file,readSource('eventComponent',null));
    const C=loadClass(e.c,file,'EventListenerComponent',['IBuff','EventListenerComponent']);
    const dispatcher={subscribe(event,fn,scope){rows.push({event,fn,scope});return true;},
      unsubscribe(event,fn,scope){const at=rows.findIndex(row=>row.event===event&&row.fn===fn&&row.scope===scope);if(at>=0)rows.splice(at,1);return true;},
      publish(event,...args){for(const row of rows)if(row.event===event)row.fn.apply(row.scope,args);}};
    const comp=new C({dispatcher,eventName:'WeaponSkill',filter,duration:90,
      onActivate(){counts.activate++;},onRefresh(){counts.refresh++;},onDeactivate(){counts.deactivate++;}});
    e.c.eventComp=comp;const dedicated=extractCallable(e.c,'gauntlet',/var\s+turretRecallHandler\s*:\s*Function\s*=\s*function\s*\(/,'dedicatedGauntlet',null);
    comp.onAttach({});dispatcher.publish('WeaponSkill','空手');assert.equal(comp.getRemaining(),90);assert.equal(counts.activate,1);
    comp.update({},30);assert.equal(comp.getRemaining(),60);dedicated('空手');assert.equal(comp.getRemaining(),90);assert.equal(counts.refresh,1);
    u.技能名='';comp.update({},30);dedicated('空手');assert.equal(comp.getRemaining(),60);assert.equal(counts.refresh,1);
    comp.onDetach();assert.equal(comp.isActive(),false);assert.equal(rows.length,0);u.技能名='刀剑乱舞';dedicated('空手');
    assert.equal(comp.isActive(),false);assert.deepEqual(counts,{activate:1,refresh:1,deactivate:1});
  });
  test('E3 shoulder cannon dedicated subscription retains ready-only one-shot handler','candidate',()=>{
    const e=environment(null),calls={removed:0,attached:0,rendered:0};
    e.c.ref={state:'ready',readyFrame:4,currentFrame:4,weapon:{removeMovieClip(){calls.removed++;}},weaponAsset:'probe',weaponName:'cannon',weaponDepth:1};
    e.c.target={attachMovie(){calls.attached++;return {stop(){},gotoAndStop(frame){this.frame=frame;}};}};
    e.root.装备生命周期函数={剑圣胸甲渲染更新(){calls.rendered++;}};
    const handler=extractCallable(e.c,'chest',/var\s+weaponSkillHandler\s*:\s*Function\s*=\s*function\s*\(/,'chestHandler',null);
    assert.match(readSource('chest',null),/"TurretRecall",\s*weaponSkillHandler,\s*ref/);
    assert.match(readSource('chest',null),/"WeaponSkill",\s*weaponSkillHandler,\s*ref/);
    handler('空手');handler('空手');assert.equal(e.c.ref.state,'firing');assert.equal(e.c.ref.currentFrame,5);
    assert.deepEqual(calls,{removed:1,attached:1,rendered:1});
  });
  test('E3 shoes preserve exact skill-name filtering on the dedicated signal','candidate',()=>{
    const e=environment(null),u=e.unit();u.man={};e.c.ref={自机:u,enableTracking:true,enableReflect:true,iaiCount:4,raidenCount:7};
    const handler=extractCallable(e.c,'shoes',/var\s+weaponSkillHandler\s*:\s*Function\s*=\s*function\s*\(/,'shoesHandler',null);
    assert.match(readSource('shoes',null),/"TurretRecall",\s*weaponSkillHandler,\s*ref/);
    u.技能名='other';handler('空手');assert.deepEqual(u.man,{});
    u.技能名='一文字落雷';handler('空手');assert.deepEqual(u.man,{启动追踪:true,消弹反弹:true,居合段数:4,落雷段数:7});
  });
  test('E3 Unified 61 dedicated signal keeps same-frame dedupe and shield/cannon behavior','candidate',()=>{
    const e=environment(null),calls={fill:0,visual:0,memory:0};
    Object.assign(e.c,{bindingValid:()=>true,effect:{group:{status:'committed'}},started:true,dead:false,target:{hp:100,伤害加成:120},
      frameNow:()=>100,finite:Number.isFinite,lastSkillFrame:-1,authorized:false,hasAuthorization:()=>true,
      fillShield(){calls.fill++;},firePower:0,fireAuthorized:false,fireAt:0,closeAt:0,config:{cannonOpenFrames:3,cannonDurationFrames:20},
      updateCannonVisual(){calls.visual++;},remember(){calls.memory++;}});
    const handler=extractCallable(e.c,'unified61',/private\s+function\s+onWeaponSkill\s*\(/,'unifiedHandler',null);
    e.c.self={onWeaponSkill:handler};const callback=extractCallable(e.c,'unified61',/skillHandler\s*=\s*function\s*\(/,'unifiedCallback',null);
    assert.match(readSource('unified61',null),/subscribe\("TurretRecall",\s*skillHandler,\s*this\)/);
    assert.match(readSource('unified61',null),/unsubscribe\("TurretRecall",\s*skillHandler,\s*this\)/);
    callback('空手');callback('空手');assert.deepEqual(calls,{fill:1,visual:1,memory:1});
    assert.equal(e.c.firePower,10);assert.equal(e.c.fireAt,103);assert.equal(e.c.closeAt,120);
  });
}

function runHudCases() {
  test('E6 real combat projection and resource snapshot share live read-only selection','candidate',()=>{
    const e=capabilityFixture(),u=e.u,base=e.skill('base',{mp:999});base.iconKey='base';base.装备来源='fixture-base';u.主动战技.空手=base;
    const hud=sourceClass(e.c,'hud','PlayerHudService',null);
    hud.compat={玩家必要信息界面:{}};hud.lastCombat={mode:'',ammo:['','','',''],ammoDetails:[],weapon:{}};hud.weaponVisualsEnabled=true;
    e.c.ItemUtil.getRawItemData=name=>({icon:name+'-icon'});e.c.LongGunSubWeaponCore.hasSubweapon=()=>false;
    e.c.DrugInputService.hasBankStock=()=>false;e.root.keyshow=()=> 'F';e.root.武器技能键=70;
    const loadout={skills:Array.from({length:12},()=>({equipped:false})),drugs:Array.from({length:4},()=>({name:''})),bank:0};
    const previous={skills:[],drugs:[],weapon:{}};
    const baselineCombat=hud.readCombat(u);assert.equal(baselineCombat.weapon.name,'base');
    assert.equal(e.c.SkillResourceService.snapshot(u,loadout,previous).weapon.state,'blocked');
    const owner={valid:true},selection={名字:'炮塔回收',冷却时间:0,消耗hp:0,消耗mp:0,消耗sp:0,iconKey:'recall',装备来源:'fixture-gun'};
    const token=e.svc.register(u,owner,'空手',100,selection,()=>owner.valid,
      ()=>{throw new Error('display queried business permission');},()=>{throw new Error('display executed business');});
    const row=hud.readCombat(u),resource=e.c.SkillResourceService.snapshot(u,loadout,previous);
    assert.equal(row.weapon.name,'炮塔回收');assert.equal(row.weapon.mp,0);assert.equal(row.weapon.cooldownMs,0);
    assert.equal(row.weapon.iconKey,'recall');assert.equal(row.weapon.itemIconKey,'fixture-gun-icon');assert.equal(row.weapon.key,'F');
    assert.equal(resource.weapon.state,'ready');assert.equal(hud.readCombat(u),row);
    assert.equal(e.c.SkillResourceService.snapshot(u,loadout,resource),resource,'stable projection reuses detached resource DTO');
    assert.equal(u.主动战技.空手,base);assert.equal(token.active,true);assert.equal(e.events.length,0);assert.equal(e.resources.dirty,0);
    const live=e.skill('current-B',{mp:2});live.装备来源='fixture-B';u.主动战技.空手=live;e.svc.revoke(token);
    assert.equal(hud.readCombat(u).weapon.name,'current-B');assert.equal(e.c.SkillResourceService.snapshot(u,loadout,resource).weapon.state,'ready');
  });
  test('E6 real weapon tooltip branch rejects stale key and projects current resource data','candidate',()=>{
    const e=capabilityFixture(),u=e.u,shown=[];u.主动战技.空手=e.skill('base');
    const hud=sourceClass(e.c,'hud','PlayerHudService',null);
    Object.assign(e.c,{text:hud.text,finiteValue:hud.finiteValue,weaponName:hud.weaponName,hero:()=>u,
      validContext:()=>true,readLoadout:()=>({}),hideTooltip(){},hoverId:'',hoverRequest:null,
      NativeTooltipBridge:{show(value){shown.push(value);},activeRequestId(){return 'fixture-tooltip';}}});
    const handle=extractCallable(e.c,'hud',/public\s+static\s+function\s+handleTooltip\s*\(/,'tooltipBody',null);
    const x=e.bind('炮塔回收');x.selection.描述='当前回收';x.selection.信息='current-info';
    x.owner.allowed=false;
    const request={hoverId:'h1',kind:'weapon',key:'base',anchor:{x:1,y:1,width:10,height:10},slot:0};
    handle(request);assert.equal(shown.length,0);request.key='炮塔回收';handle(request);
    assert.equal(shown.length,1);assert.equal(shown[0].data.name,'炮塔回收');assert.equal(shown[0].data.description,'当前回收');
    assert.equal(shown[0].data.resourceHint.state,'ready');assert.equal(x.owner.commits,0);
    e.svc.revoke(x.token);handle(request);assert.equal(shown.length,1);
    return {scope:'Actual tooltip branch; outer epoch/admission/loadout/native rendering are collaborators and remain native acceptance gates.'};
  });
}

function turretFixture(mode='chaos') {
  const e=environment(null),u=e.unit(),callbacks=new Map(),tasks=new Map(),renderCalls=[];
  let now=10000,rawDown=true,sequence=0,shotsRemoved=0;
  e.c.getTimer=()=>now;e.c.Key={isDown(){return rawDown;}};e.root.武器技能键=70;
  e.world.__stageReturnWorldIdentity={kind:'fixture-world'};e.world.__waveSpawnLedger={open:true};
  e.root.装备生命周期函数={};e.root.玩家信息界面.刷新攻击模式=()=>{};
  const coordinator={
    addUnloadCallback(unit,fn){return this.install(unit,'onUnload',fn);},
    addEnterFrameCallback(unit,fn){return this.install(unit,'onEnterFrame',fn);},
    install(unit,event,fn){if(unit.__EC_uid__==null)unit.__EC_uid__='fixture-owner-'+(++sequence);const id='fixture-'+(++sequence);callbacks.set(id,{unit,event,fn});return id;},
    removeEventListener(unit,event,id){const row=callbacks.get(id);if(row&&row.unit===unit&&row.event===event)callbacks.delete(id);},
  };
  nested(e.c.org,['flashNight','aven','Coordinator','EventCoordinator'],coordinator);
  nested(e.c.org,['flashNight','arki','scene','StageReturnFlow'],{worldIdentity(world){return world.__stageReturnWorldIdentity;}});
  nested(e.c.org,['flashNight','arki','unit','PlayerInfoProvider'],{invalidateDpsCache(){}});
  const binding=sourceClass(e.c,'gunBinding','GunLifecycleBinding',null);
  nested(e.c.org,['flashNight','arki','unit','UnitComponent','Dressup','EquipmentUtil','GunLifecycleBinding'],binding);
  nested(e.c.org,['flashNight','arki','unit','Action','Skill','ManualCooldownService'],e.c.ManualCooldownService);
  e.root.帧计时器.taskManager={addLifecycleTask(actor,label,fn,delay,parameters){const id='cycle-'+(++sequence);tasks.set(id,{actor,label,fn,parameters});return id;}};
  e.root.帧计时器.移除生命周期任务=(actor,label,parameters)=>{for(const [id,row] of tasks)if(row.actor===actor&&row.label===label&&row.parameters===parameters)tasks.delete(id);};
  u.dispatcher.subscribe=()=>true;u.dispatcher.unsubscribe=()=>true;
  u.攻击模式='长枪';u.状态='长枪站立';u._x=10;u._y=20;u.Z轴坐标=20;u.方向='右';
  u.长枪={name:mode==='chaos'?'混沌使者':'王国毁灭者',value:{shot:0}};u.长枪弹匣容量=20;
  u.长枪属性={diffusion:3,clipname:'fixture-ammo'};u.长枪数据={};u.man={_parent:u,射击许可标签:true,换弹标签:false};
  u.长枪_引用={_parent:u.man,_visible:true};u.刀={};u.生命周期函数列表=[];
  // The AS2 init guard may read a missing registry's slot. JS supplies its empty
  // native-default collaborator, just as shotBindings below; no method rewrite.
  u.__ancientTurret={};
  u.根据模式重新读取武器加成=()=>{};u.状态改变=function(state){this.状态=state;};
  const p=sourceClass(e.c,'turret','CfxAncientTurretPatch',null);e.c._global.CfxAncientTurretPatch=p;
  u.攻击模式切换=extractCallable(e.c,'template',/_root\.主角函数\.攻击模式切换\s*=\s*function\s*\(/,'modeSwitch',null);
  // Isolate only native art/audio work. The ownership, business exit, fire guard,
  // delayed handback, shot-list cleanup, cooldown and real mode entry run unchanged.
  for(const name of ['syncTurretArt','ensureFxDepth','updateHover','buildTurretFx','playRecallSounds'])p[name]=()=>{renderCalls.push(name);};
  p.spawnRecallPortal=()=>{renderCalls.push('spawnRecallPortal');return null;};
  const ref={自机:u,装备类型:'长枪',inputItem:u.长枪,版本号:u.version,标签名:'long-gun-fixture',生命周期函数列表:u.生命周期函数列表,生命周期参数:{},是否为主角:true};
  binding.begin(ref);
  // AS2 safely reads a missing nested shotBindings object. The JS adapter supplies
  // the otherwise-unused empty collaborator; no production body is rewritten.
  ref.gunBinding.shotBindings={};
  p.initWeapon(ref,{},mode);binding.startCycle(ref,p.tick);
  u.主动战技.长枪={名字:p.CHAOS_SKILL,冷却时间:10000,消耗hp:0,消耗mp:0,消耗sp:0,
    iconKey:'fixture-icon',装备来源:u.长枪.name,战技函数:p.buildSkill(mode)};
  u.主动战技.空手=e.skill('base');
  function deploy() {rawDown=true;return e.c.WeaponSkillInputService.updateUnit(u,true,true,null,e.root.帧计时器.当前帧数);}
  function releaseKey() {rawDown=false;e.c.WeaponSkillInputService.updateUnit(u,false,true,null,e.root.帧计时器.当前帧数);p.tick(ref);}
  function runGuard() {const rows=[...callbacks.values()].filter(row=>row.event==='onEnterFrame');for(const row of rows)row.fn.call(row.unit);}
  function makeShot(token=ref.activation,throws=false) {return {_parent:e.world,__cfxTurretOwner:token,
    removeMovieClip(){shotsRemoved++;if(throws)throw new Error('injected native clip removal failure');this._parent=undefined;}};}
  return {...e,u,p,ref,binding,callbacks,tasks,renderCalls,coordinator,deploy,releaseKey,runGuard,makeShot,
    advance(ms=0,frames=0){now+=ms;e.root.帧计时器.当前帧数+=frames;},get shotsRemoved(){return shotsRemoved;},
    eventCount(name){return e.events.filter(row=>row[0]===name).length;},
    asyncNote:'Stored callback bodies invoked explicitly. Native EventCoordinator watch/LIFO/unload ordering remains NOT_RUN.'};
}
function runTurretCases() {
  test('Load snapshot survives a synchronous change during F and only starts once','candidate',()=>{
    const e=environment(null), u=e.unit(), cd=e.c.ManualCooldownService;
    u.等级=60;u.重量=192;
    u.主动战技.空手=e.skill('loaded',{cooldown:30000,onRelease(){u.重量=0;assert.equal(e.c.CombatLoad.weaponFactor(u),1.12);}});
    const result=e.c.WeaponSkillInputService.updateUnit(u,true,true,null,100);
    assert.equal(result.released,true);
    assert.equal(cd.getSnapshot(cd.WEAPON_SKILL_KEY).totalSteps,1009);
    assert.equal(u.__weaponLoadFactor,undefined);
    assert.equal(e.cooldownTasks.length,1);
  });
  for(const mode of ['chaos','king']) for(const successor of [false,true]){
    test('Load '+mode+' scales recall once and wall time respects successor='+successor,'candidate',()=>{
      const e=turretFixture(mode), cd=e.c.ManualCooldownService, key=cd.WEAPON_SKILL_KEY;
      e.u.等级=60;e.u.重量=192;
      assert.equal(e.deploy().released,true);
      e.u.重量=0;e.releaseKey();
      assert.equal(e.c.WeaponSkillInputService.updateUnit(e.u,true,true,null,105).released,true);
      assert.equal(e.ref.cooldownUntilMs,21200);
      assert.equal(cd.getSnapshot(key).totalSteps,337);
      e.advance(10000,299);assert.equal(e.p.turretCooldownReady(e.ref),false);
      if(successor) {cd.reset(key);assert.equal(cd.start(key,30000),true);}
      e.advance(1200,36);
      assert.equal(e.p.turretCooldownReady(e.ref),!successor);
      assert.equal(cd.isReady(key),!successor);
    });
  }
  for(const mode of ['chaos','king']) {
    test('E1/E2 '+mode+' real deploy/held/release/manual-recall preserves live base','candidate',()=>{
      const e=turretFixture(mode),A=e.u.主动战技.空手,table=e.u.主动战技;
      assert.equal(e.deploy().released,true);assert.equal(e.ref.turretOn,true);const token=e.ref.controlToken;
      assert.equal(e.u.主动战技,table);assert.equal(e.u.主动战技.空手,A);assert.equal(e.eventCount('WeaponSkill'),1);
      for(let i=0;i<3;i++){e.c.WeaponSkillInputService.updateUnit(e.u,true,true,null,100+i);e.p.tick(e.ref);}
      assert.equal(e.ref.turretOn,true);assert.equal(e.eventCount('TurretRecall'),0);
      const B=e.skill('fresh-B');e.u.主动战技.空手=B;e.releaseKey();
      const r=e.c.WeaponSkillInputService.updateUnit(e.u,true,true,null,105);
      assert.equal(r.released,true);assert.equal(e.ref.turretOn,false);assert.equal(token.active,false);
      assert.equal(e.u.主动战技.空手,B);assert.equal(e.u.攻击模式,'长枪');
      assert.equal(e.eventCount('WeaponSkill'),1);assert.equal(e.eventCount('TurretRecall'),1);
      assert.equal(e.resources.dirty,0);assert.equal(e.resources.commits.length,0);assert.equal(e.cooldownTasks.length,1);
      e.c.WeaponSkillInputService.updateUnit(e.u,true,true,null,106);assert.equal(e.ref.turretOn,false);
      assert.equal(e.callbacks.size,2,'owner guard remains until delayed handback/grace completes');
      e.advance(400,12);e.p.tick(e.ref);e.runGuard();
      assert.equal(e.callbacks.size,1,'only equipment unload owner remains after tail retirement');
      assert.equal(e.ref.controlToken,null);assert.equal(e.u.__contextControls,undefined);
      observations[mode+'-real-manual-recall']={ordinaryWeaponSkillEvents:e.eventCount('WeaponSkill'),manualRecallEvents:e.eventCount('TurretRecall'),
        cooldownTasks:e.cooldownTasks.length,remainingEquipmentCycles:e.tasks.size,remainingCallbacks:e.callbacks.size,shotCount:e.u.长枪.value.shot};
    });
    test('E5 '+mode+' formal mode entry blocks long gun only while deployed','candidate',()=>{
      const e=turretFixture(mode);e.deploy();
      e.u.攻击模式切换('长枪');assert.equal(e.u.攻击模式,'空手');
      e.u.攻击模式切换('兵器');assert.equal(e.u.攻击模式,'兵器');
      e.u.攻击模式切换('手枪1');assert.equal(e.u.攻击模式,'手枪');
      e.u.攻击模式切换('长枪');assert.equal(e.u.攻击模式,'手枪');
      e.u.攻击模式切换('空手');e.releaseKey();e.c.WeaponSkillInputService.updateUnit(e.u,true,true,null,110);
      assert.equal(e.u.攻击模式,'长枪');assert.equal(e.eventCount('TurretRecall'),1);
    });
    for(const end of ['timeout','down','air','dead','out-of-ammo']) {
      test('E3/E5 '+mode+' '+end+' ends once without manual recall event','candidate',()=>{
        const e=turretFixture(mode);e.deploy();e.releaseKey();e.u.状态='空手站立';
        if(end==='timeout')e.advance(31000,930);
        if(end==='down')e.u.倒地=true;
        if(end==='air')e.u.浮空=true;
        if(end==='dead')e.u.hp=0;
        if(end==='out-of-ammo'){e.ref.state='reloading';e.ref.reloadUntilFrame=0;e.ref._reloader=null;}
        e.p.tick(e.ref);e.p.tick(e.ref);
        assert.equal(e.ref.turretOn,false);assert.equal(e.eventCount('TurretRecall'),0);
        assert.equal(e.eventCount('WeaponSkill'),1);assert.equal(e.cooldownTasks.length,1);assert.equal(e.ref.controlToken,null);
      });
    }
  }
  test('E4 GLB invalid retirement cannot strand local control when cycle never invokes tick','candidate',()=>{
    const e=turretFixture();e.deploy();const token=e.ref.controlToken,guard=[...e.callbacks.values()].find(row=>row.event==='onEnterFrame').fn;
    let ticks=0;e.ref.gunBinding.cycle=()=>{ticks++;};e.u.version++;
    e.binding.runCycle(e.ref,{},e.ref.gunBinding);assert.equal(ticks,0);assert.equal(e.tasks.size,0);assert.equal(e.ref.gunBinding.active,false);
    assert.equal(token.active,true,'GLB task retirement itself is not the equipment business destructor');
    guard();assert.equal(token.active,false);assert.equal(e.ref.disposed,true);assert.equal(e.callbacks.size,0);
    assert.equal(e.eventCount('TurretRecall'),0);assert.equal(e.cooldownTasks.length,0);
  });
  for(const tail of ['handback','grace'])test('E4 GLB retires before '+tail+' tail guard still releases local ownership','candidate',()=>{
    const e=turretFixture();e.deploy();e.releaseKey();
    if(tail==='handback')e.u.攻击模式切换=()=>false;
    e.c.WeaponSkillInputService.updateUnit(e.u,true,true,null,101);
    assert.equal(e.ref.turretOn,false);assert.equal(e.ref.controlToken,null);assert.ok(e.ref.guardId);
    if(tail==='handback')assert.equal(e.ref.backPending,true);
    else{assert.ok(e.ref.handGraceUntilMs>0);assert.equal(e.u.man.射击许可标签,false);}
    const binding=e.ref.gunBinding;e.u.__gunLifecycleBindings[binding.label]={active:true};
    e.binding.runCycle(e.ref,{},binding);assert.equal(e.tasks.size,0);assert.equal(binding.active,false);
    e.runGuard();assert.equal(e.ref.disposed,true);assert.equal(e.ref.backPending,false);
    assert.equal(e.ref.handGraceUntilMs,0);assert.equal(e.u.man.射击许可标签,true);
    assert.equal(e.callbacks.size,0);assert.equal(e.cooldownTasks.length,1);
  });
  for(const reason of ['unload','world-change','remain-movie','dispatcher-change','same-name-replacement']) {
    test('E4 silent '+reason+' retirement cannot pay cooldown or hand back into successor','candidate',()=>{
      const e=turretFixture();e.deploy();const old=e.ref.controlToken,oldMode=e.u.攻击模式;
      const unload=[...e.callbacks.values()].find(row=>row.event==='onUnload').fn;
      if(reason==='world-change')e.root.gameworld={__stageReturnWorldIdentity:{},__waveSpawnLedger:{open:true},__combatAdmitted:true};
      if(reason==='remain-movie')e.u._deInitialized=true;
      if(reason==='dispatcher-change')e.u.dispatcher={publish(){throw new Error('old owner touched successor dispatcher');}};
      if(reason==='same-name-replacement'){e.world.hero={_name:'hero'};e.u.__ancientTurret={};}
      if(reason==='unload')unload();else e.runGuard();
      assert.equal(e.ref.disposed,true);assert.equal(old.active,false);assert.equal(e.tasks.size,0);assert.equal(e.cooldownTasks.length,0);
      assert.equal(e.u.攻击模式,oldMode);assert.equal(e.eventCount('TurretRecall'),0);
      e.p.dispose(e.ref,'invalid');assert.equal(e.cooldownTasks.length,0);
    });
  }
  test('E4 actual equipment teardown loop commits one cooldown and releases local owners','candidate',()=>{
    const e=turretFixture();e.deploy();
    e.c.RuntimeEquipmentProjection={releaseAliases(){}};e.c.SetEffectController={clearController(){}};
    const teardown=extractCallable(e.c,'dressup',/public\s+static\s+function\s+teardownLifeCycles\s*\(/,'teardown',null);
    teardown(e.u);teardown(e.u);
    assert.equal(e.ref.disposed,true);assert.equal(e.tasks.size,0);assert.equal(e.callbacks.size,0);
    assert.equal(e.u.生命周期函数列表.length,0);assert.equal(e.cooldownTasks.length,1);assert.equal(e.eventCount('TurretRecall'),0);
  });
  test('E4 late old guard/unload/token cannot affect a fresh activation on same ref','candidate',()=>{
    const e=turretFixture();e.deploy();const A=e.ref.controlToken,guard=[...e.callbacks.values()].find(row=>row.event==='onEnterFrame').fn;
    e.releaseKey();e.c.WeaponSkillInputService.updateUnit(e.u,true,true,null,101);e.advance(11000,330);
    e.c.ManualCooldownService.reset(e.c.ManualCooldownService.WEAPON_SKILL_KEY);e.u.状态='长枪站立';
    e.c.WeaponSkillInputService.updateUnit(e.u,false,true,null,430);assert.equal(e.deploy().released,true);const B=e.ref.controlToken;
    assert.notEqual(A,B);guard();e.c.ContextControlService.revoke(A);
    assert.equal(e.ref.turretOn,true);assert.equal(e.ref.controlToken,B);assert.equal(B.active,true);
  });
  test('E4 visual/shot/hidden ownership stamps protect rebound objects','candidate',()=>{
    const e=turretFixture();e.deploy();const other={};const owned=e.makeShot(),rebound=e.makeShot(other);
    e.ref.shotBullets=[owned,rebound];e.ref.art=e.makeShot(other);e.ref.fx=e.makeShot(other);
    e.u.长枪_引用.__cfxHiddenOwner=other;e.u.长枪_引用._visible=false;
    e.u.man.__cfxAncientFireOwner=other;e.u.man.射击许可标签=false;
    e.p.dispose(e.ref,'unload');assert.equal(e.shotsRemoved,1);assert.equal(rebound._parent,e.world);
    assert.equal(e.u.长枪_引用._visible,false);assert.equal(e.u.man.射击许可标签,false);assert.equal(e.ref.shotBullets.length,0);
  });
  test('E4 one visual removal error cannot strand retired task or remaining owners','candidate',()=>{
    const e=turretFixture();e.deploy();const token=e.ref.controlToken;e.ref.fx=e.makeShot(e.ref.activation,true);
    let error=null;try{e.p.dispose(e.ref,'unload');}catch(ex){error=ex;}
    assert.equal(e.ref.disposed,true);assert.equal(token.active,false);
    assert.equal(e.tasks.size,0,'a disposal marked complete must still retire its gun lifecycle cycle after a visual callback error');
    assert.equal(e.ref.gunBinding.active,false);assert.equal(e.ref.activation,null);
    assert.equal(e.ref.fx,null);assert.equal(e.ref.ancientRegistry,null);
    assert.equal(error,null,'local retirement isolates the external visual failure');
  });
  test('E4 cooldown callback reinstallation on the same ref preserves new unload owner','candidate',()=>{
    const e=turretFixture();e.deploy();const oldBinding=e.ref.gunBinding,oldHook=e.ref.unloadId;
    const oldEntry=e.u.生命周期函数列表.find(row=>row.动作===e.p.retireEquipment),oldUnload=e.callbacks.get(oldHook).fn;
    let newBinding,newHook;
    e.c.ManualCooldownService.setSchedulerForTests(fn=>{
      e.cooldownTasks.push(fn);e.binding.begin(e.ref);e.ref.gunBinding.shotBindings={};
      e.p.initWeapon(e.ref,{},'chaos');e.binding.startCycle(e.ref,e.p.tick);
      newBinding=e.ref.gunBinding;newHook=e.ref.unloadId;
    });
    e.p.dispose(e.ref,'equipment');
    assert.notEqual(newBinding,oldBinding);assert.notEqual(newHook,oldHook);
    assert.equal(e.ref.disposed,false);assert.equal(e.ref.gunBinding,newBinding);assert.equal(newBinding.active,true);
    assert.equal(e.ref.unloadId,newHook);assert.ok(e.callbacks.has(newHook));
    assert.equal(e.u.__ancientTurret.长枪,e.ref);assert.equal(e.tasks.size,1);
    assert.equal(e.cooldownTasks.length,1);
    assert.ok(oldEntry);oldEntry.动作(oldEntry.额外参数);oldUnload();
    assert.equal(e.ref.disposed,false);assert.equal(e.ref.gunBinding,newBinding);assert.equal(newBinding.active,true);
    assert.equal(e.ref.unloadId,newHook);assert.ok(e.callbacks.has(newHook));assert.equal(e.tasks.size,1);
  });
  test('E4 reentrant projectile cleanup cannot latch input on replacement owner','candidate',()=>{
    const e=turretFixture();e.deploy();e.releaseKey();const replacement={id:'successor'};
    e.ref.shotBullets=[{__cfxTurretOwner:e.ref.activation,removeMovieClip(){
      e.u.__ancientTurret={长枪:replacement};e.u.__weaponSkillUntilExit=replacement;
      e.u.__weaponSkillInputConsumed=false;e.u.攻击模式='兵器';
    }}];
    e.p.endTurret(e.ref,true,'炮塔回收',true);
    assert.equal(e.u.__weaponSkillUntilExit,replacement);assert.equal(e.u.__weaponSkillInputConsumed,false,
      'old stack must recheck owner after arbitrary projectile cleanup callback before writing input state');
    assert.equal(e.u.攻击模式,'兵器');assert.equal(e.cooldownTasks.length,0);
  });
  test('E4 delayed handback and grace are local and reject stale activation','candidate',()=>{
    const e=turretFixture();e.deploy();e.releaseKey();const modeSwitch=e.u.攻击模式切换;e.u.攻击模式切换=()=>false;
    e.c.WeaponSkillInputService.updateUnit(e.u,true,true,null,101);assert.equal(e.ref.backPending,true);
    assert.equal(e.u.攻击模式,'空手');e.u.攻击模式切换=modeSwitch;e.p.tick(e.ref);
    assert.equal(e.ref.backPending,false);assert.equal(e.u.攻击模式,'长枪');assert.equal(e.u.man.射击许可标签,false);
    e.advance(400,12);e.p.tick(e.ref);assert.equal(e.u.man.射击许可标签,true);
    e.p.queueBack(e.ref);e.ref.activation={};e.p.flushBack(e.ref,e.u);assert.equal(e.ref.backPending,false);
  });
  test('E4 delayed handback reentry cannot close the successor hand-fire gate','candidate',()=>{
    const e=turretFixture();e.deploy();e.releaseKey();e.u.攻击模式切换=()=>false;
    e.c.WeaponSkillInputService.updateUnit(e.u,true,true,null,101);assert.equal(e.ref.backPending,true);
    const nextOwner={id:'new-owner'};
    e.u.攻击模式切换=()=>{e.u.__ancientTurret={长枪:nextOwner};e.u.攻击模式='长枪';
      e.u.man.__cfxAncientFireOwner=nextOwner;e.u.man.射击许可标签=true;return true;};
    e.p.tick(e.ref);assert.equal(e.u.__ancientTurret.长枪,nextOwner);assert.equal(e.u.man.__cfxAncientFireOwner,nextOwner);
    assert.equal(e.u.man.射击许可标签,true);assert.equal(e.ref.disposed,true);assert.equal(e.ref.backPending,false);
    assert.equal(e.cooldownTasks.length,1);assert.equal(e.tasks.size,0);
  });
  test('E4 recent-shot sweep is world local and rejects rebound bullet stamp','candidate',()=>{
    const e=turretFixture(),shot=e.makeShot();e.p.noteShot({发射者:'hero'},shot);
    const entry=shot.__cfxRecentHeroEntry;shot.__cfxRecentHeroEntry={};
    assert.equal(e.p.clearRecentHeroShots(1000),0);assert.equal(e.shotsRemoved,0);assert.equal(e.world.__cfxRecentHeroShots.length,0);
    shot.__cfxRecentHeroEntry=entry;e.p.noteShot({发射者:'hero'},shot);
    e.root.gameworld={__stageReturnWorldIdentity:{}};assert.equal(e.p.clearRecentHeroShots(1000),0);assert.equal(e.shotsRemoved,0);
  });
  for(const mode of ['chaos','king']) {
    test('E3/E5 '+mode+' real volley/ammo/automatic-reload chain preserves one-round economics','candidate',()=>{
      const e=turretFixture(mode),sent=[],inventory=[];let stock=1;
      const ammo=sourceClass(e.c,'ammo','WeaponAmmoRuntime',null);
      const reloader=sourceClass(e.c,'reloader','ReloadManager',null);
      e.p._ammo=ammo;e.p._reloader=reloader;
      e.c.TargetCacheManager={findHero(){return e.u;}};
      e.c.ItemUtil.singleSubmit=(name,count,metadata)=>{inventory.push({name,count,metadata});if(stock<count)return false;stock-=count;return true;};
      e.u.被动技能={枪械师:{启用:false}};e.u.长枪属性.overload={};e.u.长枪属性.bullet=mode==='chaos'?'fixture-联弹':'fixture-single';
      e.u.长枪属性.split=3;e.u.长枪属性.velocity=30;
      const target={_name:'target',_x:400,_y:20,Z轴坐标:20,hp:100};
      e.p._tcm={findEnemiesInCircle2D(){return [target];}};
      // Shot property generation and the native final pipeline are external
      // collaborators. Real Cfx fireOnce/aimAt/trackShot, WeaponAmmoRuntime and
      // ReloadManager.commitMagazine bodies execute, including inventory receipt.
      e.p._shootInit={generateBulletProps(){return {发射者:'hero',子弹速度:30};}};
      e.p._fireCore={updateMuzzlePosition(){throw new Error('fixture intentionally uses no native muzzle');}};
      e.p.chaosFirePulse=()=>{};
      e.root.子弹区域shoot传递=bp=>{sent.push({...bp});return e.makeShot();};
      e.deploy();assert.equal(sent.length,0);e.releaseKey();e.u.状态='空手站立';
      e.advance(e.p.DEPLOY_GUARD_MS-1,29);e.ref.fireAccMs=e.ref.turretFireIntervalMs;e.p.tick(e.ref);
      assert.equal(sent.length,0,'real tick must retain the deployment settle guard');e.advance(2,1);
      for(let i=0;i<20;i++){e.ref.fireAccMs=e.ref.turretFireIntervalMs;e.p.tick(e.ref);e.advance(e.p.FRAME_MS,1);}
      assert.equal(sent.length,20);assert.equal(e.u.长枪.value.shot,20);assert.equal(e.ref.volleys,20);
      assert.equal(e.p.loadedRounds(e.u,'长枪'),0);assert.equal(e.ref.shotBullets.length,20);
      assert.ok(sent.every(row=>row.ammoCost===0&&row.__cfxAncientTurretShot===true&&row.霰弹值===3));
      assert.ok(sent.every(row=>row.发射间隔毫秒===Math.round(e.ref.turretFireIntervalMs)));
      if(mode==='chaos')assert.ok(sent.every(row=>row.发射计划帧数===Math.ceil(e.ref.turretFireIntervalMs/e.p.FRAME_MS)));
      else assert.ok(sent.every(row=>row.发射计划帧数===undefined));
      e.p.tick(e.ref);assert.equal(e.ref.state,'reloading');const deadline=e.ref.reloadUntilFrame;
      e.p.tick(e.ref);assert.equal(inventory.length,0);e.advance(0,deadline-e.root.帧计时器.当前帧数);e.p.tick(e.ref);
      assert.equal(e.ref.state,'active');assert.equal(e.u.长枪.value.shot,0);assert.equal(stock,0);assert.equal(inventory.length,1);
      assert.equal(inventory[0].name,'fixture-ammo');assert.equal(inventory[0].count,1);
      assert.equal(e.p.fireOnce(e.ref,e.u),true);assert.equal(e.u.长枪.value.shot,1);
      e.root.暂停=true;e.ref.fireAccMs=e.ref.turretFireIntervalMs;e.p.tick(e.ref);assert.equal(sent.length,21);
      e.root.暂停=false;e.u.长枪.value.shot=20;e.ref.state='reloading';e.ref.reloadUntilFrame=0;e.p.tick(e.ref);
      assert.equal(e.ref.turretOn,false);assert.equal(inventory.length,2);assert.equal(stock,0);
      assert.equal(e.cooldownTasks.length,1);assert.equal(e.eventCount('WeaponSkill'),1);assert.equal(e.eventCount('TurretRecall'),0);
      assert.equal(e.shotsRemoved,21);assert.equal(e.ref.shotBullets.length,0);
      observations[mode+'-fire-reload']={volleys:21,roundCostPerVolley:1,successfulMagazineCommits:1,rejectedMagazineCommits:1,
        ordinarySkillEvents:1,manualRecallEvents:0,cooldownTasks:1,removedProjectiles:e.shotsRemoved,
        nativeBulletFactoryDamageRendering:'NOT_RUN',nativeInventoryPersistence:'NOT_RUN'};
    });
  }
}

function capabilityFixture(minimal=false) {
  const e=environment(minimal?baselineRef:null,minimal),u=e.unit(),svc=e.c.ContextControlService;
  let validityCalls=0;
  function bind(name,mode='空手',priority=10,owner,selection) {
    owner=owner||{valid:true,allowed:true,commits:0};
    selection=selection||{名字:name,冷却时间:0,消耗hp:0,消耗mp:0,消耗sp:0};
    const token=svc.register(u,owner,mode,priority,selection,
      (actor,ref,activation)=>{validityCalls++;return ref.valid===true;},
      (actor,ref,activation)=>ref.allowed===true,
      (actor,ref,activation)=>{ref.commits++;return true;});
    return {owner,selection,token};
  }
  return {...e,u,svc,bind,get validityCalls(){return validityCalls;}};
}
function runCapabilityCases(minimal=false) {
  const variant=minimal?'minimal-local':'candidate';
  for(const change of ['B','empty','null','new-table']) {
    test('E1 read-only control preserves live base '+change,variant,()=>{
      const e=capabilityFixture(minimal),A=e.skill('A'),B=e.skill('B');
      e.u.主动战技.空手=A;const originalTable=e.u.主动战技,x=e.bind('recall');assert.ok(x.token);
      assert.equal(e.u.主动战技,originalTable);assert.equal(e.u.主动战技.空手,A);
      const expected=change==='empty'?undefined:change==='null'?null:B;
      if(change==='new-table')e.u.主动战技={空手:expected};else e.u.主动战技.空手=expected;
      for(let i=0;i<10;i++)assert.equal(e.svc.resolve(e.u,'空手'),x.selection);
      assert.equal(e.u.主动战技.空手,expected);e.svc.revoke(x.token);
      assert.equal(e.svc.resolve(e.u,'空手'),expected);assert.equal(e.u.主动战技.空手,expected);
    });
  }
  test('E1 invalid and inapplicable controls fall back; blocked controls do not',variant,()=>{
    const e=capabilityFixture(minimal),base=e.skill('base');e.u.主动战技.空手=base;const x=e.bind('control');
    x.owner.allowed=false;assert.equal(e.svc.resolve(e.u,'空手'),x.selection);
    assert.equal(e.svc.execute(e.u,x.selection,'空手'),false);assert.equal(x.owner.commits,0);
    x.owner.valid=false;assert.equal(e.svc.resolve(e.u,'空手'),base);
    x.owner.valid=true;e.u.主动战技.长枪=e.skill('long-gun');
    assert.equal(e.svc.resolve(e.u,'长枪'),e.u.主动战技.长枪);
    assert.equal(x.token.active,true,'a read must not prune or revoke a live inactive-mode token');
  });
  test('E4 same owner A -> revoke -> B -> late A revoke stays isolated',variant,()=>{
    const e=capabilityFixture(minimal),owner={valid:true,allowed:true,commits:0};
    const A=e.bind('A','空手',10,owner);assert.ok(A.token);assert.equal(e.svc.revoke(A.token),true);
    const B=e.bind('B','空手',10,owner);assert.ok(B.token);assert.notEqual(A.token,B.token);
    assert.equal(e.svc.revoke(A.token),false);assert.equal(e.svc.resolve(e.u,'空手'),B.selection);
    assert.equal(e.svc.execute(e.u,A.selection,'空手'),false);assert.equal(owner.commits,0);
    assert.equal(e.svc.execute(e.u,B.selection,'空手'),true);assert.equal(owner.commits,1);
  });
  test('E4 descriptor reuse cannot rewrite a submitted activation identity',variant,()=>{
    const e=capabilityFixture(minimal),x=e.bind('A'),selection=x.selection;e.svc.revoke(x.token);
    const fresh=e.bind('B','空手',10,x.owner,selection);
    // Rejecting reuse or creating a different immutable selection are both valid.
    assert.ok(fresh.token==null || fresh.token.selection!==selection);
    assert.equal(e.svc.execute(e.u,selection,'空手'),false);assert.equal(x.owner.commits,0);
  });
  test('E4 explicit revoke cuts owner and callback references; repeated revoke is inert',variant,()=>{
    const e=capabilityFixture(minimal),x=e.bind('A');
    assert.equal(e.svc.revoke(x.token),true);assert.equal(e.svc.revoke(x.token),false);
    assert.equal(x.token.active,false);assert.equal(x.token.owner,null);assert.equal(x.token.unit,null);
    assert.equal(x.token.selection,null);assert.equal(x.token.isValid,null);
    assert.equal(x.token.canExecuteCallback,null);assert.equal(x.token.executeCallback,null);
    assert.equal(x.selection.contextToken,null);assert.equal(x.selection.isContextControl,true);
    assert.equal(e.u.__contextControls,undefined);assert.equal(e.u.__contextControlIdentity,undefined);assert.equal(e.u.__localContext,undefined);
  });
  for(const reason of ['version','dispatcher','mode','cross-unit']) {
    test('E4 stale selection after '+reason+' cannot execute',variant,()=>{
      const e=capabilityFixture(minimal),x=e.bind('A');let actor=e.u;
      if(reason==='version')e.u.version++;
      if(reason==='dispatcher')e.u.dispatcher={publish(){throw new Error('unexpected successor event');}};
      if(reason==='mode')e.u.攻击模式='长枪';
      if(reason==='cross-unit')actor=e.unit();
      assert.equal(e.svc.execute(actor,x.selection,'空手'),false);assert.equal(x.owner.commits,0);
      assert.equal(x.token.active,true,'identity rejection is a read; lifecycle owner must retire explicitly');
    });
  }
  for(const gate of ['pause','combat','dead','passive-admission','passive-actor','huofeng']) {
    test('E2 context cannot bypass '+gate+' admission',variant,()=>{
      const e=capabilityFixture(minimal),x=e.bind('A');
      if(gate==='pause')e.root.暂停=true;
      if(gate==='combat')e.world.__combatAdmitted=false;
      if(gate==='dead')e.u.hp=0;
      if(gate==='passive-admission'){e.root.GameInput.passiveActive=true;e.root.GameInput.gateOpen=false;}
      if(gate==='passive-actor'){e.root.GameInput.passiveActive=true;e.world.hero={_name:'hero'};}
      if(gate==='huofeng')e.c.HuofengInput.locked=()=>true;
      assert.equal(e.svc.resolve(e.u,'空手'),x.selection);
      assert.equal(e.svc.execute(e.u,x.selection,'空手'),false);assert.equal(x.owner.commits,0);
    });
  }
  test('E2 permission callback reentry cannot acquire a later activation',variant,()=>{
    const e=capabilityFixture(minimal),owner={valid:true,allowed:true,commits:0};
    const selection={名字:'A'},token=e.svc.register(e.u,owner,'空手',10,selection,()=>true,
      ()=>{e.svc.revoke(token);e.bind('B','空手',10,owner);return true;},()=>{owner.commits++;return true;});
    assert.equal(e.svc.execute(e.u,selection,'空手'),false);assert.equal(owner.commits,0);
    assert.equal(e.svc.resolve(e.u,'空手').名字,'B');
  });
  test('E1 simultaneous modes and deterministic priority restoration',variant,()=>{
    const e=capabilityFixture(minimal),low=e.bind('low','空手',1),first=e.bind('first','空手',5),second=e.bind('second','空手',5),other=e.bind('other','长枪',100);
    assert.ok(low.token&&first.token&&second.token&&other.token,'four locally bounded contributions are required by this extension experiment');
    assert.equal(e.svc.resolve(e.u,'空手'),first.selection);assert.equal(e.svc.resolve(e.u,'长枪'),other.selection);
    e.svc.revoke(first.token);assert.equal(e.svc.resolve(e.u,'空手'),second.selection);
    e.svc.revoke(second.token);assert.equal(e.svc.resolve(e.u,'空手'),low.selection);
    assert.equal(other.token.active,true);
  },minimal);
  test('E7 no-context query keeps unit fields and identities unchanged',variant,()=>{
    const e=capabilityFixture(minimal),base=e.skill('base');e.u.主动战技.空手=base;
    const fields=Object.keys(e.u).sort();const reads={};
    const proxy=new Proxy(e.u,{get(target,key){reads[String(key)]=(reads[String(key)]||0)+1;return target[key];}});
    for(let i=0;i<10000;i++)assert.equal(e.svc.resolve(proxy,'空手'),base);
    assert.deepEqual(Object.keys(e.u).sort(),fields);assert.equal(e.validityCalls,0);
    observations[variant+'-no-context-queries']={queries:10000,plainObjectPropertyReads:reads,validityCalls:e.validityCalls,
      note:'Logical source-operation count with plain-object proxy; not MC timings or AVM1 allocation measurement.'};
  });
  test('E7 active queries are read-only and stable; owner retires explicitly',variant,()=>{
    const e=capabilityFixture(minimal),x=e.bind('A');const tokenKeys=Object.keys(x.token).sort(),unitKeys=Object.keys(e.u).sort();
    for(let i=0;i<10000;i++)assert.equal(e.svc.resolve(e.u,'空手'),x.selection);
    assert.deepEqual(Object.keys(x.token).sort(),tokenKeys);assert.deepEqual(Object.keys(e.u).sort(),unitKeys);
    assert.equal(e.validityCalls,10000);assert.equal(x.owner.commits,0);
    const before=e.validityCalls;x.owner.valid=false;for(let i=0;i<20;i++)e.svc.resolve(e.u,'空手');
    assert.equal(x.token.active,true);assert.equal(e.validityCalls-before,20);e.svc.revoke(x.token);
    observations[variant+'-active-queries']={queries:10000,validityCalls:10000,ownerCommits:0,stableSelection:true};
  });
  if(!minimal) {
    for(const change of ['cancelSerial','modeSerial','longGun','pistol','pistol2','actorIdentity','inputObject']) {
      test('E2 permission callback '+change+' invalidates old passive admission',variant,()=>{
        const e=capabilityFixture(),owner={commits:0},selection={名字:'guarded'};e.root.GameInput.passiveActive=true;
        const token=e.svc.register(e.u,owner,'空手',10,selection,()=>true,()=>{
          if(change==='cancelSerial')e.root.GameInput.cancelSerial++;
          if(change==='modeSerial')e.u.__attackModeSwitchSerial++;
          if(change==='longGun')e.u.长枪={};
          if(change==='pistol')e.u.手枪={};
          if(change==='pistol2')e.u.手枪2={};
          if(change==='actorIdentity')e.u.__cf7InputIdentity={};
          if(change==='inputObject')e.root.GameInput={...e.root.GameInput};
          return true;
        },()=>{owner.commits++;return true;});
        assert.ok(token);assert.equal(e.svc.execute(e.u,selection,'空手'),false);
        assert.equal(owner.commits,0);assert.equal(e.root.GameInput.isInputAdmitted(),true);
      });
    }
    test('E4 stale registry object cannot regain identity by being written back',variant,()=>{
      const e=capabilityFixture(),base=e.skill('base');e.u.主动战技.空手=base;
      const A=e.bind('A'),oldRegistry=e.u.__contextControls;e.u.__contextControlIdentity={};
      e.u.__contextControls=oldRegistry;
      assert.equal(e.svc.resolve(e.u,'空手'),base);assert.equal(e.svc.execute(e.u,A.selection,'空手'),false);
      assert.equal(A.token.active,true);const B=e.bind('B');assert.ok(B.token);
      assert.equal(A.token.active,false);assert.equal(e.svc.resolve(e.u,'空手'),B.selection);
      return {scope:'Independent plain-object identity mismatch only; native same-path MovieClip proxy equality remains NOT_RUN.'};
    });
    test('E7 collection has an explicit cap and failed registration is atomic',variant,()=>{
      const e=capabilityFixture(),items=[];for(let i=0;i<4;i++)items.push(e.bind(String(i)));
      const denied=e.bind('overflow');assert.equal(denied.token,null);assert.equal(denied.selection.isContextControl,undefined);
      assert.equal(items[0].token.registry.entries.length,4);
      e.svc.revoke(items[2].token);const accepted=e.bind('replacement');assert.ok(accepted.token);
      assert.equal(items[0].token.registry.entries.length,4);assert.equal(e.svc.resolve(e.u,'空手'),items[0].selection);
    });
    test('E4 a new dispatcher/version reclaims stale registry only at registration',variant,()=>{
      const e=capabilityFixture(),A=e.bind('A');e.u.version++;
      assert.equal(e.svc.resolve(e.u,'空手'),undefined);assert.equal(A.token.active,true);
      const B=e.bind('B');assert.ok(B.token);assert.equal(A.token.active,false);assert.equal(A.token.owner,null);
      assert.equal(e.svc.resolve(e.u,'空手'),B.selection);
    });
    test('E7 four active contributions remain bounded under repeated queries and revocation',variant,()=>{
      const e=capabilityFixture(),items=[];for(let i=0;i<4;i++)items.push(e.bind(String(i),'空手',i));
      const registry=e.u.__contextControls,identity=e.u.__contextControlIdentity;
      for(let i=0;i<10000;i++)assert.equal(e.svc.resolve(e.u,'空手'),items[3].selection);
      assert.equal(e.validityCalls,40000);assert.equal(e.u.__contextControls,registry);assert.equal(e.u.__contextControlIdentity,identity);
      assert.equal(registry.entries.length,4);for(const x of items)e.svc.revoke(x.token);
      assert.equal(registry.entries.length,0);assert.equal(e.u.__contextControls,undefined);assert.equal(e.u.__contextControlIdentity,undefined);
      assert.ok(items.every(x=>x.token.owner===null&&x.token.unit===null&&x.token.registry===null&&x.token.selection===null));
      observations['candidate-four-active-queries']={queries:10000,validityCalls:40000,peakEntries:4,retainedEntriesAfterRevoke:0,
        note:'Bounded logical work/ref-cut assertions only. GC and native frame percentiles remain NOT_RUN.'};
    });
  }
}

function runMutationControls() {
  test('M1 deliberately restored snapshot must be killed by live-base oracle','negative-mutation',()=>
    withSourceMutation('context','M1-stale-snapshot',source=>{
      source=replaceExactlyOnce(source,'priority:priority, sequence:++registry.sequence, selection:selection, isValid:isValid,',
        'priority:priority, sequence:++registry.sequence, selection:selection, isValid:isValid, staleSnapshot:unit.主动战技[mode],');
      return replaceExactlyOnce(source,'token.active = false;',
        'token.unit.主动战技[token.mode] = token.staleSnapshot; token.active = false;');
    },()=>{
      const e=capabilityFixture(),A=e.skill('A'),B=e.skill('B');e.u.主动战技.空手=A;
      const x=e.bind('recall');e.u.主动战技.空手=B;e.svc.revoke(x.token);
      observations['M1-stale-snapshot']={expected:'B',actual:e.u.主动战技.空手.名字};
      assert.equal(e.u.主动战技.空手,B,'independent oracle: a completed control may not restore historic base A');
    }),true);
  test('M2 deliberately retained old token must be killed by successor-identity oracle','negative-mutation',()=>
    withSourceMutation('context','M2-late-old-token',source=>{
      source=replaceExactlyOnce(source,'if (token == null || token.active !== true) return false;','if (token == null) return false;');
      source=replaceExactlyOnce(source,'if (entries.length == 0 && unit.__contextControls === registry && unit.__contextControlIdentity === registry.identity)',
        'if (entries.length == 0)');
      return replaceExactlyOnce(source,'token.unit = token.registry = token.owner = token.selection = null;','token.owner = null;');
    },()=>{
      const e=capabilityFixture(),owner={valid:true,allowed:true,commits:0};e.u.主动战技.空手=e.skill('base');
      const A=e.bind('A','空手',10,owner);e.svc.revoke(A.token);const B=e.bind('B','空手',10,owner);
      e.svc.revoke(A.token);const actual=e.svc.resolve(e.u,'空手');
      observations['M2-late-old-token']={expected:'B',actual:actual.名字,successorTokenActive:B.token.active};
      assert.equal(actual,B.selection,'independent oracle: late A retirement may not remove current B');
    }),true);
  test('M3 deliberately published WeaponSkill must be killed by event oracle','negative-mutation',()=>
    withSourceMutation('input','M3-wrong-normal-event',source=>replaceExactlyOnce(source,
      'result.released = ContextControlService.execute(unit, skill, mode);',
      'result.released = ContextControlService.execute(unit, skill, mode); if (result.released) unit.dispatcher.publish("WeaponSkill", mode);'),()=>{
      const e=capabilityFixture(),x=e.bind('context');e.u.主动战技.空手=e.skill('base');
      const result=e.c.WeaponSkillInputService.updateUnit(e.u,true,true,null,100);
      assert.equal(result.released,true);assert.equal(x.owner.commits,1);
      observations['M3-wrong-normal-event']={expectedEvents:[],actualEvents:e.events};
      assert.equal(e.events.length,0,'independent oracle: context control cannot publish the ordinary skill event');
    }),true);
}


function installReleaseEntry(e,u) {
  e.root.主角函数.释放主动战技=e.c.directRelease;
  const salvo=historicalSalvoRef ? sourceClass(e.c,'salvo','CfxSalvoPatch',historicalSalvoRef) : null;
  if(salvo)salvo.hookHero();
  u.释放主动战技=e.root.主角函数.释放主动战技;
  return salvo;
}
function runAcceptanceCases() {
  test('E2 retired Sam4 wrapper is absent and turret boot remains independent','candidate',()=>{
    assert.equal(fs.existsSync(path.join(repo,sourcePaths.salvo)),false,'retired wrapper is not a production source shell');
    const boot=readSource('ancientBoot',null),turret=readSource('turret',null);
    assert.match(boot,/CfxAncientTurretPatch\.boot\(scope\)/);
    assert.doesNotMatch(boot,/\bCfxBoot\b/);
    assert.doesNotMatch(turret,/\bCfx(?:Salvo|Sbc|Xl2|A24|RocketTrail|BeamLightning)Patch\b/);
  });
  const changes={
    cancel:e=>e.root.GameInput.cancelSerial++, remap:e=>e.root.GameInput.configInc++,
    keyboard:e=>e.root.GameInput.getKeyboardEpoch=()=>2, gate:e=>e.root.GameInput.gateOpen=false,
    inactive:e=>e.root.GameInput.passiveActive=false, newCell:e=>e.root.GameInput={...e.root.GameInput},
    modeRoundTrip:(e,u)=>u.__attackModeSwitchSerial+=2, newLongGun:(e,u)=>u.长枪={},
    pistol:(e,u)=>u.手枪={}, pistol2:(e,u)=>u.手枪2={}, actor:e=>e.world.hero={_name:'hero'},
    identity:(e,u)=>u.__cf7InputIdentity={}, combatOff:e=>e.world.__combatAdmitted=false,
    pause:e=>e.root.暂停=true, newSkill:(e,u)=>u.主动战技.空手=e.skill('other')
  };
  for(const [label,change] of Object.entries(changes))test('E2 '+releaseRoute+' permission rejects '+label,releaseVariant,()=>{
    const e=environment(null),u=e.unit(),a=e.skill('A',{cooldown:100});u.主动战技.空手=a;
    e.root.GameInput.passiveActive=true;installReleaseEntry(e,u);
    a.战技函数.释放许可判定=()=>{change(e,u);return true;};
    const before=snapshot(e,u);
    assert.equal(e.c.WeaponSkillInputService.updateUnit(u,true,true,null,100).released,false);
    assert.deepEqual(snapshot(e,u),before);
  });
  test('E2 script release has no implicit input ticket','candidate',()=>{
    const e=environment(null),u=e.unit(),a=e.skill('A');u.主动战技.空手=a;e.root.GameInput.passiveActive=true;
    a.战技函数.释放许可判定=()=>{e.root.GameInput.cancelSerial++;return true;};
    assert.equal(u.释放主动战技(),true);assert.deepEqual(e.resources.commits,['A']);
  });
  test('E2 SP dirty callback cannot charge after synchronous cancellation','candidate',()=>{
    const e=environment(null),u=e.unit();e.root.GameInput.passiveActive=true;
    u.主动战技.空手=e.skill('A',{cooldown:100});
    e.c.org.flashNight.arki.item.PlayerAssetTransaction.markDirtyRequired=()=>{e.root.GameInput.cancelSerial++;};
    const before=snapshot(e,u);
    assert.equal(e.c.WeaponSkillInputService.updateUnit(u,true,true,null,100).released,false);
    assert.deepEqual(snapshot(e,u),before);
  });
  for(const kind of ['ordinary','unowned-guided','xpml','xpml-reentry'])for(const fault of [false,true])
    test('E3 '+releaseRoute+' '+kind+(fault?' throws':' returns'),releaseVariant,()=>{
      const e=environment(null),u=e.unit(),guided=kind!=='ordinary',owned=kind.startsWith('xpml');
      const initial=e.root.子弹区域shoot传递=()=>1,next=()=>2;
      const a=e.skill(guided?'制导火箭':'ordinary',{atomic:guided,onRelease:()=>{
        assert.equal(e.root.子弹区域shoot传递!==initial,owned&&historicalSalvoRef!=null);
        if(kind==='xpml-reentry')e.root.子弹区域shoot传递=next;
        if(fault)throw Error('injected-release');
      }});
      if(guided)u.攻击模式='长枪';
      if(owned)u.__sam4Xpml21={自机:u,item:u.长枪,版本号:u.version,xpmlDispatcher:u.dispatcher};
      u.主动战技[u.攻击模式]=a;e.root.GameInput.passiveActive=true;installReleaseEntry(e,u);
      const invoke=()=>e.c.WeaponSkillInputService.updateUnit(u,true,true,null,100);
      if(fault)assert.throws(invoke,/injected-release/);else assert.equal(invoke().released,true);
      assert.equal(a.战技函数.__cfxSeq===true,owned&&historicalSalvoRef!=null);
      assert.equal(e.root.子弹区域shoot传递,kind==='xpml-reentry'?next:initial);
      assert.equal(e.events.length,fault?0:1);
    });
  test('E3 real XPML21 descriptor copy through '+releaseRoute+' keeps five effective-frame shots',
      historicalSalvoRef?'historical-wrapper-negative':'candidate',()=>{
    const f=require('./tests/issue462-xpml-a24.cjs').fixture(),{u}=f.actor(),e=environment(null);
    const a=u.主动战技.长枪;a.战技函数={...f.r.主动战技函数.长枪.制导火箭};
    e.c._root=f.r;f.r.主角函数={};e.root=f.r;
    const sender=f.r.子弹区域shoot传递;
    installReleaseEntry(e,u);
    assert.equal(u.释放主动战技(a,'长枪'),true);
    assert.equal(a.战技函数.__cfxSeq===true,historicalSalvoRef!=null);assert.equal(f.r.子弹区域shoot传递,sender);
    f.tick(20);assert.deepEqual(f.shots.map(s=>s.frame),[0,4,8,11,15]);
    assert.equal(u.mp,43);assert.equal(u.长枪.value.shot,5);assert.equal(f.rawTasks.length,0);
  },historicalSalvoRef!=null);
  test('E4 a foreign registry alias cannot revoke the original unit','candidate',()=>{
    const e=capabilityFixture(),a=e.bind('A'),b=e.unit();b._name='unitB';
    b.__contextControls=e.u.__contextControls;b.__contextControlIdentity={};
    const t=e.svc.register(b,{},'空手',10,{名字:'B'},()=>true,()=>true,()=>true);
    assert.equal(t.active,true);assert.equal(a.token.active,true);
    assert.notEqual(b.__contextControls,e.u.__contextControls);assert.equal(e.svc.resolve(e.u,'空手'),a.selection);
  });
  for(const mode of ['chaos','king']){
    test('E4 '+mode+' repeated world identities retire active controls, listeners and tasks','candidate',()=>{
      const e=turretFixture(mode),u=e.u;
      assert.doesNotMatch(readSource('turret',null),/\b_boundUnits\b/);
      let previousUnload,previousGuard;
      for(let i=0;i<64;i++) {
        if(i) {
          u.version++;u.攻击模式='长枪';u.状态='长枪站立';u.man={_parent:u,射击许可标签:true,换弹标签:false};
          u.长枪_引用={_parent:u.man,_visible:true};u.生命周期函数列表=[];u.__ancientTurret={};
          e.ref={自机:u,装备类型:'长枪',inputItem:u.长枪,版本号:u.version,标签名:'long-gun-fixture',
            生命周期函数列表:u.生命周期函数列表,生命周期参数:{},是否为主角:true};
          e.binding.begin(e.ref);e.ref.gunBinding.shotBindings={};e.p.initWeapon(e.ref,{},mode);
          e.binding.startCycle(e.ref,e.p.tick);
          e.advance(100,3);e.c.WeaponSkillInputService.updateUnit(u,false,true,null,e.root.帧计时器.当前帧数);
        }
        const result=e.c.WeaponSkillInputService.updateUnit(u,true,true,null,e.root.帧计时器.当前帧数);
        assert.equal(result?.released,true,'activation '+i);const token=e.ref.controlToken;
        if(previousUnload){previousUnload();previousGuard();}
        assert.equal(token.active,true);assert.equal(e.tasks.size,1);assert.equal(e.callbacks.size,2);
        previousUnload=e.callbacks.get(e.ref.unloadId).fn;previousGuard=e.callbacks.get(e.ref.guardId).fn;
        e.world.__stageReturnWorldIdentity={sequence:i};e.runGuard();
        assert.equal(token.active,false);assert.equal(u.__contextControls,undefined);
        assert.equal(u.__weaponSkillUntilExit,undefined,'world invalidated while deploy F is still held');
        assert.equal(e.tasks.size,0);assert.equal(e.callbacks.size,0);
        assert.equal(e.cooldownTasks.length,0);assert.equal(e.eventCount('TurretRecall'),0);
      }
      return {worldIdentityChanges:64,remainingTasks:e.tasks.size,remainingCallbacks:e.callbacks.size};
    });
    test('E4 '+mode+' retiring a held deployment cannot clear the next hold','candidate',()=>{
      const e=turretFixture(mode),successor={};e.deploy();assert.equal(e.u.__weaponSkillUntilExit,e.ref);
      e.u.__weaponSkillUntilExit=successor;e.world.__stageReturnWorldIdentity={};e.runGuard();
      assert.equal(e.ref.disposed,true);assert.equal(e.u.__weaponSkillUntilExit,successor);
    });
    test('E4 '+mode+' replacing binding before disposal invalidates old recall, keeps fresh base','candidate',()=>{
      const e=turretFixture(mode);e.deploy();e.releaseKey();
      const old=e.ref.activation,oldSelection=old.selection,unload=e.callbacks.get(e.ref.unloadId).fn,before=e.ref.gunBinding;
      const after=e.binding.begin(e.ref);after.shotBindings={};
      assert.equal(e.p.isLive(e.ref),false);assert.equal(e.c.ContextControlService.resolve(e.u,'空手'),e.u.主动战技.空手);
      e.p.initWeapon(e.ref,{},mode);e.binding.startCycle(e.ref,e.p.tick);e.runGuard();unload();
      assert.equal(before.active,false);assert.equal(old.active,false);
      assert.equal(e.ref.gunBinding,after);assert.equal(e.p.isLive(e.ref),true);
      assert.equal(e.callbacks.size,1);assert.equal(e.tasks.size,1);
      assert.equal(e.c.WeaponSkillInputService.releaseUnit(e.u,101,oldSelection,'空手').released,false);
      assert.equal(e.resources.commits.length,0);assert.equal(e.cooldownTasks.length,0);
      assert.equal(e.c.WeaponSkillInputService.updateUnit(e.u,true,true,null,102).released,true);
      assert.deepEqual(e.resources.commits,['base']);assert.equal(e.eventCount('TurretRecall'),0);
    });
    for(const phase of ['deployment','grace','initially-closed'])
      test('E4 '+mode+' respects foreign fire gate during '+phase,'candidate',()=>{
        const e=turretFixture(mode),man=e.u.man,next={};
        if(phase==='initially-closed')man.射击许可标签=false;
        e.deploy();e.releaseKey();
        if(phase==='grace')assert.equal(e.c.WeaponSkillInputService.updateUnit(e.u,true,true,null,101).released,true);
        if(phase!=='initially-closed'){man.__cfxAncientFireOwner=next;man.射击许可标签=false;}
        e.advance(15,1);e.p.tick(e.ref);
        assert.equal(man.__cfxAncientFireOwner??null,phase==='initially-closed'?null:next);
        if(phase==='grace'){e.advance(410,12);e.p.tick(e.ref);}
        e.p.dispose(e.ref,'invalid');
        assert.equal(man.射击许可标签,false);
        assert.equal(man.__cfxAncientFireOwner??null,phase==='initially-closed'?null:next);
      });
    test('E5 '+mode+' '+releaseRoute+' keeps turret recall outside ordinary skill acceptance',releaseVariant,()=>{
      const e=turretFixture(mode),fn=e.u.主动战技.长枪.战技函数;
      const send=e.root.子弹区域shoot传递=()=>1;installReleaseEntry(e,e.u);
      assert.equal(e.deploy().released,true);e.releaseKey();assert.notEqual(fn.__cfxSeq,true);
      e.u.攻击模式='长枪';assert.equal(e.p.canUseLongGun(e.u,mode),false);assert.equal(e.p.useLongGun(e.u,mode),false);
      assert.equal(e.c.WeaponSkillInputService.updateUnit(e.u,true,true,null,102).released,false);
      assert.equal(e.ref.turretOn,true);assert.equal(e.eventCount('WeaponSkill'),1);
      assert.equal(e.eventCount('TurretRecall'),0);assert.equal(e.cooldownTasks.length,0);
      e.u.攻击模式='空手';e.releaseKey();
      assert.equal(e.c.WeaponSkillInputService.updateUnit(e.u,true,true,null,104).released,true);
      assert.equal(e.eventCount('TurretRecall'),1);assert.equal(e.eventCount('WeaponSkill'),1);assert.equal(e.cooldownTasks.length,1);
      assert.equal(e.root.子弹区域shoot传递,send);
    });
  }
}

try {
  if(stage==='baseline'||stage==='all') {runBaselineSlotCases();runFixedSlotTrace('baseline');runCommonCases(baselineRef,'baseline');}
  if(stage==='minimal'||stage==='all'){runCapabilityCases(true);runFixedSlotTrace('minimal-local');}
  if(stage==='candidate'||stage==='all') {runCommonCases(null,'candidate');runCapabilityCases(false);runFixedSlotTrace('candidate');runInputContextCases();runTurretCases();runEventCompatibilityCases();runHudCases();runAcceptanceCases();runMutationControls();}
  const failed=cases.filter(row=>row.status==='FAIL'||row.status==='UNEXPECTED_PASS');
  const receipt={schema:'cfn535-source-differential-v1',baselineRef,historicalSalvoRef,releaseRoute,repo,stage,node:process.version,
    runner:{path:path.relative(repo,__filename),sha256:crypto.createHash('sha256').update(fs.readFileSync(__filename)).digest('hex')},
    adapters:['tools/cf6-soldier-assets/offline/as2-source.js','tools/fire-cadence/timer-source.js'].map(file=>({path:file,
      sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(repo,file))).digest('hex')})),
    evidence:'PRODUCTION_AS2_METHOD_BODY_WITH_EXPLICIT_ADAPTERS_NOT_AVM1',nativeCompile:'NOT_RUN',nativeBehavior:'NOT_RUN',nativePerformance:'NOT_RUN',
    cases:cases.length,passed:cases.filter(row=>row.status==='PASS').length,expectedFailures:cases.filter(row=>row.status==='EXPECTED_FAIL').length,
    unexpected:failed.length,observations,sources:manifests,results:cases};
  if(out){fs.mkdirSync(path.resolve(out),{recursive:true});fs.writeFileSync(path.join(path.resolve(out),'context-control-differential.json'),JSON.stringify(receipt,null,2)+'\n');}
  console.log(JSON.stringify({summary:{cases:receipt.cases,passed:receipt.passed,expectedFailures:receipt.expectedFailures,unexpected:receipt.unexpected,
    nativeCompile:receipt.nativeCompile,nativeBehavior:receipt.nativeBehavior,nativePerformance:receipt.nativePerformance}}));
  process.exitCode=failed.length?1:0;
} finally {fs.rmSync(temporary,{recursive:true,force:true});}
