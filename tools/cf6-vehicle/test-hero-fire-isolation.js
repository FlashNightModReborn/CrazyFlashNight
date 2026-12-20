'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createSource}=require('../player-stat-refresh/source');
const root=path.resolve(__dirname,'../..'),source=createSource(root);
const baseline=process.argv.includes('--baseline');
const corePath='scripts/类定义/org/flashNight/arki/unit/Action/Shoot/ShootCore.as';
const firePath='scripts/类定义/org/flashNight/arki/unit/Action/Shoot/WeaponFireCore.as';
const results=[];
const coreSource=source.read(corePath).text;
function fixture(marker,combatAdmitted=true){
    const counts={cadence:0,shots:0,events:0,removed:0,ammoChecks:0,projectiles:0};
    const params={shootingStateName:'主手射击中',actionFlagName:'动作A',prefix:'',bulletAttrKeys:['子弹属性'],
        shootBulletAttrKey:'子弹属性',taskName:'keepshooting',playerBulletField:'子弹数',gunPath:'枪.枪.装扮.枪口位置'};
    const unit={__gunShotBindings:{},_name:'hero',攻击模式:'长枪',动作A:true,主手射击中:true,keepshooting:7,
        长枪:{name:'fixture-gun',value:{shot:0}},长枪弹匣容量:30,长枪属性:{interval:50},__pendingFireInterval:0};
    unit.man={射击许可标签:true,是否单发:false,子弹属性:{ammoCost:1},枪:{枪:{装扮:{枪口位置:{}}}},gotoAndPlay(){}};
    unit.dispatcher={publish(name){counts.events++;if(name==='processShot')unit.长枪.value.shot++;}};
    unit.长枪射击=()=>{counts.shots++;unit.长枪.value.shot++;return true;};
    if(marker)unit[marker]={};
    const rootPort={控制目标:'hero',暂停:false,gameworld:{__combatAdmitted:combatAdmitted},
        子弹区域shoot传递(){counts.projectiles++;}};
    const corePort={_paramsCache:{1:{...params,gunPathArray:params.gunPath.split('.'),baseShootFrame:'射击'}},setLaneRecoil(){},scheduleRecoil(){},
        // 本夹具只验证控制权和暂停。允许合法射击通过时序端口，拒绝路径必须在申请前返回。
        getCadence(){counts.cadence++;return {};},prepareCadence(){return true;},
        claimDirectCadence(){counts.cadence++;return {};},exposeCadence(){},finishCadence(){},
        removeStoredTask(core,key){counts.removed++;delete core[key];},
        cleanupLane(core,p){counts.removed++;delete core[p.taskName];core[p.shootingStateName]=false;}};
    const globals={_root:rootPort,ShootCore:corePort,_paramsCache:corePort._paramsCache,Dictionary:{getStaticUID:()=>1},
        TargetCacheManager:{findHero:()=>unit},WeaponAmmoRuntime:{ensure(){counts.ammoChecks++;},ghostMultiplier:()=>1},
        WeaponSpreadRuntime:{applyShot(){}},RayVisualBridge:{captureShot(){}}};
    if(coreSource.includes('function isPresentationControlled('))
        corePort.isPresentationControlled=source.fn(corePath,'function isPresentationControlled(',globals);
    return {counts,params,unit,globals};
}
const markers=[undefined,'__cf6VehicleOwner','__cf6TraversalOwner','__cf6ElevatorPoseOwner'];
for(const marker of markers){
    const f=fixture(marker),run=source.fn(corePath,'function continuousShoot(',f.globals);
    const value=run(f.unit,'长枪',50,f.params,50),denied=!!marker&&!baseline;
    assert.equal(value,!denied);if(!baseline)assert.equal(f.counts.cadence,denied?0:1);assert.equal(f.counts.shots,denied?0:1);
    if(denied){assert.equal(f.unit.keepshooting,undefined);assert.equal(f.unit.主手射击中,false);}
    results.push({path:'continuousShoot',marker:marker||'none',shots:f.counts.shots,
        result:marker&&baseline?'ownership-leak-observed':'expected'});
    if(marker&&baseline){
        f.unit.动作A=false;run(f.unit,'长枪',50,f.params,50);
        assert.equal(f.counts.shots,1);assert.equal(f.unit.keepshooting,undefined);
    }
}
for(const marker of markers){
    const f=fixture(marker),run=source.fn(firePath,'function executeShot(',f.globals);
    const value=run(f.unit,'长枪',f.unit.man.枪.枪.装扮.枪口位置,{子弹散射度:1,站立子弹散射度:1},null),denied=!!marker&&!baseline;
    assert.equal(value,!denied);if(!baseline)assert.equal(f.counts.cadence,denied?0:1);assert.equal(f.counts.projectiles,denied?0:1);
    assert.equal(f.unit.长枪.value.shot,denied?0:1);
    assert.equal(f.counts.ammoChecks,denied?0:1);
    results.push({path:'executeShot',marker:marker||'none',projectiles:f.counts.projectiles,
        result:marker&&baseline?'ownership-leak-observed':'expected'});
}
if(coreSource.includes('_root.gameworld.__combatAdmitted === false')){
    const queued=fixture(undefined,false),direct=fixture(undefined,false);
    const continuous=source.fn(corePath,'function continuousShoot(',queued.globals);
    assert.equal(continuous(queued.unit,'长枪',50,queued.params,50),false);
    assert.equal(queued.counts.shots,0);
    assert.equal(queued.unit.keepshooting,undefined);
    const execute=source.fn(firePath,'function executeShot(',direct.globals);
    assert.equal(execute(direct.unit,'长枪',direct.unit.man.枪.枪.装扮.枪口位置,{子弹散射度:1,站立子弹散射度:1},null),false);
    assert.equal(direct.counts.ammoChecks,0);
    assert.equal(direct.counts.projectiles,0);
    results.push({path:'continuousShoot',marker:'combat-not-admitted',shots:0,result:'expected'},
        {path:'executeShot',marker:'combat-not-admitted',projectiles:0,result:'expected'});
}
// 暂停保留原有连射通道，不推进节奏、不扣弹、不发弹。恢复后只执行一次本帧请求。
if (!baseline) {
    // The target can move after the AI tick but before a queued round. No cadence or ammo cost on rejection.
    for (const contextual of [false,true]) {
        const f=fixture(undefined),api=f.globals.ShootCore;
        api.primaryParams=f.params;
        api.getParamsConfig=()=>f.params;
        let inside=false,calls=0;
        f.unit.unitAI={data:{permitsPrimaryShot(){calls++;return inside;}}};
        const fnName=contextual?'continuousShootAs':'continuousShoot';
        const run=source.fn(corePath,'function '+fnName+'(',f.globals);
        const blocked=contextual?run(f.unit,{params:f.params,weaponType:'长枪',interval:50},50):run(f.unit,'长枪',50,f.params,50);
        assert.equal(blocked,false);
        assert.equal(calls,1);
        assert.equal(f.counts.cadence,0);
        assert.equal(f.counts.shots,0);
        assert.equal(f.counts.removed,1);
        assert.equal(f.unit.长枪.value.shot,0);
        if(!contextual) {
            inside=true;
            assert.equal(run(f.unit,'长枪',50,f.params,50),true);
            assert.equal(calls,2);
            assert.equal(f.counts.shots,1);
        }
        results.push({path:fnName,marker:'ai-aim-before-cadence',result:'expected'});
    }
    for (const pathName of ['continuousShoot','executeShot']) {
        const f=fixture(undefined);
        f.unit.操控编号=-1;
        const queued=pathName==='continuousShoot';
        const run=source.fn(queued?corePath:firePath,'function '+pathName+'(',f.globals);
        const invoke=()=>queued?run(f.unit,'长枪',50,f.params,50):
            run(f.unit,'长枪',f.unit.man.枪.枪.装扮.枪口位置,{子弹散射度:1,站立子弹散射度:1},null);
        f.globals._root.暂停=true;
        assert.equal(invoke(),false);
        assert.equal(invoke(),false);
        assert.equal(f.unit.keepshooting,7);
        assert.equal(f.unit.长枪.value.shot,0);
        assert(Object.values(f.counts).every(n=>n===0),'pause must block all side effects');
        f.globals._root.暂停=false;
        assert.equal(invoke(),true);
        assert.equal(f.counts.cadence,1);
        assert.equal(f.unit.长枪.value.shot,1);
        assert.equal(f.counts.shots+f.counts.projectiles,1);
        results.push({path:pathName,marker:'paused-then-resumed',result:'expected'});
    }
}
const report={schema:'cf6-hero-fire-isolation-source.v1',mode:baseline?'baseline':'fixed',
    evidenceTier:'node-source-extraction',cases:results.length,results,sourceEvidence:source.evidence,
    limits:'Dictionary, cadence, dispatcher, shot and task-removal ports are explicit memory substitutes. This isolates the missing firing ownership check, not the live producer of a stale flag; native scheduling and car phase coverage are separate.'};
const index=process.argv.indexOf('--output');
if(index>=0)fs.writeFileSync(path.resolve(process.argv[index+1]),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({mode:report.mode,cases:results.length,ownershipLeaksObserved:results.filter(r=>r.result==='ownership-leak-observed').length}));
