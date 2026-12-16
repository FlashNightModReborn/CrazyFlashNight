'use strict';
// Real controller begin -> natural clock callback -> root loader -> finish ->
// shared death/unload. Native display, initialization metadata, RNG and heal
// query are ports. This is source execution, not an AVM1 playtest.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const cp = require('node:child_process');
const crypto = require('node:crypto');
const {fixture} = require('./test-wave-capacity-lifecycle');
const {ROOT} = require('../cfn-396/as2-source-runtime');
const {functionBody, eraseTypes} = require('../cf6-soldier-assets/offline/as2-source');
const FILE = 'scripts/类定义/org/flashNight/arki/unit/UnitAI/Custom/ArmorBreakZombieController.as';
const BASE = '0f9229fa13f1777dd849354b5f804e9a22e7989d';
let passed = 0;
const cases = [];
function check(value, label) { assert.ok(value, label); passed++; }

function prepare(mode) {
    const f = fixture();
    const controller = f.rt.load(FILE);
    f.c.TargetCacheManager.findAlliesInCircle2D = () => [];
    f.c.LinearCongruentialEngine.getInstance = () => ({randomCheckHalf:()=>true,randomIntegerStrict:a=>a});
    f.r.地图元件 = {销毁显示对象(unit, owner) {
        if (unit.__dmOwner === owner) unit.removeMovieClip();
    }};
    if (mode === 'old-controller') {
        const source = cp.execFileSync('git',['show',BASE+':'+FILE],{cwd:ROOT}).toString('utf8');
        const start = source.indexOf('private static function finish(');
        assert.ok(start >= 0);
        let body = functionBody(source.slice(start).replace(/^private static function finish\(/,'member=function('),'member');
        body = eraseTypes(body, ['Error']);
        const open = body.indexOf('{');
        body = body.slice(0,open+1)+'with(ArmorBreakZombieController){'+body.slice(open+1,-1)+'}}';
        controller.finish = vm.runInContext('('+body+')',f.c,{filename:FILE+'@'+BASE});
    }
    f.start([f.wave([f.entry()])]);
    assert.ok(f.spawn());
    const old = f.facts.births[0];
    Object.assign(old, {兵种:controller.KIND,单位编号:71,名字:'兽化改造僵尸',hp:0,
        hp满血值:2000,基本空手攻击力:50,防御力:5,基本防御力:5,
        _x:123,_y:45,Z轴坐标:45,_xscale:-100,方向:'左',身高:180});
    old.gotoAndStop = () => {};
    old.getNextHighestDepth = () => 1;
    old.createEmptyMovieClip = name => {
        const clock = {_parent:old,removeMovieClip(){if(old[name]===this)delete old[name];}};
        old[name] = clock;
        return clock;
    };
    f.facts.onAttach = child => {
        Object.assign(child, {兵种:controller.SUCCESSOR_KIND,version:1,__unitInitializedVersion:1});
        if (child.extra && child.extra.set) Object.assign(child,child.extra.set);
        child.方向改变 = value => {child.方向=value;};
        if (mode === 'retired-successor') {child.hp=0;child.死亡检测({remainMovie:true});}
    };
    if (mode === 'failed-attach') f.facts.attachFails = true;
    controller.initialize(old);
    old.死亡检测({});
    return {f,controller,old,clock:old.__armorBreakClock};
}

for (const mode of ['old-controller','candidate','failed-attach','retired-successor']) {
    const before=passed;
    const {f,controller,old,clock}=prepare(mode);
    check(old.__armorBreakActive && old.hp===1 && f.sp.getEnemyCount()===1,'real begin retains one quota: '+mode);
    f.r.暂停=true;
    for(let i=0;i<40;i++)clock.onEnterFrame();
    check(f.facts.births.length===1 && old.__armorBreakState.age===0,'existing pause freezes armor clock: '+mode);
    f.r.暂停=false;
    for(let i=0;i<controller.SPAWN_DELAY_FRAMES;i++)clock.onEnterFrame();
    if (mode==='failed-attach') {
        check(old.__armorBreakFailed && old.__waveSpawnTicket.released,'real spawn failure retires original ticket');
        check(f.sp.getEnemyCount()===0 && f.facts.xp===1 && f.facts.births.length===1,'failed successor cannot strand pending enemy or award twice');
    } else {
        const child=f.facts.births[1];
        check(child && child.是否为敌人===true && child.产生源===old.产生源,'real root loader preserves successor context: '+mode);
        clock.onEnterFrame();
        if(mode==='old-controller') {
            check(old.__waveSpawnTicket.released && child.__waveSpawnTicket===undefined,'frozen finish omits handoff before noCount retirement');
            child.hp=0;child.死亡检测({});
            check(f.sp.getEnemyCount()===1,'unmodified controller plus new ledger reproduces stranded total');
        } else if(mode==='candidate') {
            check(old.__waveSpawnTicket.released && child.__waveSpawnTicket.committed && !child.__waveSpawnTicket.released,'candidate transfers the same logical admission');
            check(f.sp.getEnemyCount()===1 && f.world.地图.僵尸型敌人场上实际人数===1 && f.facts.xp===1,'retired original does not free living successor');
            child.hp=0;child.死亡检测({});old.removeMovieClip();
            check(f.sp.getEnemyCount()===0 && f.world.地图.僵尸型敌人场上实际人数===0 && f.facts.xp===2,'successor death and late original unload settle once');
        } else {
            check(child.__deathFinalized && old.__waveSpawnTicket.released && !old.__armorBreakFailed,'initialized but retired successor is accepted as terminal handoff');
            check(f.sp.getEnemyCount()===0 && f.world.地图.僵尸型敌人场上实际人数===0 && f.facts.xp===2,'terminal successor and original both retire without phantom total');
        }
    }
    cases.push({mode,passed:passed-before});
}
const result={schema:'cfn451.armor-break-handoff.v1',passed,failed:0,cases,
    baselineController:BASE,productionSource:FILE,
    sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT,FILE))).digest('hex'),
    nativeCompiled:false,nativeExecuted:false,
    counterexampleBoundary:'Frozen controller finish with candidate ledger; not a claim that the old baseline ledger existed'};
const at=process.argv.indexOf('--json-out');
if(at>=0)fs.writeFileSync(process.argv[at+1],JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result,null,2));
