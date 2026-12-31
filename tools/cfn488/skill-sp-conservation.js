'use strict';
// Real release function + real resource/dirty guards, executed with explicit in-memory ports.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const assert=require('node:assert/strict'),vm=require('node:vm');
const {createSource}=require('../player-stat-refresh/source');
const root=path.resolve(__dirname,'../..'),baseline='9ea2a04af6b508eedc337e793954f28b1d137cc8';
const script='scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as';
const marker='_root.主角函数.释放主动战技 =';
const numberPath='scripts/类定义/org/flashNight/arki/unit/Action/Regeneration/ResourceNumber.as';
const assetPath='scripts/类定义/org/flashNight/arki/item/PlayerAssetTransaction.as';
const savePath='scripts/类定义/org/flashNight/neur/Server/SaveManager.as';
const controlPath='scripts/类定义/org/flashNight/arki/unit/Action/Skill/ContextControlService.as';
const source=createSource(root),results=[];
function check(name,fn){try{fn();}catch(error){error.message=name+': '+error.message;throw error;}results.push({name,status:'passed'});}
function build(reader=source,options={}){
    const events=[],counts={permit:0,release:0,publish:0,dirty:0};
    let balance=Object.hasOwn(options,'balance')?options.balance:50,dirty=false;
    const saveOwner={};
    Object.defineProperty(saveOwner,'dirtyMark',{get:()=>options.rejectDirty?false:dirty,set(value){
        events.push('dirty');counts.dirty++;if(options.throwDirty)throw new Error('dirty failure');dirty=value;
        if(options.swappedOwner)r.存档系统={};
    }});
    const r={gameworld:{},帧计时器:{当前帧数:1},存档系统:options.missingOwner?null:saveOwner,服务器:{发布服务器消息:()=>{}}};
    Object.defineProperty(r,'技能点数',{get:()=>balance,set(value){events.push('sp');balance=value;}});
    const org={flashNight:{arki:{unit:{Action:{Regeneration:{}}},skill:{SkillResourceService:{reject:()=>false}},item:{}},
        neur:{Server:{}}}};
    const getInstance=()=>({settingsWriteAllowed:()=>options.writeAllowed!==false,
        assetWritesBlocked:sm.assetWritesBlocked,markDirty:sm.markDirty});
    const sm=source.methods(savePath,['markDirty','markDirtyForOwner','assetWritesBlocked'],
        {_root:r,getInstance,hasProtectedCommit:()=>options.protectedCommit===true,_transfer:null,_dirtyGeneration:0,_dirtyMark:false});
    org.flashNight.neur.Server.SaveManager={getInstance,markDirtyForOwner:sm.markDirtyForOwner};
    org.flashNight.arki.unit.Action.Skill={
        ContextControlService:source.methods(controlPath,['resolve','isCurrent'],{_root:r})};
    const resource=source.methods(numberPath,['finite','nonnegative','reject','canPayMp'],{_root:r,trace:()=>{},isNaN,isFinite,Math});
    org.flashNight.arki.unit.Action.Regeneration.ResourceNumber=resource;
    const markDirty=source.fn(assetPath,'function markDirtyRequired(',{org,_root:r});
    org.flashNight.arki.item.PlayerAssetTransaction={markDirtyRequired:markDirty};
    const skill={消耗mp:10,消耗hp:5,消耗sp:Object.hasOwn(options,'cost')?options.cost:10};
    const unit={攻击模式:'兵器',主动战技:{兵器:skill},浮空:false,_y:50,
        dispatcher:{publish(){events.push('publish');counts.publish++;}}};
    unit._name='hero';unit._parent=r.gameworld;r.gameworld.hero=unit;
    org.flashNight.arki.scene={StageReturnFlow:source.methods(
        'scripts/类定义/org/flashNight/arki/scene/StageReturnFlow.as',['worldIdentity'])};
    let hp=100,mp=100;
    Object.defineProperty(unit,'hp',{get:()=>hp,set(value){events.push('hp');hp=value;}});
    Object.defineProperty(unit,'mp',{get:()=>mp,set(value){events.push('mp');mp=value;}});
    const state={r,unit,skill,events,counts,markDirty,org};
    skill.战技函数={原子释放:options.atomic===true,
        释放许可判定(){events.push('permit');counts.permit++;return options.permit?options.permit(state):true;},
        释放(){events.push('release');counts.release++;return options.release?options.release(state):true;}};
    const release=reader.fn(script,marker,{_root:r,org,Math,isNaN,Number,
        WeaponSkillInputService:{requestSubweaponControl(){events.push('subweapon');return true;}}});
    state.run=()=>release.call(unit);
    return state;
}
function unchangedResources(f){assert.equal(f.unit.hp,100);assert.equal(f.unit.mp,100);assert.equal(f.counts.release,0);assert.equal(f.counts.publish,0);}
let negative;
const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'cfn488-skill-sp-'));
try{
    fs.mkdirSync(path.dirname(path.join(temporary,script)),{recursive:true});
    fs.writeFileSync(path.join(temporary,script),cp.execFileSync('git',['show',baseline+':'+script],{cwd:root,maxBuffer:1024*1024}));
    const old=createSource(temporary);
    check('frozen_release_overwrites_callback_sp_and_never_marks_dirty',()=>{
        const f=build(old,{permit:s=>{s.r.技能点数-=30;return true;}});
        assert.equal(f.run(),true);assert.equal(f.r.技能点数,40);assert.equal(f.counts.dirty,0);
        negative={before:50,callbackSpend:30,skillCost:10,expectedAfter:10,actualAfter:f.r.技能点数,dirtyCalls:f.counts.dirty,
            function:old.evidence.find(x=>x.marker===marker)};
    });
}finally{fs.rmSync(temporary,{recursive:true,force:true});}
for(const delta of [-30,20])check('callback_sp_delta_preserved_'+delta,()=>{
    const f=build(source,{permit:s=>{s.r.技能点数+=delta;return true;}});
    assert.equal(f.run(),true);assert.equal(f.r.技能点数,50+delta-10);
    assert.equal(f.unit.hp,95);assert.equal(f.unit.mp,90);assert.equal(f.counts.dirty,1);
    assert.deepEqual(f.events,['permit','sp','dirty','hp','mp','sp','release','publish']);
});
check('callback_insufficient_sp_rejects_all_framework_consumption',()=>{
    const f=build(source,{permit:s=>{s.r.技能点数=9;return true;}});
    assert.equal(f.run(),false);assert.equal(f.r.技能点数,9);unchangedResources(f);assert.equal(f.counts.dirty,0);
    assert.deepEqual(f.events,['permit','sp']);
});
check('callback_changed_cost_is_charged_once_from_current_balance',()=>{
    const f=build(source,{permit:s=>{s.skill.消耗sp=20;s.r.技能点数=60;return true;}});
    assert.equal(f.run(),true);assert.equal(f.r.技能点数,40);assert.equal(f.counts.dirty,1);
});
check('callback_cost_increase_beyond_balance_rejects_before_any_payment',()=>{
    const f=build(source,{permit:s=>{s.skill.消耗sp=51;return true;}});
    assert.equal(f.run(),false);assert.equal(f.r.技能点数,50);unchangedResources(f);assert.equal(f.counts.dirty,0);
});
for(const [name,value] of [['nan',NaN],['infinite',Infinity],['negative',-1],['fraction',1.5],
    ['unsafe',9007199254740992],['null',null],['boolean',true],['string','50']]){
    check('invalid_callback_balance_'+name,()=>{
        const f=build(source,{permit:s=>{s.r.技能点数=value;return true;}});
        assert.equal(f.run(),false);assert.equal(f.r.技能点数,value);unchangedResources(f);assert.equal(f.counts.dirty,0);
    });
    check('invalid_callback_cost_'+name,()=>{
        const f=build(source,{permit:s=>{s.skill.消耗sp=value;return true;}});
        assert.equal(f.run(),false);assert.equal(f.r.技能点数,50);unchangedResources(f);assert.equal(f.counts.dirty,0);
    });
}
for(const failure of ['missingOwner','rejectDirty','throwDirty','writeBlocked','protectedCommit','swappedOwner'])check('dirty_failure_precedes_all_payment_'+failure,()=>{
    const options=failure==='writeBlocked'?{writeAllowed:false}:{[failure]:true};
    const f=build(source,options);assert.equal(f.run(),false);assert.equal(f.r.技能点数,50);unchangedResources(f);
    assert(!f.events.includes('hp')&&!f.events.includes('mp')&&!f.events.includes('sp'));
});
check('initial_insufficient_balance_never_invokes_permission',()=>{
    const f=build(source,{balance:9});assert.equal(f.run(),false);assert.equal(f.counts.permit,0);unchangedResources(f);
});
check('zero_sp_skill_has_no_save_owner_dependency',()=>{
    const f=build(source,{cost:0,balance:undefined,missingOwner:true});assert.equal(f.run(),true);
    assert.equal(f.r.技能点数,undefined);assert.equal(f.counts.dirty,0);assert.equal(f.unit.hp,95);assert.equal(f.unit.mp,90);
});
check('missing_sp_field_retains_zero_cost_compatibility',()=>{
    const f=build(source,{cost:undefined,missingOwner:true});assert.equal(f.run(),true);assert.equal(f.r.技能点数,50);assert.equal(f.counts.dirty,0);
});
check('atomic_release_keeps_its_own_payment_and_no_framework_double_debit',()=>{
    const f=build(source,{atomic:true,cost:Infinity,release:s=>{s.markDirty(s.r.存档系统);s.r.技能点数-=7;return true;}});
    assert.equal(f.run(),true);assert.equal(f.r.技能点数,43);assert.equal(f.unit.hp,100);assert.equal(f.unit.mp,100);
    assert.deepEqual(f.events,['permit','release','dirty','sp','publish']);
});
check('atomic_rejection_has_no_shared_cost_or_cooldown_publication',()=>{
    const f=build(source,{atomic:true,cost:Infinity,missingOwner:true,release:()=>false});
    assert.equal(f.run(),false);assert.equal(f.r.技能点数,50);assert.equal(f.unit.hp,100);assert.equal(f.unit.mp,100);
    assert.equal(f.counts.dirty,0);assert.equal(f.counts.publish,0);
});
check('subweapon_control_still_bypasses_skill_payment',()=>{
    const f=build();f.skill.isSubweaponControl=true;assert.equal(f.run(),true);assert.deepEqual(f.events,['subweapon']);assert.equal(f.r.技能点数,50);
});
const data=source.read('data/items/equipment_mods/特殊材料_通用.xml');
check('live_seal_skill_configuration_has_ten_sp_cost',()=>assert(/<name>三蝶手稿<\/name>[\s\S]*?<skillname>天启大封印<\/skillname>[\s\S]*?<sp>10<\/sp>/.test(data.text)));
// AS2 'or'/'and' tokens become their JavaScript aliases; literals/comments remain exact.
function logicalAliases(text){return (text.match(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^/"']+|\//g)||[])
    .map(chunk=>/^(?:\/\*|\/\/|"|')/.test(chunk)?chunk:chunk.replace(/\bor\b/g,'||').replace(/\band\b/g,'&&')).join('');}
function debugSp(options={}){
    const f=build(source,options);f.r.cheatFunction={};f.notices=[];f.r.最上层发布文字提示=text=>f.notices.push(text);
    f.org.flashNight.arki.unit.PlayerGrowthRules=source.methods('scripts/类定义/org/flashNight/arki/unit/PlayerGrowthRules.as',['whole'],{isFinite,Math});
    f.r.等级=40;f.r.经验值=40000000;f.r.玩家信息界面={刷新经验值显示(){}};
    f.r.根据等级得升级所需经验=source.fn('scripts/引擎/引擎_lsy_等级与经验值.as','_root.根据等级得升级所需经验 =',{Math,isNaN});
    const body=source.extract('scripts/引擎/引擎_aka_作弊码.as','_root.cheatCode =');
    f.cheat=vm.runInNewContext('('+logicalAliases(body)+')',{_root:f.r,org:f.org,Number,Math,isNaN,parseFloat});
    return f;
}
// Test the actual settings dispatch, including explicit false vs legacy Void handlers.
for(const command of ['#level:0','#level:1.5','#level:-1','#level:6000','#level:NaN','..0','..1.5','#sp:-1','#level:15','..15']) {
    check('panel_growth_command_'+command,()=>{
        const f=debugSp();f.r.cheatCode=f.cheat;
        const api=source.methods('scripts/类定义/org/flashNight/arki/ui/GameSettingsPanelService.as',
            ['executeCheat','hasOnly','classifyCheat','markDirty','trim','startsWith','modeLabel','isChallengeMode','buildCheatHelp','fail'],
            {_root:f.r,SaveManager:{getInstance:()=>({settingsWriteAllowed:()=>true,markDirty(){}})}});
        const valid=command==='#level:15'||command==='..15';
        const result=api.executeCheat({v:1,command,confirmed:true});
        assert.equal(result.success,valid);assert.equal(result.accepted===true,valid);
        if (!valid) assert.equal(result.error,'invalid_payload');
        assert.deepEqual([f.r.等级,f.r.经验值,f.r.技能点数],valid?[15,499908,50]:[40,40000000,50]);
    });
}
for(const [input,expected] of [['0',0],['123',123],['9007199254740991',9007199254740991],['1e3',1000],[' 123 ',123]])
    check('debug_sp_valid_'+input,()=>{const f=debugSp();assert.notEqual(f.cheat('#sp:'+input),false);
        assert.equal(f.r.技能点数,expected);assert.deepEqual(f.events,['dirty','sp']);});
for(const input of ['', '   ', '\t\r\n', '\u3000', 'NaN', 'Infinity', '-1', '1.5', '9007199254740992', 'true', 'broken', '12oops'])
    check('debug_sp_invalid_'+JSON.stringify(input),()=>{const f=debugSp();assert.equal(f.cheat('#sp:'+input),false);
        assert.equal(f.r.技能点数,50);assert.deepEqual(f.events,[]);});
for(const failure of ['missingOwner','rejectDirty','throwDirty','writeBlocked','protectedCommit','swappedOwner'])check('debug_sp_dirty_failure_'+failure,()=>{
    const f=debugSp(failure==='writeBlocked'?{writeAllowed:false}:{[failure]:true});
    assert.equal(f.cheat('#sp:99'),false);assert.equal(f.r.技能点数,50);assert(!f.events.includes('sp'));
});
const evidence={schema:'cfn488.skill-sp-conservation.v1',baseline,passed:results.length,failed:0,
    boundary:'Extracted production release/debug cheatCode/ResourceNumber/whole/markDirtyRequired bodies in Node; memory ports. No AVM1, actual skill container, CS6 compile, or Host durability claim.',
    negativeControl:negative,sources:[...new Map(source.evidence.map(x=>[x.path+'|'+x.marker,x])).values()],
    configuration:{path:'data/items/equipment_mods/特殊材料_通用.xml',sha256:data.hash},results};
const idx=process.argv.indexOf('--json');if(idx>=0)fs.writeFileSync(path.resolve(process.argv[idx+1]),JSON.stringify(evidence,null,2)+'\n');
process.stdout.write(JSON.stringify(evidence,null,2)+'\n');
