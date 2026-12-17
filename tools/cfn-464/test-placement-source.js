'use strict';

// Production AS2 bodies in Node, not Adobe compilation or AVM1 execution.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {fixture,BASE} = require('./source-fixture');
const ROOT = path.resolve(__dirname,'../..');
const option = name => {const i=process.argv.indexOf(name);return i<0?undefined:process.argv[i+1];};
const cases=[],sources=new Map();let assertions=0;
const check=(value,label)=>{assert.ok(value,label);assertions++;};
const equal=(a,b,label)=>{assert.equal(a,b,label);assertions++;};
const near=(a,b,label)=>check(Number.isFinite(a)&&Math.abs(a-b)<1e-8,label);
function run(name,fn) {
    const before=assertions;const f=fixture();fn(f);
    for(const s of f.rt.sources)sources.set(s.path,s);
    cases.push({name,assertions:assertions-before,status:'PASS'});
    console.log('PASS '+name);
}
function edge(f,index,roll=0) {
    const out=f.c.SpawnPlacementResolver.resolveEdge({},index,f.world,f.manager.environment,roll);
    check(out.candidates<=8,'finite candidate budget');
    if(out.available)check(Number.isFinite(out.x)&&Number.isFinite(out.y)
        &&out.x>=f.r.Xmin&&out.x<=f.r.Xmax&&out.y>=f.r.Ymin&&out.y<=f.r.Ymax,'finite in-band result');
    return out;
}
function safe(f,p) {return Math.abs(p.x-f.world.hero._x)>=160||Math.abs(p.y-f.world.hero.Z轴坐标)>=64;}

run('read-only camera: dimensions, scale, facing, focus, identity, detach', f=>{
    const {camera,world,c,r}=f;const out={};
    equal(camera.getWorldViewport(out),out,'caller result reused');
    equal(out.available,false,'unbound camera unavailable');
    for(const width of [1024,1366])for(const scale of [0.85,1,1.25])for(const facing of [-100,100]) {
        f.pose({width,scale,facing});
        const before={x:world._x,y:world._y,updates:camera.getInstance().getDebugInfo().updateCount,
            focus:camera.getInstance().getDebugInfo().focusDepth};
        camera.getWorldViewport(out);
        equal(out.available,true,'bound viewport');equal(out.followingPlayer,true,'player focus');
        near(out.right-out.left,width/scale,'actual stage width divided by scale');
        near(out.bottom-out.top,(c.Stage.height-64)/scale,'actual world viewport height');
        near(out.left,-world._x/scale,'actual presentation X');near(out.top,-world._y/scale,'actual presentation Y');
        equal(world._x,before.x,'query leaves world X');equal(world._y,before.y,'query leaves world Y');
        equal(camera.getInstance().getDebugInfo().updateCount,before.updates,'query never ticks camera');
        equal(camera.getInstance().getDebugInfo().focusDepth,before.focus,'query never consumes focus');
    }
    const target={_parent:world,_x:2700,_y:500,_xscale:100};
    const handle=camera.pushFocus(target,20,true,5,0,0,0,0,{});
    equal(camera.getWorldViewport(out).followingPlayer,false,'pending remote focus is not player following');
    camera.releaseFocus(handle);equal(camera.getWorldViewport(out).followingPlayer,true,'release restores read-only ownership');
    const identity=world.__stageReturnWorldIdentity;world.__stageReturnWorldIdentity={};
    equal(camera.getWorldViewport(out).available,false,'same-path world with wrong identity rejected');
    world.__stageReturnWorldIdentity=identity;
    const scope=camera.sceneScope(world,identity);camera.releaseScene(world,identity,scope);
    equal(camera.getWorldViewport(out).available,false,'detached camera rejected');
    equal(r.basicZoomScale,1.25,'queries do not mutate zoom');
});

run('edge placement: standing positions, narrow map, sides, detached focus, lines and collision', f=>{
    for(const width of [1024,1366])for(const x of [60,1500,2990])for(const facing of [-100,100]) {
        f.pose({width,x,facing});
        for(const index of [-1,'left','right','front','back']) {
            const p=edge(f,index);equal(p.available,true,'normal legal world always admits');check(safe(f,p),'X/Z exclusion respected');
        }
    }
    f.r.Ymax=450;f.world.hero._y=f.world.hero.Z轴坐标=425;
    f.pose({x:60,z:425});check(edge(f,'left').x>1500,'specified left swaps when too close and opposite safe');
    f.pose({x:2990,z:425});check(edge(f,'right').x<1500,'specified right swaps when too close and opposite safe');
    f.pose({x:1500,z:425});
    equal(edge(f,-1,0).x<1500,true,'default roll zero prefers left');
    equal(edge(f,-1,1).x>1500,true,'default roll one prefers right');
    equal(edge(f,-1,2).x>1500,true,'default roll two prefers right');
    const remote={_parent:f.world,_x:2800,_y:425,_xscale:100};
    f.camera.pushFocus(remote,0,true,5,0,0,0,0,{});f.camera.update();
    f.world.hero._x=60;check(safe(f,edge(f,-1)),'remote camera does not erase real player exclusion');
    f.manager.environment=f.rt.plain({左侧出生线:{x0:-40,x1:100,y0:410,y1:440},右侧出生线:{x0:2850,x1:2900,y0:410,y1:440}});
    f.world.hero._x=1500;
    const line=edge(f,'right');equal(line.x,2875,'authored in-band birth line used');
    let hitCalls=0;f.r.collisionLayer={hitTest(x){hitCalls++;return x>2800;}};
    const clear=edge(f,'right');check(clear.x<2800,'collision blocks preferred side');equal(hitCalls,8,'one hitTest per bounded candidate');
    f.r.collisionLayer=undefined;f.manager.environment={};f.r.Xmax=400;f.world.背景长=400;
    f.world.hero._x=70;
    check(edge(f,-1).x>300,'single-screen map chooses farther valid edge');
    f.world.hero._x=390;check(edge(f,-1).x<100,'narrow right-standing player gets left edge');
});

run('bounded fallback and invalid geometry fail before ledger reservation',f=>{
    f.pose();
    f.r.collisionLayer={hitTest:(x,y)=>!(x===f.world.hero._x&&y===f.world.hero.Z轴坐标)};
    const fallback=edge(f,-1);equal(fallback.available,true,'player legal standing point is finite last resort');
    equal(fallback.x,f.world.hero._x,'extreme fallback does not leave walk band');
    equal(fallback.reason,'interior_fallback','extreme degradation diagnosed');
    f.r.collisionLayer={hitTest:()=>true};equal(edge(f,-1).available,false,'all candidates blocked is not fake success');
    let reservations=0;const reserve=f.c.WaveSpawnLedger.reserve;
    f.c.WaveSpawnLedger.reserve=function(...args){reservations++;return reserve.apply(this,args);};
    f.start([f.wave([f.entry()])]);f.step();
    equal(reservations,0,'no reservation on impossible geometry');equal(f.facts.births.length,0,'no bogus actor');
    equal(f.facts.failures,1,'configuration failure terminates exactly once');f.step(100);equal(f.facts.failures,1,'no retry storm');
});

run('front/back consume live player; front faces final side; explicit points stay exact',f=>{
    f.pose({x:2500,z:425,facing:100});f.r.Ymax=450;
    f.info.basicInfo.PlayerX=-99999;f.info.basicInfo.PlayerY=99999;
    const before=f.c.SpawnPlacementResolver.extremeFallbacks;
    const first=f.sp.spawnEnemy('test','front_live',{},'front',undefined,undefined);
    check(first._x>=50&&first._x<=3000,'front ignores invalid authored player coordinate');
    equal(first.方向,first._x<f.world.hero._x?'右':'左','front faces player');
    f.world.hero._x=2990;
    const left=f.sp.spawnEnemy('test','front_left',{},'front',undefined,undefined);
    check(left._x<f.world.hero._x,'front switches away from unsafe right boundary');equal(left.方向,'右','left-side birth faces right');
    const authored=f.sp.spawnEnemy('test','authored_facing',{方向:'左'},'front',73,421);
    equal(authored.方向,'左','explicit direction retained');equal(authored._x,73,'explicit X retained');equal(authored._y,421,'explicit Y retained');
    f.r.collisionLayer={hitTest(){throw Error('fixed coordinates must not query placement');}};
    const fixed=f.sp.spawnEnemy('test','authored_outside',{},-1,-70,777);
    equal(fixed._x,-70,'existing authored outside X preserved');equal(fixed._y,777,'existing authored outside Y preserved');
    equal(f.c.SpawnPlacementResolver.extremeFallbacks,before,'fixed calls do not become edge fallbacks');
});

run('malformed authored portals fail before reserve or door side effects',f=>{
    let reserves=0,doors=0;
    const reserve=f.c.WaveSpawnLedger.reserve;
    f.c.WaveSpawnLedger.reserve=function(...args){reserves++;return reserve.apply(this,args);};
    f.manager.spawnPoints=[{_name:'bad_point',_x:NaN,_y:425,Identifier:'door',QuantityMax:2,开门(){doors++;}}];
    f.start([f.wave([f.entry({SpawnIndex:0})])]);f.step();
    equal(reserves,0,'malformed numeric point is rejected before reservation');
    equal(doors,0,'malformed point never opens its door');
    equal(f.facts.failures,1,'malformed point ends with one configuration failure');
    check(f.rt.logs.some(s=>String(s).includes('placement:invalid_point')),'specific point error, not birth_not_committed');
});

run('malformed exit door centre fails before reservation',f=>{
    let reserves=0;const reserve=f.c.WaveSpawnLedger.reserve;
    f.c.WaveSpawnLedger.reserve=function(...args){reserves++;return reserve.apply(this,args);};
    f.world.门1={_x:20,_y:425,_width:Infinity,_height:20};
    f.start([f.wave([f.entry({SpawnIndex:'door'})])]);f.step();
    equal(reserves,0,'invalid exit geometry is rejected before reservation');
    equal(f.facts.failures,1,'invalid exit is one explicit configuration failure');
    check(f.rt.logs.some(s=>String(s).includes('placement:invalid_exit_portal')),'specific exit geometry diagnosis');
});

run('portal bias uses finite retries and center; single-axis legacy contract preserved',f=>{
    const resolver=f.c.SpawnPlacementResolver;
    const point={_x:800,_y:500,Identifier:'door',BiasX:40,BiasY:30};
    f.r.collisionLayer={hitTest:(x,y)=>x!==800||y!==502};
    const p=resolver.resolvePoint({},point,2,40,30);
    equal(p.available,true,'point eventually falls back');equal(p.legal,true,'center legal');equal(p.x,800,'center X');equal(p.y,502,'offset retained');
    check(p.candidates<=8,'point retries bounded');
    f.r.collisionLayer={hitTest:()=>true};const blocked=resolver.resolvePoint({},point,2,40,30);
    equal(blocked.legal,false,'blocked center recorded');equal(blocked.x,800,'blocked fixed exit never moved');equal(blocked.y,502,'blocked exit offset exact');
    equal(blocked.reason,'point_center_blocked','blocked center diagnosis');
    f.r.collisionLayer=undefined;
    const single=resolver.resolvePoint({},{_x:800,_y:500,BiasX:40},0,30,0);
    equal(single.x,800,'legacy single-axis bias stays disabled');equal(single.y,500,'single-axis center unchanged');
});

run('Fixed158: original roster preparation and spawn preserve every slot and birth anchor',f=>{
    const file='data/stages/books/cf6-type61.json';const bytes=fs.readFileSync(path.join(ROOT,file));
    sources.set(file,{path:file,sha256:crypto.createHash('sha256').update(bytes).digest('hex')});
    const book=JSON.parse(bytes);let slots=0;const identities=new Set();
    f.sp.spawnPoints=Array.from({length:40},(_,i)=>({_name:'point'+i}));
    f.r.collisionLayer={hitTest(){throw Error('Fixed158 must bypass resolver');}};
    function walk(value) {
        if(!value||typeof value!=='object')return;
        if(value.Parameters&&Array.isArray(value.Parameters.cf6FixedSlots)) {
            const source=f.rt.plain(value);
            for(let ordinal=0;ordinal<source.Parameters.cf6FixedSlots.length;ordinal++) {
                const para=f.rt.plain({});const slot=f.c.Cf6SoldierRoster.prepare(source,ordinal,para);
                const born=f.sp.spawnEnemy('fixed','fixed'+slots,para,source.SpawnIndex,slot.x,slot.y);
                equal(born._x,slot.x,'slot X exact');equal(born._y,slot.y,'slot Y exact');
                equal(born.cf6BirthX,born._x,'birth X anchor exact');equal(born.cf6BirthZ,born._y,'birth Z anchor exact');
                check(born.cf6BirthIdentity!=null,'identity retained');identities.add(born.cf6UnitIdentity);slots++;
            }
            return;
        }
        for(const child of Object.values(value))walk(child);
    }
    walk(book);equal(slots,158,'all runtime fixed seats covered');equal(identities.size,158,'fixed identities bijective');
});

run('mixed fast/normal/long/event births, pause, blocked portal and capacity stay live',f=>{
    const {world,c}=f;let doors=0;
    const point={_name:'portal',_x:50,_y:425,Identifier:'door',QuantityMax:1,开门(){doors++;}};
    f.manager.spawnPoints=f.sp.spawnPoints=[point];f.r.Ymax=450;world.hero._x=50;world.hero.Z轴坐标=425;
    f.info.basicInfo.AllyQuantityMax=1;
    const friendly={兵种名:'ally',名字:'友军',是否为敌人:false};
    f.start([f.wave([f.entry({Quantity:7}),f.entry({Interval:500,Quantity:2,SpawnIndex:0}),
        f.entry({Interval:10000,Quantity:1,SpawnIndex:'back'}),f.entry({Quantity:2,Attribute:friendly})],{FinishRequirement:0})],()=>f.dialogue());
    f.step(120);equal(f.facts.births.length,0,'blocking Start freezes all lanes');equal(doors,0,'no door before transaction');
    c.NativeDialogueService.finishSession();
    let retired=0;
    for(let frame=0;frame<340;frame++) {
        f.step();
        // Real ledger release, no synthetic decrement. Capacity can recover.
        while(retired<f.facts.births.length)c.WaveSpawnLedger.releaseUnit(f.facts.births[retired++],false);
        if(frame===20) {
            const raw=f.rt.plain({spritename:'event_actor',Name:'事件演员',Level:1,x:760,y:425});
            f.stageEvent({Enemy:[raw]});
        }
    }
    equal(f.facts.failures,0,'blocked player does not fail the stage');equal(doors,2,'one door action per ordinary portal birth');
    equal(f.facts.births.length,13,'7 quick + 2 portal + 1 long + 2 allies + 1 event');
    check(f.sp.isFinished||f.manager.isCleared,'normal waves complete after capacity release');
    equal(world.地图.友军场上实际人数||0,0,'ally capacity fully released');
    const total=f.facts.births.length;f.sp.close();f.step(100);equal(f.facts.births.length,total,'teardown cannot resume stale tasks');
});

run('rock dialogue replay: exact fixed cast, quota and honest remaining visibility',f=>{
    const positions=[[1007,434],[1200,437],[1105,452]];
    f.r.Xmax=f.world.背景长=2120;f.r.Ymax=800;
    f.pose({x:400,z:561,width:1024,scale:1});
    f.start([f.wave(positions.map(([x,y],i)=>f.entry({x,y,InstanceName:'rock'+i})))],()=>f.dialogue());
    f.step(300);equal(f.facts.births.length,0,'no preplaced actors are silently enabled');
    equal(f.world.地图.僵尸型敌人总个数,0,'pending Start has no quota debt');
    f.c.NativeDialogueService.finishSession();f.step();
    equal(f.facts.births.length,3,'first active frame commits three actors');equal(f.world.地图.僵尸型敌人总个数,3,'quota conserved');
    for(let i=0;i<3;i++) {
        const born=f.world['rock'+i];equal(born._x,positions[i][0],'actor X not moved');equal(born._y,positions[i][1],'actor Y not moved');
        check(Math.abs(born._x-400)>=607,'left arrival removes original 9-107px X proximity');
    }
    const view=f.camera.getWorldViewport({});
    check(1007>=view.left&&1007<=view.right,'known residual: guitar remains visible at 1024/1x');
    f.pose({width:1366});const wide=f.camera.getWorldViewport({});
    check(positions.every(([x,y])=>x>=wide.left&&x<=wide.right&&y>=wide.top&&y<=wide.bottom),
        'known residual: all three remain visible at 1366/1x');
});

const report={schema:'cfn-464.source-regression.v1',evidenceKind:'production-as2-source-in-node',
    nativeCompiled:false,nativeExecuted:false,assertions,cases,sources:[...sources.values()],
    knownLimitations:['MovieClip aliases, native hitTest and clip event order require FP20/CS6',
        'PlayerX-only rock change reduces proximity; visible fixed spawning remains unresolved']};
const output=option('--json-out');if(output){fs.mkdirSync(path.dirname(path.resolve(output)),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');}
console.log(JSON.stringify({assertions,cases:cases.length,nativeCompiled:false,nativeExecuted:false}));
