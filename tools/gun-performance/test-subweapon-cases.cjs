'use strict';
// node tools/gun-performance/test-subweapon-cases.cjs
// Real item and shell XML, AS2 loading/dispatch/pay/reload and ejection.
// Stand-ins for the timeline, bullet factory, world transform and FX backends.
const {execFileSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createRuntime,ROOT}=require('../cfn-396/as2-source-runtime');
const {file,loadStore}=require('./test-visual-fixture.cjs');
const read=p=>fs.readFileSync(path.join(ROOT,p),'utf8');
const py=[
    'import runpy,json,xml.etree.ElementTree as ET',
    'from pathlib import Path',
    'src=runpy.run_path("tools/fire-cadence/balance-extract.py")',
    'cases=src["node_value"](ET.parse("data/items/bullets_cases.xml").getroot())',
    'print(json.dumps([src["extract"](Path.cwd())["subweapons"],cases]))'
].join('\n');
const [items,bullets]=JSON.parse(execFileSync('python',['-B','-X','utf8','-c',py],{cwd:ROOT,encoding:'utf8'}));
const rt=createRuntime({transformSource:s=>s.replace(/#include "\.\.\/macros\/([^"]+)"/g,
    (_,m)=>read('scripts/macros/'+m).replace(/^\uFEFF/,''))});
const c=rt.context, root=c._root, store=loadStore(rt);
const raw=fs.readFileSync(file,'utf8');
assert.ok(store.install(raw));
const base='scripts/类定义/org/flashNight/arki/',shot=base+'unit/Action/Shoot/',loader=base+'bullet/BulletComponent/Loader/';
const source='scripts/逻辑/战斗系统/战斗系统_fs_lsy_aka_重写子弹生成逻辑.as';
assert.match(read(source),/ShellSystem\.launchShell\(bulletInstance, shootX, shootY, xscale, false, shooter, Obj, shotReceipt\);/);
c.XMLParser={configureDataAsArray:v=>v==null?[]:Array.isArray(v)?v:[v]};
c.ServerManager={getInstance:()=>({sendServerMessage:v=>rt.logs.push(v)})};
c.ObjectUtil={cloneFast:structuredClone,clone:structuredClone};
const xml=rt.plain(bullets), ShellLoader=rt.load(loader+'ShellLoader.as');
const resolver=rt.load(loader+'ChainBulletConfigResolver.as');
resolver.scheduleItemAudit=()=>{};
const basic=new ShellLoader(), result={shellData:{},attributeData:{}};
for(const b of xml.bullet) {
    const entry=basic.load({shell:b.shell||{}});
    if(entry) result.shellData[b.name]=entry;
}
resolver.resolve(xml,result);
assert.equal(result.shellData.榴弹,undefined);
assert.equal(items.filter(({data})=>result.shellData[data.bullet]).length,5);
rt.load(base+'item/equipment/SubweaponDataUtil.as');
const S=rt.load(shot+'LongGunSubWeaponCore.as');
c.Vector=class {};
const W=rt.load(shot+'WeaponFireCore.as');
const shell=rt.load(base+'bullet/BulletComponent/Shell/ShellSystem.as');
const calls=[];
let stock=50, paid=true, disabled=false;
c.ItemUtil={isMaterial:()=>true,isInformation:()=>false,getTotal:()=>stock,singleContain:()=>true,singleSubmit:()=>paid};
c.Stage={width:1400,height:900};
root.暂停=false;
root._agentHarnessActive=true;
root.gameworld={globalToLocal(p){p.x-=15;p.y-=40;},_xscale:100,_x:0,_y:0};
root.玩家信息界面={刷新mp显示(){},玩家必要信息界面:null};
root.控制目标='hero';
c.ShootCore={isPresentationControlled:()=>false,claimDirectCadence:()=>({}),finishCadence(){},subweaponParams:{}};
rt.setPackage('org.flashNight.arki.unit.Action.Shoot.ShootCore',c.ShootCore);
rt.setPackage('org.flashNight.arki.skill.SkillFeaturePolicy',{isEnabled:()=>false});
rt.setPackage('org.flashNight.arki.render.CombatFxBridge',{
    consumeShellWithoutProjection:()=>disabled,tryShell(...args){calls.push(args);return true;}
});
rt.setPackage('org.flashNight.arki.render.VisualRandom',{
    eventSeed:()=>0,getEngine:()=>({randomFloat:(a,b)=>(a+b)/2,randomFloatOffset:()=>0})
});
rt.setPackage('org.flashNight.arki.render.WorkerProjectionPolicy',{isNone:()=>false});
shell.shellMap=result.shellData;
shell.initialized=shell.isUpdateLoopRunning=true;
shell.maxShellCount=200;
for(const id of ['榴弹弹壳','能量霰弹弹壳']) shell.shellPools[id]={getObject:()=>({swapDepths(){}})};
c.WeaponAmmoRuntime={ensure(){},ghostMultiplier(){return 1;}};
c.WeaponSpreadRuntime={applyShot(){}};
c.RayVisualBridge={captureShot(){}};
const grenades=['MMP80','M4A1改','M203榴弹发射器','下挂金属风暴榴弹发射器',
    'AK74战术版','M4A1战术版','DD MK18战术版'];
const outputs=()=>calls.length+shell.activeShells.length;
function sample(name,side=1) {
    const {data}=items.find(e=>e.data.name===name);
    const rule=store.subweapon(name);
    const hero=root.gameworld.hero={_parent:root.gameworld,_name:'hero',hp:100,mp:100,
        攻击模式:'长枪',状态:'长枪站立',长枪:{name:'fixture',value:{shot:4}},__gunShotBindings:{},
        被动技能:{},_xscale:side*100,装备枪械威力加成:0};
    const man=hero.man={_parent:hero,__gunPoseToken:{长枪:{rounds:0}},子弹属性:{},
        射击许可标签:true,换弹标签:false,commitGunPoseShot(k){assert.equal(k,'长枪副武器');}};
    const skin=hero.长枪_引用={_parent:{},__gunAtlasId:rule?.skin||'枪-长枪-测试',__dressupPlacementIdentity:{},
        localToGlobal(p){p.x=555+side*p.x*.32;p.y=315+p.y*.32;},
        globalToLocal(p){p.x=(p.x-555)*side/.32;p.y=(p.y-315)/.32;}};
    const tip=skin.枪口位置={_parent:skin,_x:200,_y:100};
    man.枪={枪:{装扮:skin}};
    const rig=skin.__gunParts={modOwner:hero.长枪,modSlot:'长枪',skin,id:skin.__gunAtlasId,
        owner:skin.__dressupPlacementIdentity,stamp:{},modStamp:{},displayDx:3,displayDy:-2,
        caseArt:{kind:data.bullet,弹壳:'TEST_PRIMARY_ONLY'},profile:{anchors:{
            ejectionPort:{x:142,y:87},modSockets:{underbarrelRail:{mountPoint:{x:31,y:34}}}}}};
    rig.root={_parent:skin._parent,__atlasOwner:rig.owner,__gunArtGeneration:rig.stamp};
    rig.barrel={_parent:rig.root};
    const carrier={_parent:side>0?rig.root:rig.barrel,__gunGearOwner:rig.modStamp};
    const module={_parent:carrier};
    rig.modLayer={__subStamp:rig.modStamp,__subWeapon:name,__subPort:{_parent:module,
        localToGlobal(p){p.x=58;p.y=12;skin.localToGlobal(p);}}};
    // Empty hitBehavior models an untyped AVM1 missing member on read.
    assert(S.configureUnit(hero,{subweapon:rt.plain({hitBehavior:{},...data}),weapontype:'突击步枪',data:{}}));
    const props=S.prepareManBulletProps(hero,man);
    assert.equal(props.子弹种类,data.bullet);
    S.setFiredCount(hero,0);
    hero.dispatcher={publish(event,actor,weapon,marker,attrs,fired){
        assert.equal(event,'processShot');
        assert.equal(weapon,'长枪副武器');
        assert.equal(marker,tip);
        W.updateMuzzlePosition(hero,marker,attrs);
        fired.value.shot++;
    }};
    let omit=false,noShell=false;
    root.子弹区域shoot传递=function(obj,receipt) {
        assert.equal(obj,man.副武器子弹属性);
        assert.equal(shell.locateSkin(hero,obj,receipt),null);
        assert.equal(shell.locateSkin(hero,man.子弹属性,man.__gunPoseToken.长枪),skin);
        if(receipt){assert.equal(receipt,man.__gunPoseToken.长枪副武器);receipt.rounds=omit?0:1;}
        const bullet={子弹种类:obj.子弹种类,霰弹值:side>0?1:obj.霰弹值,flags:obj.子弹种类.includes('纵向')?128:0,noShell};
        shell.launchShell(omit?null:bullet,obj.shootX,obj.shootY,hero._xscale,false,hero,obj,receipt);
    };
    const fire=(options={})=>{
        omit=!!options.omit;noShell=!!options.noShell;
        return hero.长枪副武器射击(tip,props);
    };
    return {hero,man,rig,skin,data,rule,fire,props,probe:()=>shell.inspectSubweapon(hero)};
}
function check(name,side) {
    const {hero,rule,fire,probe}=sample(name,side);
    const mode=rule.mode;
    if(grenades.includes(name)){
        assert.equal(rule.casing,'榴弹弹壳');
        assert.equal(mode,grenades.indexOf(name)<4?'reload':'shot');
    }
    const a=outputs();
    assert(fire(),name);
    assert.equal(hero.长枪.value.shot,4);
    assert.equal(hero.长枪副武器.value.shot,1);
    assert.equal(outputs()-a,mode==='shot'?1:0);
    assert.equal(probe()?.when,mode==='reload'?'held':mode,name);
    assert.equal(probe().pending,mode==='reload'?1:0);
    const n=name==='下挂冲锋枪'?6:1;
    if(mode==='reload'){
        stock=0;
        assert.equal(S.reloadManual(hero),false);
        stock=50;
        paid=false;
        assert.equal(S.reloadManual(hero),false);
        paid=true;
        assert.equal(outputs()-a,0);
        assert.equal(probe().pending,1);
    }
    assert(side>0?S.reloadManual(hero):S.reloadLinked(hero));
    assert.equal(S.reloadLinked(hero),false);
    assert.equal(hero.长枪副武器.value.shot,0);
    const q=probe();
    assert.equal(q.pending,0);
    assert.equal(q.name,name);
    assert.equal(q.when,mode);
    if(mode==='none') {
        assert.equal(outputs(),a);
        assert.equal(q.total,0);
        return;
    }
    assert.equal(q.port,rule.skin?'native':'mod');
    assert.equal(q.requests,1);
    assert.equal(q.total,n);
    assert.equal(q.count,n);
    assert.equal(q.kind,rule.casing);
    assert.equal(outputs(),a+1);
    let mat,x,y;
    if(mode==='shot'){
        const call=calls.at(-1);
        [mat,x,y]=call;
        assert.equal(call[4],n);
    } else {
        const casing=shell.activeShells.at(-1);
        ({弹壳种类:mat,_x:x,_y:y}=casing);
        assert(casing.垂直速度>0&&casing.垂直速度<4&&casing.水平速度*side<0);
    }
    assert.equal(mat,rule.casing);
    assert(Math.abs(x-(540+side*((rule.x??58)+3)*.32))<.001,name);
    assert(Math.abs(y-(275+((rule.y??12)-2)*.32))<.001,name);
    S.setFiredCount(hero,hero.长枪副武器状态.capacity);
    assert.equal(fire(),false);
    assert(S.reloadManual(hero));
    assert.equal(outputs(),a+1,'initial empty magazine cannot create cases');
}
const counts={shot:0,reload:0,none:0};
for(const {data} of items) {
    counts[store.subweapon(data.name).mode]++;
    for(const side of [1,-1])check(data.name,side);
}
assert.deepEqual(counts,{shot:8,reload:5,none:8});

// Simulate both interrupted and committed timeline events. Only real shots
// become spent cases, even when another feature draws on the loaded group.
for(const name of ['下挂金属风暴榴弹发射器','下挂转轮霰弹枪']) {
    const {fire,hero,man,rig,probe}=sample(name);
    const a=outputs();
    for(let i=0;i<3;i++) assert(fire());
    assert.equal(probe().pending,3);
    S.setManualReloadRequest(man);
    S.clearReloadRequest(man);
    assert.equal(S.commitReloadRequest(man,hero),false);
    assert.equal(outputs(),a);
    const state=hero.长枪副武器状态;
    assert(S.consumeLoadedAmmo(hero,hero.长枪,state,1));
    assert.equal(S.getFiredCount(hero),4);
    rig.modLayer.__subPort.localToGlobal=p=>{p.x=404;p.y=208;};
    S.setLinkedReloadRequest(man);
    assert(S.commitLinkedReloadRequest(man,hero));
    assert(!S.commitLinkedReloadRequest(man,hero));
    assert.equal(outputs(),a+3);
    assert.equal(probe().total,3);
    assert.equal(probe().requests,1);
    assert.equal(probe().pending,0);
    assert(Math.abs(shell.activeShells.at(-1)._x-(404-15+3*.32))<.001);
    assert(!Object.keys(hero.长枪.value).some(k=>k.includes('case')));
    assert(fire());
    assert(S.reloadLinkedFree(hero));
    assert.equal(outputs(),a+3);
    assert.equal(probe().pending,0);
}
for(const patch of ['omit','noShell','owner','virtual','stale','projection','free','generation']) {
    const {fire,hero,skin,probe}=sample('M203榴弹发射器');
    const a=outputs();
    assert(fire({[patch]:true}));
    if(patch==='owner') hero.长枪={value:{shot:0}};
    if(patch==='virtual') hero.长枪副武器={name:'M203榴弹发射器',value:{shot:1}};
    if(patch==='stale') skin.__dressupPlacementIdentity={};
    if(patch==='projection') disabled=true;
    if(patch==='generation') assert(store.install(raw));
    assert(patch==='free'?S.reloadLinkedFree(hero):S.reloadManual(hero));
    disabled=false;
    assert.equal(outputs(),a,patch);
    assert.equal(probe()?.pending||0,0);
}
for(const patch of ['stamp','name','carrier','detached']) {
    const {rig,fire,probe}=sample('下挂霰弹枪');
    const layer=rig.modLayer;
    if(patch==='stamp') layer.__subStamp={};
    if(patch==='name') layer.__subWeapon='M203榴弹发射器';
    if(patch==='carrier') layer.__subPort._parent._parent.__gunGearOwner={};
    if(patch==='detached') layer.__subPort._parent._parent._parent={};
    assert(fire());
    assert.equal(probe().port,'rail');
    assert.equal(calls.at(-1)[1],540+(31+3)*.32);
}
{
    const {hero,fire,props,man,probe}=sample('AK74战术版');
    const a=outputs();
    const launch=template=>shell.launchShell({子弹种类:'榴弹',flags:0},1,2,100,false,hero,template,null);
    launch(props);
    launch({...props});
    assert.equal(outputs(),a,'unarmed secondary template and skill must not borrow the rule');
    root._agentHarnessActive=false;
    assert(fire());
    assert.equal(probe(),null);
    assert.equal(hero.长枪副武器状态.__caseProbe,undefined);
    assert.equal(outputs(),a+1);
    root._agentHarnessActive=true;
    launch(man.子弹属性);
    assert.equal(calls.at(-1)[0],'TEST_PRIMARY_ONLY');
    assert.equal(calls.at(-1)[1],540+(142+3)*.32);
    assert.equal(result.shellData.榴弹,undefined);
}
{
    assert(store.install(raw.replace(/^([^\t]+\t\d+)\t[^\n]+/,'$1')));
    const a=outputs();
    const {fire,hero}=sample('M203榴弹发射器');
    assert(fire());
    assert(S.reloadManual(hero));
    assert.equal(outputs(),a);
    assert(sample('下挂霰弹枪').fire());
    assert.equal(outputs(),a+1);
    assert.equal(calls.at(-1)[0],'霰弹弹壳');
}
console.log('PASS secondary shell routing',{...counts,grenades:grenades.length,directions:2});
