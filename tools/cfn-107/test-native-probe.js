'use strict';
// Execute the tracked AS2 observer after type erasure. This proves the observer
// and replay oracle, not native AVM1, Host timing, screenshots or game behavior.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {eraseTypes}=require('../cf6-soldier-assets/offline/as2-source');
const {plan,checkTrace,rows,within}=require('./native-probe');
const text=fs.readFileSync(path.join(__dirname,'../../scripts/test-runners/cfn-107/native-pose-probe.as'),'utf8');
const manifest=plan();
let assertions=0,negativeControls=0;
function ok(value,label){assert.ok(value,label);assertions++;}
function bad(fn,label,pattern){assert.throws(fn,pattern,label);assertions++;negativeControls++;}
function fixture(variant='candidate',settings={}) {
  const caseId=settings.caseId || 'standing-longgun';
  const scenario=manifest.cases.find(row=>row.id===caseId);
  const dual=caseId==='dual-persistent',mouse=caseId==='mouse-authority';
  const lines=[],handlers=new Map();
  const dispatcher={subscribe(name,fn,receiver){const list=handlers.get(name)||[];list.push({fn,receiver});handlers.set(name,list);},
    unsubscribe(name,fn){const list=handlers.get(name)||[];handlers.set(name,list.filter(row=>row.fn!==fn));},
    publish(name,...args){for(const row of handlers.get(name)||[])row.fn.apply(row.receiver,args);}};
  const world={__stageReturnWorldIdentity:{},globalToLocal(point){point.x-=10;point.y-=20;}};
  const skin={localToGlobal(point){point.x+=110;point.y+=120;}};
  const muzzle={_parent:skin,_x:20,_y:0,localToGlobal(point){point.x+=130;point.y+=120;}};
  skin.枪口位置=muzzle;
  const pose={ready:true,advances:0,lastAdvanceFrame:-1,samples:0,commits:0,commitsMain:0,commitsSub:0,projectiles:0,
    solves:dual?0:null,poseWrites:dual?null:0,authorPoseWrites:0,guideReads:0,fallbacks:0,
    profileName:'default',profileMinAngle:-30,profileMaxAngle:30};
  const man={__gunPoseToken:variant==='candidate'?{}:null,__gunPoseProbe:variant==='candidate'?pose:null,
    __gunAimBasis:{valid:true},枪:{枪:{装扮:skin}},换弹标签:false};
  const root={gameworld:world,server:{gameFrame:0,currentFrame:0},帧计时器:{当前帧数:0},
    GameInput:{gateOpen:true,snapshot:{keyboardEpoch:1}},暂停:false,
    getNextHighestDepth(){return 1;},createEmptyMovieClip(){return {removeMovieClip(){this.removed=true;}};}};
  const longGun={name:'AK47',value:{shot:0}},primary={name:'M1911',value:{shot:0}},secondary={name:'Glock 18',value:{shot:0}};
  const unit={_parent:world,man,dispatcher,长枪:longGun,手枪:primary,手枪2:secondary,攻击模式:dual?'双枪':'长枪',
    方向:'右',状态:dual?'双枪站立':'长枪站立',Z轴坐标:200,__tacticalMouseAim:mouse,
    __tacticalAimSession:{pointer:{},point:{worldX:400,worldY:100,worldZ:200},lastReason:'scope-auto'},
    __persistentGunAttachCount:variant==='candidate'?1:0};
  const context={_root:root,trace:line=>lines.push(line),getTimer:()=>root.server.currentFrame*33,
    LiteJSON:function(){this.stringifySafe=JSON.stringify;}};
  vm.runInNewContext(eraseTypes(text),context);
  const options={variant,caseId,conditionsKey:scenario.conditionsKey,
    sourceSha:variant==='baseline'?manifest.baselineSha:'a'.repeat(40),maxSamples:scenario.minFrames};
  const observer=root.attachCfn107PoseProbe(unit,'probe-test',options);
  ok(observer,'observer attaches');
  ok(root.attachCfn107PoseProbe(unit,'duplicate',options)===null,'duplicate observer refused');
  const mainLane={busy:false,retired:false,count:0,lastFrame:-1},subLane={busy:false,retired:false,count:0,lastFrame:-1};
  unit._fireCadence_keepshooting=mainLane;unit._fireCadence_keepshooting2=subLane;
  function shot(offhand=false) {
    const slot=dual?(offhand?'手枪2':'手枪'):'长枪',item=unit[slot],lane=offhand?subLane:mainLane;
    dispatcher.publish('processShot',unit,slot,muzzle,
      {shootX:120,shootY:100,shootZ:200,速度X:30,速度Y:0,ZY比例:0,Z偏移:200,
        fixedRotation:0,__tacticalProjection:mouse && unit.__tacticalAimSession.manualValid},item);
    lane.count++;lane.lastFrame=root.server.gameFrame;
    if (!settings.noRigReceipt) {
      pose.commits++;pose.projectiles++;
      if(offhand)pose.commitsSub++;else pose.commitsMain++;
    }
    const state=offhand?'副手射击中':'主手射击中';
    dispatcher.publish('updateBullet',unit,state,9,'field',slot);
    dispatcher.publish('updateBullet',unit,state,9,'field',slot); // duplicate notification
  }
  for(let index=1;index<scenario.minFrames;index++) {
    const gap=settings.gap || 1;
    root.server.currentFrame=root.帧计时器.当前帧数=index*gap;
    root.暂停=!!settings.pause && index>=20 && index<30;
    if(!root.暂停)root.server.gameFrame+=gap;
    pose.ready=!root.暂停;
    if(index===20)unit.方向='左';
    if(index===10)unit.__gunPoseProfile='compact'; // Request is not the already bound profile.
    if(mouse) {
      unit.__tacticalMouseAim=!(settings.disableInsteadOfRevoke && index>=20);
      const valid=index>=2 && (settings.initialInvalidOnly || index<20 || index>=35) && unit.__tacticalMouseAim;
      unit.__tacticalAimSession.manualValid=valid;
      unit.__tacticalAimSession.pointer={valid,pointerEpoch:1,geometryVersion:1,sequence:index};
      unit.__tacticalAimSession.lastReason=valid?'scope-manual':'pointer-unavailable';
    }
    const before=settings.phase==='before' || (settings.phase==='alternating' && index%2===1);
    if(before)observer.sample();
    if(!root.暂停) {
      pose.advances+=settings.advanceStep || gap;pose.lastAdvanceFrame=root.帧计时器.当前帧数;
      pose.samples++;if(dual)pose.solves++;else pose.poseWrites++;
    }
    if(dual && [2,15,30,50].includes(index))shot(!settings.onlyMain && (index===15 || index===50));
    else if(!dual && (index===2 || index===30))shot();
    if(!before)observer.sample();
  }
  const before=lines.length;observer.detach('duplicate');observer.sample();
  ok(before===lines.length,'detach idempotent');
  ok((handlers.get('processShot')||[]).length===0 && (handlers.get('updateBullet')||[]).length===0,'detached subscriptions');
  ok(observer.identities===null && observer.lastToken===null && observer.worldStamp===null,
    'ordinary token registry and captured identities released on detach');
  return {lines,observer,root,unit};
}
const expectation={caseId:'standing-longgun',runId:'probe-test',variant:'candidate'};
const verify=(fixtureValue,caseId='standing-longgun',variant='candidate')=>
  checkTrace(fixtureValue.lines.join('\n'),{...expectation,caseId,variant},manifest);
const f=fixture(),result=verify(f);
ok(result.frames===60 && result.commits===2 && result.attempts===2,'complete actual observer run');
ok(result.muzzleError.max===0 && result.targetVelocityError.max===0 && result.targetZResidual.max===0,'geometry projection recorded');
ok(result.performanceClaim===false,'instrumented timing cannot become performance proof');
ok(result.advanceEvidence.actualFrameStampChecked && result.advanceEvidence.activeFramePhaseAllowance===1,'actual stamp and bounded phase proof');
ok(result.identities.unitId!==result.identities.worldId && result.identities.poseIds.length===1,'separate ordinary object ids emitted');
ok(result.profiles.length===1 && result.profiles[0]==='default','bound profile survives a later compact request');
const baseline=fixture('baseline');
const baselineResult=verify(baseline,'standing-longgun','baseline');
ok(baselineResult.ok && !baselineResult.advanceEvidence.actualFrameStampChecked,'baseline token supported without invented rig counters');
const beforePhase=fixture('candidate',{phase:'before'});
ok(verify(beforePhase).ok,'observer before rig tick is legal');
const alternating=fixture('candidate',{phase:'alternating'});
ok(verify(alternating).ok,'observer changes phase: adjacent count delta of two is legal with two distinct rig stamps');
const skippedSamples=fixture('candidate',{gap:3});
ok(verify(skippedSamples).ok,'skipped observations permit the exact intervening rig frames');
const paused=fixture('candidate',{pause:true});
ok(verify(paused).ok,'legacy rig clock advances through pause while active count and game clock stay stopped');
const dual=fixture('candidate',{caseId:'dual-persistent'}),dualResult=verify(dual,'dual-persistent');
ok(dualResult.laneCoverage.length===2 && dualResult.laneCoverage.every(row=>row.commits===2 && row.rigReceiptCommits===2),
  'both exact slot lanes carry their own actual rig receipt');
const dualRows=rows(dual.lines.join('\n'));
ok(dualRows.some(row=>row.kind==='frame' && row.data.pose.solves>0 && row.data.pose.poseWrites===null),
  'persistent solve count is distinct from Cowboy pose writes');
ok(rows(f.lines.join('\n')).some(row=>row.kind==='frame' && row.data.pose.poseWrites>0 && row.data.pose.solves===null),
  'Cowboy pose writes are not relabeled as solves');
const baselineDual=fixture('baseline',{caseId:'dual-persistent'});
ok(verify(baselineDual,'dual-persistent','baseline').laneCoverage.every(row=>row.rigReceiptCommits===null),
  'baseline proves both cadence lanes without claiming absent physical-creation counters');
const mouse=fixture('candidate',{caseId:'mouse-authority'}),mouseResult=verify(mouse,'mouse-authority');
ok(mouseResult.pointerRevocation && mouseResult.pointerRevocation.revokedSeq>mouseResult.pointerRevocation.validSeq,
  'positive Host sample followed by an enabled-mode withdrawal');
const encode=list=>list.map(row=>'CFN107_POSE\t'+JSON.stringify(row)).join('\n');
const original=rows(f.lines.join('\n'));
bad(()=>checkTrace(encode(original.slice(1)),expectation,manifest),'missing BEGIN');
bad(()=>checkTrace(encode(original.slice(0,-1)),expectation,manifest),'missing END');
bad(()=>checkTrace(encode(original.filter((_,i)=>i!==12)),expectation,manifest),'missing middle frame');
bad(()=>checkTrace(encode([...original.slice(0,5),original[4],...original.slice(5)]),expectation,manifest),'duplicate row');
bad(()=>checkTrace(encode(original),{...expectation,runId:'absent'},manifest),'whole expected run absent');
function mutate(fn,source=original){const copy=JSON.parse(JSON.stringify(source));fn(copy);return encode(copy);}
bad(()=>checkTrace(mutate(list=>{list[0].data.conditionsKey='different';}),expectation,manifest),'condition mismatch');
bad(()=>checkTrace(mutate(list=>{list.at(-1).data.commits++;}),expectation,manifest),'false commit total');
bad(()=>checkTrace(mutate(list=>{list.find(row=>row.kind==='commit').data.attemptSeq=999;}),expectation,manifest),'fake successful emission');
bad(()=>checkTrace(mutate(list=>{list.find(row=>row.kind==='frame').data.pose.pointerValid=true;}),expectation,manifest),'pointer without current authority');
bad(()=>checkTrace(mutate(list=>{list.filter(row=>row.kind==='frame')[5].data.pose.advances+=100;}),expectation,manifest),'advance per-shot mutation');
bad(()=>checkTrace(mutate(list=>{list.find(row=>row.kind==='commit').data.pose.advances++;}),expectation,manifest),
  'same actual rig stamp cannot carry an extra commit-time advance');
bad(()=>checkTrace(mutate(list=>{list.find(row=>row.kind==='frame').data.pose.unitId=99;}),expectation,manifest),'ordinary unit identity mismatch');
bad(()=>checkTrace(mutate(list=>{list.find(row=>row.kind==='frame').data.pose.worldId=99;}),expectation,manifest),'ordinary world identity mismatch');
bad(()=>checkTrace(mutate(list=>{list.filter(row=>row.kind==='frame')[5].data.pose.poseId=1;}),expectation,manifest),'pose cannot alias unit marker');
bad(()=>checkTrace(mutate(list=>{delete list.find(row=>row.kind==='frame').data.pose.lastAdvanceFrame;}),expectation,manifest),
  'missing candidate advance stamp is insufficient evidence');
bad(()=>checkTrace(mutate(list=>{list.find(row=>row.kind==='frame').data.pose.profile=null;}),expectation,manifest),
  'missing bound candidate profile is insufficient evidence');
const onlyMain=fixture('candidate',{caseId:'dual-persistent',onlyMain:true});
bad(()=>verify(onlyMain,'dual-persistent'),'negative control: four main commits cannot qualify two hands',/missing required lane keepshooting2/);
const noReceipt=fixture('candidate',{caseId:'dual-persistent',noRigReceipt:true});
bad(()=>verify(noReceipt,'dual-persistent'),'cadence notifications without per-hand physical receipt cannot qualify candidate',/required lane lacks its actual rig receipt/);
const initialInvalid=fixture('candidate',{caseId:'mouse-authority',initialInvalidOnly:true});
bad(()=>verify(initialInvalid,'mouse-authority'),'negative control: initial unavailability is not revocation',/no withdrawal after a valid Host sample/);
const disabled=fixture('candidate',{caseId:'mouse-authority',disableInsteadOfRevoke:true});
bad(()=>verify(disabled,'mouse-authority'),'turning manual mode off alone does not qualify authority revocation');
ok(mouseResult.manualCommits===1,'only the first shot uses the admitted pointer');
const mouseRows=rows(mouse.lines.join('\n'));
const mouseCheck=fn=>checkTrace(mutate(list=>fn(list.find(row=>row.kind==='attempt').data),mouseRows),
  {...expectation,caseId:'mouse-authority'},manifest);
bad(()=>mouseCheck(a=>a.geometry.boreVelocityError=180),'opposite bore');
bad(()=>mouseCheck(a=>a.geometry.velocityX=-30),'forged angle with backwards velocity');
bad(()=>mouseCheck(a=>a.geometry={}),'missing geometry');
bad(()=>mouseCheck(a=>a.geometry.manualProjection=false),'no manual projection');
bad(()=>mouseCheck(a=>a.pose.pointerValid=false),'pointer only in other frames');
bad(()=>verify(fixture('candidate',{caseId:'mouse-authority',noRigReceipt:true}),'mouse-authority'),'no manual receipt');
const doubleAdvance=fixture('candidate',{advanceStep:2});
bad(()=>verify(doubleAdvance),'negative control: sustained two advances per frame',/one advance per distinct actual rig frame/);
bad(()=>checkTrace(mutate(list=>{
  // Even forged growing rig stamps cannot accumulate a fresh phase allowance.
  for(const row of list) {
    row.rigFrame*=2;
    if(row.data.pose) {
      row.data.pose.advances*=2;
      if(row.data.pose.lastAdvanceFrame>=0)row.data.pose.lastAdvanceFrame*=2;
    }
  }
}),expectation,manifest),'active-frame budget has only one total phase allowance',/advance count exceeds the active-frame window/);
bad(()=>checkTrace(f.lines[0]+'\nCFN107_POSE\t{"v":1,',expectation,manifest),'truncated JSON marker');
bad(()=>within('/repo/tmp','/repo/player-save.json'),'record output cannot escape tmp');
console.log(JSON.stringify({suite:'cfn107-native-observer-source-and-replay',assertions,negativeControls,passed:true,
  evidence:'tracked AS2 observer type erasure + transcript negative oracles; native unrun'}));
