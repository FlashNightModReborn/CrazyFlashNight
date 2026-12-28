'use strict';

// Production source regression; native AVM1/CS6 validation is a separate gate.
const assert = require('node:assert/strict');
const {createFixture} = require('./source-fixture');
let passed = 0;
const sourceRef = process.argv.includes('--baseline-ref')
    ? process.argv[process.argv.indexOf('--baseline-ref') + 1] : undefined;
function check(value, label) { assert.ok(value, label); passed++; }
function fixture() { return createFixture({sourceRef}); }

if (sourceRef) {
    const f = fixture();
    const e = f.entry();
    f.start([f.wave([e])], () => f.dialogue('AfterStart'));
    check(f.r.暂停 === true && f.world.地图.僵尸型敌人总个数 === 1,
        'baseline reproduces Start dialogue with premature quota registration');
    check(f.facts.events.some(e => e[0] === 'WaveStarted') && f.facts.hud.length === 1,
        'baseline reproduces WaveStarted and W2 while Start dialogue is active');
    const g = fixture();
    g.start([g.wave(),g.wave([g.entry()])]);
    g.world.dispatcher.subscribe('WaveFinished', () => g.dialogue('AfterWave'), null);
    g.sp.finishWave();
    check(g.r.暂停 === true && g.sp.currentWave === 1 && g.world.地图.僵尸型敌人总个数 === 1,
        'baseline reproduces WaveFinished dialogue with next-wave registration');
    console.log(JSON.stringify({mode:'baseline-counterexample',sourceRef,passed,sources:f.rt.sources},null,2));
    process.exit(0);
}

if (!sourceRef) {
    const f = fixture(), run = f.c.StageRunSession;
    run._run = {runId:'run.596', outcome:'active'};
    f.manager.stageInfoList = [f.info, f.info];
    run.handleSync({task:'cmd',action:'stageOutcomeSync',v:5,stageLocation:true});
    run.enterStageLocation(1, 2, true);
    f.start([f.wave([f.entry({Delay:300})], {FinishRequirement:0})], () => f.dialogue('AfterStart'));
    check(f.facts.hud.join() === 'W#|run.596|1|2|enter', 'only the room is known while Start is paused');
    f.c.NativeDialogueService.finishSession();
    f.step();
    check(f.facts.hud[1] === 'W#|run.596|1|2|2|1|1|0|0|0|1|1|single|1|2',
        'real spawner emits a bound single-wave snapshot only after commit');
    // Use the actual clear/close paths. Only presentation hooks and unrelated encounter policies are ports.
    f.manager.stageMode = 'action';
    f.manager.bindStageExit = () => {};
    f.info.basicInfo.Animation = {Load:1};
    const scene = f.c.org.flashNight.arki.scene;
    for (const kind of ['LeeAssaultService','BaseSiegeController','NewcomerRescueController','Cf6MapMechanism'])
        scene[kind] = {interceptClear:() => false};
    scene.WastelandRecruitService = {shouldFinishAtCap:() => false};
    scene.Cf6ExitGuideService = {hasClearCue:() => true};
    scene.DefenseElevatorController = {closeForStage() {}};
    f.c.TargetCacheManager = {findHero:() => f.world.hero};
    f.c.org.flashNight.arki.hud.FocusTargetHudService.endEncounter = () => {};
    f.c.StageManager.prototype.clearStage.call(f.manager);
    check(f.manager.isCleared && f.world.允许通行, 'projection preserves normal passage');
    f.step(30);
    check(f.facts.hud.length === 3 && f.facts.hud[2] === 'W#|run.596|1|2|cleared',
        'clock tick cannot overwrite the cleared state');
    f.manager.closeStage();
    check(f.facts.hud[3] === 'W#|run.596|1|2|leave', 'world close retires only its own location');
}
{
    const f = fixture();
    const gate = f.start([f.wave([f.entry({Delay:300})])], () => f.dialogue('AfterStart'));
    check(f.sp.isActive && gate.wavesStarted && f.sp.hasPendingWave(), 'Start pause leaves a live resume driver');
    check(f.world.地图.僵尸型敌人总个数===0 && f.facts.hud.length===0 && !f.facts.events.some(e=>e[0]==='WaveStarted'),
        'Start pause defers quota, HUD and WaveStarted');
    const pointer=f.wheel.getTimeWheelData().currentPointer;
    f.step(300);
    check(f.sp.tickCount===0 && f.sp.countDownTime===0 && f.wheel.getTimeWheelData().currentPointer===pointer,
        '300 dialogue frames do not advance the real wheel or wave clock');
    let observed = 0;
    f.world.dispatcher.subscribe('AfterStart',()=>{observed++;check(f.sp.hasPendingWave(),'FollowingEvent runs before wave commit');},null);
    const other=f.c.PauseManager.lease(true,'webpanel');
    f.c.NativeDialogueService.finishSession();
    f.step(30);
    check(observed===1 && f.sp.hasPendingWave() && f.facts.births.length===0, 'another claim retains the pending start');
    f.c.PauseManager.releaseLease(other);
    check(f.sp.hasPendingWave(), 'lease release does not synchronously commit a wave');
    f.r.server.gameFrameAdvanced=false;f.step();
    check(f.sp.tickCount===0 && f.sp.hasPendingWave(), 'release inside an inadmissible frame waits for a game frame');
    f.r.server.gameFrameAdvanced=true;f.step();
    check(!f.sp.hasPendingWave() && f.sp.tickCount===1 && f.world.地图.僵尸型敌人总个数===1,
        'first valid game frame commits once without elapsed-time debt');
    check(f.facts.events.filter(e=>e[0]==='Start').length===1 && f.facts.events.filter(e=>e[0]==='WaveStarted').length===1,
        'initialization and start events are once-only');
    check(f.facts.births.length===0,'original delayed entry keeps its remaining delay');
}
{
    const f=fixture();
    f.start([f.wave(),f.wave([f.entry()])]);
    f.world.dispatcher.subscribe('WaveFinished',()=>{f.dialogue('FollowOne');f.sp.finishWave();},null);
    f.world.dispatcher.subscribe('FollowOne',()=>{f.dialogue('FollowTwo');},null);
    f.sp.finishWave();
    check(f.sp.currentWave===0 && f.sp.hasPendingWave() && f.world.地图.僵尸型敌人总个数===0,
        'WaveFinished retains old wave while dialogue is active');
    f.c.NativeDialogueService.finishSession();f.step(60);
    check(f.sp.currentWave===0 && f.r.暂停===true,'FollowingEvent opening a second dialogue keeps the transaction pending');
    f.c.NativeDialogueService.finishSession();
    check(f.sp.currentWave===0,'following chain completes before the next-frame commit');
    f.step();
    check(f.sp.currentWave===1 && f.facts.births.length===1,'released boundary commits and spawns once');
    check(f.facts.events.map(e=>e[0]).join(',')==='Start,WaveStarted,WaveFinished,FollowOne,FollowTwo,WaveStarted',
        'event order preserves WaveFinished -> dialogues -> FollowingEvent -> WaveStarted');
    f.sp.finishWave();
    check(f.facts.clears===0 && !f.sp.isFinished,'last-wave clear also waits for its dialogue');
    f.c.NativeDialogueService.finishSession();f.c.NativeDialogueService.finishSession();f.step();f.step();
    check(f.sp.isFinished && f.facts.clears===1,'last-wave terminal commits exactly once');
}
{
    const f=fixture();
    const pool=new f.c.StageTimePoolController();
    check(pool.initialize(f.rt.plain([{Id:'route',DurationSeconds:60,DisplayName:'route',TimeoutResult:'FailStage'}]),f.rt.plain([['route']])),
        'production TimePool fixture initializes');
    pool.enterStage(0);f.manager.timePoolController=pool;
    f.start([f.wave([f.entry({Quantity:20,Interval:100,Delay:0})],{Duration:10})]);
    f.step(4);const before={ticks:f.sp.tickCount,pointer:f.wheel.getTimeWheelData().currentPointer,
        remaining:pool.getRemainingFrames('route'),clock:f.sp.countDownTime,run:f.facts.runFrames,births:f.facts.births.length};
    f.dialogue();f.step(300);
    check(f.sp.tickCount===before.ticks && f.wheel.getTimeWheelData().currentPointer===before.pointer
        && pool.getRemainingFrames('route')===before.remaining && f.sp.countDownTime===before.clock && f.facts.runFrames===before.run,
        'mid-wave dialogue freezes wheel, wave clock, cross-substage TimePool and run clock');
    f.c.NativeDialogueService.finishSession();f.step();
    check(pool.getRemainingFrames('route')===before.remaining-1 && f.sp.tickCount===before.ticks+1
        && f.facts.births.length-before.births<=5,'resume consumes exactly one frame without a spawn burst');
    f.c.NativeDialogueService.handleAssign(f.rt.plain([['n','','test','ordinary','普通',{},'']]),true);
    f.step();
    check(f.r.暂停===false && pool.getRemainingFrames('route')===before.remaining-2,'ordinary dialogue does not acquire a pause');
}
{
    const f=fixture();
    f.start([f.wave([f.entry({Quantity:20})],{Duration:10})]);
    f.sp.tickCount=29;
    f.facts.onBirth=()=>{f.facts.onBirth=null;f.dialogue();};
    const pointer=f.wheel.getTimeWheelData().currentPointer;
    f.step();
    check(f.facts.births.length===1 && f.sp.countDownTime===0 && f.wheel.getTimeWheelData().currentPointer===pointer,
        'pause acquired inside a spawn prevents later fast tasks, slot, long and clock steps');
    f.c.NativeDialogueService.finishSession();f.step();
    check(f.facts.births.length===1 && f.sp.tickCount===30 && f.sp.countDownTime===1,
        'resume finishes the interrupted frame without rerunning its fast queue');
}
{
    const f=fixture();
    f.start([f.wave()],()=>f.dialogue('CancelledFollow'));
    f.c.NativeDialogueService.cancelActive('scene_teardown');f.sp.close();f.step();
    check(!f.facts.events.some(e=>e[0]==='CancelledFollow') && !f.sp.hasPendingWave(),
        'cancellation consumes no FollowingEvent and close revokes the pending wave');
    const g=fixture();g.start([g.wave()],()=>g.dialogue('StaleFollow'));
    g.world.__stageReturnWorldIdentity={};g.c.NativeDialogueService.finishSession();g.step();
    check(!g.facts.events.some(e=>e[0]==='StaleFollow') && !g.facts.events.some(e=>e[0]==='WaveStarted'),
        'same-path owner replacement cannot receive stale finish or pending wave commit');
    const h=fixture();h.start([h.wave()],()=>h.dialogue('StaleAfterRelease'));
    const id=h.c.PauseManager.subscribe(next=>{if(!next)h.world.__stageReturnWorldIdentity={};},null);
    h.c.NativeDialogueService.finishSession();h.c.PauseManager.unsubscribe(id);
    check(!h.facts.events.some(e=>e[0]==='StaleAfterRelease'), 'owner is rechecked after synchronous claim-release reentry');
}
{
    const f=fixture();f.start([f.wave()],()=>f.dialogue('DisconnectedFollow'));
    f.r.server.isSocketConnected=false;f.c.NativeDialogueService.onTransportDisconnected();f.step();
    check(f.facts.events.filter(e=>e[0]==='DisconnectedFollow').length===1 && !f.sp.hasPendingWave(),
        'existing disconnect finish fallback remains once-only for the same scene');
    const g=fixture();g.start([g.wave([g.entry()])],()=>g.dialogue());g.manager.failStage();
    g.c.NativeDialogueService.cancelActive('stage_failed');g.step();
    check(g.facts.births.length===0 && !g.sp.hasPendingWave(),'stage failure closes pending schedule without quota commit');
}
{
    const f=fixture();
    let hiddenDoorStarts=0;
    const door=f.rt.plain({_name:'door',_x:100,_y:200,Hide:true,Delay:1000,QuantityMax:5,
        僵尸型敌人总个数:0,僵尸型敌人场上实际人数:0,友军场上实际人数:0});
    door.gotoAndPlay=()=>{hiddenDoorStarts++;};f.manager.spawnPoints=[door];
    f.c.StageRunSession.supportsStageHub=()=>false;
    const dialogue=[{Name:'speaker',Title:'',Char:'test',Text:'open gate'}];
    f.start([f.wave([f.entry({SpawnIndex:0})],{Duration:10})],()=>f.stageEvent({Dialogue:dialogue}));
    check(hiddenDoorStarts===0 && door.僵尸型敌人总个数===0 && f.facts.hud.length===0,
        'real StageEvent dialogue holds hidden point animation and old-Host HUD');
    f.c.NativeDialogueService.finishSession();f.step();
    check(hiddenDoorStarts===1 && door.Hide===false && door.僵尸型敌人总个数===1
        && f.facts.hud.length===1 && f.facts.hud[0].startsWith('W1|'),
        'hidden point opens once at commit; legacy Host receives only its original W schema');
    check(f.facts.births.length===0,'hidden point generation delay remains in the actual wheel');
    f.step(35);check(f.facts.births.length===1,'hidden point delayed spawn is retained across resume');
}
{
    const f=fixture();
    f.start([f.wave()],()=>f.stageEvent({Dialogue:[{Name:'speaker',Char:'test',Text:'actor speaks'}],
        Enemy:{spritename:'actor',Name:'speaker',InstanceName:'story_actor',IsHostile:false,Parameters:{},x:10,y:20}}));
    check(f.r.暂停===true && f.facts.births.length===1 && f.world.story_actor!=null,
        'same-event Dialogue+Enemy preserves explicit immediate story actor placement');
    check(f.world.地图.僵尸型敌人总个数===0,'direct story placement does not register ordinary wave quota');
    f.c.NativeDialogueService.cancelActive('test');f.sp.close();
    const g=fixture();g.start([g.wave(),g.wave()]);g.step(60);
    check(g.sp.currentWave===0,'Duration=0 and FinishRequirement=-1 remains event-gated');
    g.stageEvent({Dialogue:[{Name:'speaker',Char:'test',Text:'trigger'}],StageProgress:'ForceFinishWave'});
    g.step(90);check(g.sp.currentWave===0,'ForceFinishWave intent cannot pass through a blocking dialogue');
    g.c.NativeDialogueService.finishSession();g.step(30);
    check(g.sp.currentWave===1,'forced event wave advances on the resumed clock boundary');
    const h=fixture();h.start([h.wave([],{Duration:1})]);h.step(29);
    check(!h.sp.isFinished,'timed event wave retains exact thirty-frame duration');h.step();
    check(h.sp.isFinished && h.facts.clears===1,'timed event wave reaches one terminal at thirty frames');
}
{
    const f=fixture();f.sp.prepareScene(f.info);
    f.world.dispatcher.subscribe('FinishDialogue',()=>f.stageEvent({StageProgress:'Finish'}),null);
    f.stageEvent({Dialogue:[{Name:'speaker',Char:'test',Text:'finish after this'}],
        FollowingEvent:{EventName:'FinishDialogue'}});
    check(!f.facts.events.some(e=>e[0]==='StageFinished'),'authored FollowingEvent does not terminate during dialogue');
    f.c.NativeDialogueService.finishSession();f.c.NativeDialogueService.finishSession();
    check(f.facts.events.filter(e=>e[0]==='StageFinished').length===1,'real StageEvent FollowingEvent commits authored finish once');
}
{
    const f=fixture();let opened=0;
    const door=f.rt.plain({_name:'door0',Hide:true,Delay:1000,QuantityMax:5,_x:100,_y:200,
        僵尸型敌人总个数:0,僵尸型敌人场上实际人数:0,友军场上实际人数:0});
    door.gotoAndPlay=()=>{opened++;f.dialogue('DoorReady');};
    f.manager.spawnPoints=[door];
    f.start([f.wave(),f.wave([f.entry({SpawnIndex:0}),f.entry()])]);
    f.sp.finishWave();
    check(f.sp.currentWave===0 && f.sp.hasPendingWave() && opened===1 && door.僵尸型敌人总个数===1
        && f.world.地图.僵尸型敌人总个数===0 && f.facts.hud.length===1,
        'synchronous hidden-door pause suspends the cold start cursor before later quotas and HUD');
    f.step(90);
    check(opened===1 && f.facts.births.length===0 && f.sp.currentWave===0,
        'pending hidden-door continuation cannot spawn or reopen during dialogue');
    f.c.NativeDialogueService.finishSession();f.step();
    check(opened===1 && door.僵尸型敌人总个数===1 && f.world.地图.僵尸型敌人总个数===1
        && f.sp.currentWave===1 && !f.sp.hasPendingWave() && f.facts.hud.length===2,
        'resume schedules the prepared entry and remaining entries without double registration');
}
{
    const f=fixture();
    f.start([f.wave([f.entry({Quantity:-1})])]);
    check(f.facts.failures===1 && !f.sp.isActive && !f.sp.hasPendingWave()
        && f.facts.hud.length===0 && !f.facts.events.some(e=>e[0]==='WaveStarted'),
        'invalid task causing failStage during registration cannot leak HUD or WaveStarted');
    const g=fixture();g.start([g.wave(),g.wave()]);
    g.c.org.flashNight.arki.scene.Cf6Type61Service.finishField=()=>g.sp.close();
    g.sp.finishWave();
    check(!g.sp.isActive && !g.facts.events.some(e=>e[0]==='WaveFinished'),
        'retirement during field completion cannot dispatch into a cleared or replacement world');
}
{
    const f=fixture();
    f.world.dispatcher.subscribe('WaveStarted',()=>f.dialogue('StartedDone'),null);
    f.start([f.wave([f.entry()])]);f.step(60);
    check(!f.sp.hasPendingWave() && f.sp.tickCount===0 && f.facts.births.length===0,
        'WaveStarted dialogue freezes the committed wave without retaining a false start fence');
    f.c.NativeDialogueService.finishSession();f.step();
    check(f.facts.births.length===1 && f.facts.events.filter(e=>e[0]==='WaveStarted').length===1,
        'WaveStarted dialogue resumes without a repeated WaveStarted or registration');
    const g=fixture();g.start([g.wave([g.entry()])],()=>g.dialogue());
    g.c.NativeDialogueService.finishSession();g.world.__stageIntroExecutionHeld=true;g.step();
    g.world.__stageIntroExecutionHeld=false;g.world.__combatAdmitted=false;g.step();
    g.world.__combatAdmitted=true;g.world.__playerSceneGate.ready=false;g.step();
    check(g.sp.hasPendingWave() && g.facts.hud.length===0,
        'pending start respects intro execution, combat admission and ready gate after dialogue');
    g.world.__playerSceneGate.ready=true;g.step();
    check(!g.sp.hasPendingWave() && g.facts.births.length===1,
        'restored existing admission gates allow the original pending start exactly once');
}

console.log(JSON.stringify({mode:'candidate-source-regression',passed,evidence:'production AS2 source bodies; not CS6/AVM1'},null,2));
