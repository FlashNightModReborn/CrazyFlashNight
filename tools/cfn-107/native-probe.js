'use strict';
// No new RPC methods. check/compare/plan are offline; record only reads an
// explicitly named, already running isolated AgentHarness session.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {PipeRpcClient} = require('../cf7-agent/harness-orchestrator');
const {assertAgentSlot} = require('../cf7-agent/player-save-guard');
const prefix = 'CFN107_POSE\t';
const defaultPlan = path.join(__dirname, 'native-plan.json');

function plan(file = defaultPlan) {
  const value = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(value.schema, 'cfn107.native-plan.v1');
  assert.match(value.baselineSha, /^[0-9a-f]{40}$/);
  assert.ok(Array.isArray(value.cases) && value.cases.length > 0);
  assert.equal(new Set(value.cases.map(row => row.id)).size, value.cases.length);
  return value;
}
function rows(text) {
  const result = [];
  for (const line of text.split(/\r?\n/)) {
    const index = line.indexOf(prefix);
    if (index < 0) continue;
    // A malformed/truncated instrumented row is a failure, never silently skipped.
    const row = JSON.parse(line.slice(index + prefix.length));
    assert.equal(row.v, 1, 'probe schema');
    result.push(row);
  }
  return result;
}
function finite(value, label) { assert.ok(typeof value === 'number' && Number.isFinite(value), label); }
function integer(value, label, minimum = 0) { finite(value,label); assert.ok(Number.isInteger(value) && value >= minimum,label); }
function distribution(values) {
  if (!values.length) return {count:0};
  const sorted = values.slice().sort((a,b) => a-b);
  const at = q => sorted[Math.min(sorted.length-1,Math.ceil(q*sorted.length)-1)];
  return {count:sorted.length,min:sorted[0],p50:at(.5),p95:at(.95),p99:at(.99),max:sorted.at(-1)};
}
function checkTrace(text, expectation, manifest = plan()) {
  const scenario = manifest.cases.find(row => row.id === expectation.caseId);
  assert.ok(scenario, 'case must be declared in native-plan.json');
  const run = rows(text).filter(row => row.runId === expectation.runId);
  assert.ok(run.length >= 3, 'expected probe run is missing');
  assert.equal(run[0].kind,'begin','BEGIN required');
  assert.equal(run.at(-1).kind,'end','END required');
  const begin=run[0].data, end=run.at(-1).data;
  assert.equal(begin.caseId,scenario.id,'case identity');
  assert.equal(begin.variant,expectation.variant,'variant identity');
  assert.equal(begin.conditionsKey,scenario.conditionsKey,'same-condition identity');
  assert.match(begin.sourceSha,/^[0-9a-f]{40}$/,'source identity must be captured');
  if (expectation.variant === 'baseline') assert.equal(begin.sourceSha,manifest.baselineSha,'frozen baseline SHA');
  else assert.equal(expectation.variant,'candidate');
  if (expectation.sourceSha) assert.equal(begin.sourceSha,expectation.sourceSha,'exact requested source SHA');
  integer(begin.maxSamples,'maxSamples',1);assert.ok(begin.maxSamples <= 1800);
  assert.equal(begin.identityScope,'run-local-ordinary-objects','explicit identity namespace');
  integer(begin.unitId,'ordinary unit id',1);integer(begin.worldId,'ordinary world id',1);
  assert.notEqual(begin.unitId,begin.worldId,'unit and world are separate ordinary identities');
  const frames=[], attempts=new Map(), committed=new Set(), commits=[];
  const advanceStates=new Map(), identityGenerations=new Map(), profiles=new Set();
  let priorMs=-Infinity, priorGame=-Infinity, priorRig=-Infinity, maximumManId=0, maximumRebuilds=0, maximumPoseId=0;
  let lastPointerValid=null, pointerRevocation=null, advanceObservations=0;
  for (let i=0;i<run.length;i++) {
    const row=run[i];
    assert.equal(row.seq,i+1,'no dropped or duplicated probe records');
    integer(row.systemFrame,'system frame');integer(row.gameFrame,'game frame');integer(row.rigFrame,'rig clock');integer(row.flashMs,'Flash time');
    assert.ok(row.flashMs >= priorMs && row.gameFrame >= priorGame && row.rigFrame >= priorRig,'time cannot regress');
    priorMs=row.flashMs;priorGame=row.gameFrame;priorRig=row.rigFrame;
    assert.ok(['begin','frame','attempt','commit','end'].includes(row.kind),'known record kind');
    if (i>0 && i<run.length-1) assert.ok(row.kind !== 'begin' && row.kind !== 'end','single BEGIN/END');
    const pose=row.data.pose;
    if (pose) {
      assert.equal(pose.unitId,begin.unitId,'unit ordinary identity cannot change inside a run');
      assert.equal(pose.worldId,begin.worldId,'world ordinary identity cannot change inside a run');
      integer(pose.poseId,'ordinary pose id');
      integer(pose.manId,'ordinary man id',1);
      integer(pose.rebuilds,'rebuild count');
      assert.ok(pose.manId>=maximumManId && pose.rebuilds>=maximumRebuilds,'ordinary identities cannot regress');
      maximumManId=pose.manId;maximumRebuilds=pose.rebuilds;
      if (pose.poseId) {
        assert.ok(pose.poseId!==begin.unitId && pose.poseId!==begin.worldId && pose.poseId>=maximumPoseId,
          'pose identity cannot alias another role or revive a retired token');
        const generation=identityGenerations.get(pose.poseId);
        if (generation!=null) assert.equal(pose.manId,generation,'one ordinary token owns one man generation');
        else identityGenerations.set(pose.poseId,pose.manId);
        maximumPoseId=pose.poseId;
      } else assert.equal(pose.tokenSource,'missing','missing pose identity must be explicit');
      for (const field of ['advances','samples','commits','commitsMain','commitsSub','attachCount','projectiles',
          'solves','poseWrites','authorPoseWrites','guideReads','fallbacks'])
        if (pose[field]!=null) integer(pose[field],field);
      if (pose.profile!=null) {
        assert.ok(typeof pose.profile==='string' && pose.profile.length>0,'bound profile name');
        finite(pose.profileMinAngle,'profile min angle');finite(pose.profileMaxAngle,'profile max angle');
        assert.ok(pose.profileMinAngle<=pose.profileMaxAngle,'ordered profile angle window');
        profiles.add(pose.profile);
      }
      if (expectation.variant==='candidate' && pose.ready) {
        integer(pose.advances,'ready candidate advance count');
        integer(pose.lastAdvanceFrame,'ready candidate actual advance frame',-1);
        assert.ok(pose.profile!=null,'ready candidate bound profile is missing');
      }
      if (pose.advances!=null) {
        assert.ok(pose.poseId>0,'advance counter requires an ordinary pose identity');
        integer(pose.lastAdvanceFrame,'actual rig advance frame',-1);
        assert.equal(pose.lastAdvanceFrame<0,pose.advances===0,'unadvanced rig uses the -1 sentinel');
        assert.ok(pose.lastAdvanceFrame<=row.rigFrame,'advance cannot claim a future rig frame');
        const previous=advanceStates.get(pose.poseId), offset=pose.advances-row.gameFrame;
        if (previous) {
          const delta=pose.advances-previous.count;
          assert.ok(delta>=0,'advance counter cannot regress for the same pose');
          assert.ok(pose.lastAdvanceFrame>=previous.stamp,'actual advance frame cannot regress');
          if (delta===0) assert.equal(pose.lastAdvanceFrame,previous.stamp,'stamp only changes with an advance');
          if (previous.count>0) assert.ok(delta<=pose.lastAdvanceFrame-previous.stamp,
            'one advance per distinct actual rig frame');
          // Server game-frame publication and an independent observer callback
          // may straddle one rig tick. The allowance is one over EVERY observed
          // interval, not one newly granted at each sample. A running minimum
          // also prevents borrowing budget from earlier idle/paused frames.
          assert.ok(offset<=previous.minimumOffset+1,'advance count exceeds the active-frame window');
          if (pose.paused && previous.paused && row.gameFrame===previous.gameFrame)
            assert.equal(delta,0,'paused rig advance');
        }
        advanceStates.set(pose.poseId,{count:pose.advances,stamp:pose.lastAdvanceFrame,
          minimumOffset:previous ? Math.min(previous.minimumOffset,offset) : offset,
          gameFrame:row.gameFrame,paused:pose.paused});
        advanceObservations++;
      }
      if (pose.pointerValid) {
        assert.ok(pose.manualEnabled && pose.manualValid && pose.inputGate && pose.ready && pose.basisValid,
          'pointer cannot bypass its current consumer/input/pose gate');
        assert.ok(!pose.paused && !pose.reloading,'pause/reload must revoke pointer');
        integer(pose.pointerEpoch,'pointer epoch',1);integer(pose.geometry,'geometry',1);
        integer(pose.pointerSequence,'pointer sequence',1);
      }
    }
    if (row.kind === 'frame') {
      assert.ok(pose,'frame pose required');
      const previous=frames.at(-1);
      if (previous) {
        assert.ok(row.systemFrame>previous.systemFrame,'at most one frame sample per system frame');
      }
      if (pose.pointerValid) lastPointerValid=row;
      else if (lastPointerValid && pose.manualEnabled && !pointerRevocation)
        pointerRevocation={validSeq:lastPointerValid.seq,revokedSeq:row.seq,
          validSystemFrame:lastPointerValid.systemFrame,revokedSystemFrame:row.systemFrame,
          reason:pose.aimSource};
      frames.push(row);
    } else if (row.kind === 'attempt') {
      assert.ok(typeof row.data.slot === 'string');attempts.set(row.seq,row);
    } else if (row.kind === 'commit') {
      assert.ok(pose,'committed pose observation required');
      assert.ok(['keepshooting','keepshooting2','keepshootingSubweapon'].includes(row.data.channel),'known committed cadence lane');
      integer(row.data.count,'committed cadence count',1);
      integer(row.data.attemptSeq,'committed attempt reference',1);
      const attempt=attempts.get(row.data.attemptSeq);
      assert.ok(attempt && attempt.data.slot===row.data.slot,'commit needs exact preceding slot attempt');
      assert.ok(!committed.has(row.data.attemptSeq),'attempt cannot commit twice');
      committed.add(row.data.attemptSeq);commits.push(row);
    }
  }
  assert.equal(end.frames,frames.length,'END covers all frame rows');
  assert.equal(end.attempts,attempts.size,'END covers all attempts');
  assert.equal(end.commits,commits.length,'END covers all commits');
  assert.equal(end.manId,maximumManId,'END covers man identity changes');
  assert.equal(end.rebuilds,maximumRebuilds,'END covers rebuilds');
  assert.equal(end.unitId,begin.unitId,'END unit identity');assert.equal(end.worldId,begin.worldId,'END world identity');
  assert.equal(end.poseId,maximumPoseId,'END covers pose identity changes');
  assert.ok(frames.length>=scenario.minFrames,'declared frame span is incomplete');
  assert.ok(commits.length>=scenario.minCommits,'required commits missing');
  const poses=frames.map(row=>row.data.pose);
  const modes=new Set(poses.map(p=>p.mode)), directions=new Set(poses.map(p=>p.direction));
  for (const mode of scenario.modes) assert.ok(modes.has(mode),'missing mode '+mode);
  for (const direction of scenario.directions) assert.ok(directions.has(direction),'missing direction '+direction);
  const laneCoverage=[];
  for (const lane of scenario.requiredLanes || []) {
    const matched=commits.filter(row=>row.data.channel===lane.channel && row.data.slot===lane.slot && row.data.pose.mode===lane.mode);
    assert.ok(matched.length>=lane.minCommits,'missing required lane '+lane.channel+'/'+lane.slot);
    let rigCommitted=0;
    if (expectation.variant==='candidate' && lane.rigCounter) {
      for (const row of matched) {
        const before=attempts.get(row.data.attemptSeq).data.pose, after=row.data.pose;
        if (before && before.poseId===after.poseId && before[lane.rigCounter]!=null && after[lane.rigCounter]!=null
            && after[lane.rigCounter]-before[lane.rigCounter]===1) rigCommitted++;
      }
      assert.ok(rigCommitted>=lane.minCommits,'required lane lacks its actual rig receipt '+lane.channel);
    }
    laneCoverage.push({channel:lane.channel,slot:lane.slot,commits:matched.length,
      rigReceiptCommits:expectation.variant==='candidate' && lane.rigCounter ? rigCommitted : null});
  }
  if (expectation.variant==='candidate') {
    if (scenario.candidateReady && scenario.modes.length===0) assert.ok(poses.some(p=>p.ready),'no current ready pose');
    if (scenario.candidateReady) for (const mode of scenario.modes)
      assert.ok(poses.some(p=>p.mode===mode && p.ready),'no current ready pose for '+mode);
    if (scenario.candidateMaxRebuilds!=null) assert.ok(end.rebuilds<=scenario.candidateMaxRebuilds,'unexpected body rebuild');
    if (scenario.candidatePointer) assert.ok(poses.some(p=>p.pointerValid),'no real admitted Host sample');
    if (scenario.candidatePointerRevocation) assert.ok(pointerRevocation,'no withdrawal after a valid Host sample');
  }
  let manualCommits=0;
  if (expectation.variant==='candidate' && scenario.candidatePointer) {
    // This case uses an ordinary, positive-speed long gun. A frame with hover
    // cannot qualify a different shot. Validate each actual manual projection.
    for (const row of commits) {
      const attempt=attempts.get(row.data.attemptSeq).data;
      const g=attempt.geometry, before=attempt.pose, after=row.data.pose;
      if (g?.manualProjection!==true) continue;
      assert.ok(before?.pointerValid && before.manualValid && before.manualEnabled &&
        before.ready && before.basisValid && !before.paused && !before.reloading &&
        before.inputGate && before.mode==='长枪' && attempt.slot==='长枪' &&
        row.data.channel==='keepshooting','manual projection needs a live admitted long-gun attempt');
      for (const name of ['pointerEpoch','geometry','pointerSequence']) integer(before[name],name,1);
      assert.ok(before.poseId>0 && before.poseId===after.poseId && before.manId===after.manId &&
        Number.isInteger(before.commits) && after.commits===before.commits+1,
        'manual shot needs the actual pose receipt on the same placement');
      for (const name of ['shootX','shootY','muzzleX','muzzleY','muzzleError','boreDegrees',
        'velocityX','velocityY','boreVelocityError','targetX','targetY','targetVelocityError','fixedRotation'])
        finite(g[name],'manual geometry '+name);
      const a=Math.atan2(g.velocityY,g.velocityX)*180/Math.PI;
      const err=b=>Math.abs((a-b+540)%360-180);
      assert.ok(Math.hypot(g.velocityX,g.velocityY)>0 && Math.hypot(g.shootX-g.muzzleX,g.shootY-g.muzzleY)<=0.25 &&
        g.muzzleError>=0 && g.muzzleError<=0.25 && g.boreVelocityError>=0 && g.boreVelocityError<90 &&
        err(g.boreDegrees)<90 && err(g.fixedRotation)<0.5 && g.targetVelocityError>=0 && g.targetVelocityError<0.5 &&
        Math.hypot(g.targetX-g.shootX,g.targetY-g.shootY)>0 &&
        err(Math.atan2(g.targetY-g.shootY,g.targetX-g.shootX)*180/Math.PI)<0.5,
        'invalid or reversed manual geometry');
      manualCommits++;
    }
    assert.ok(manualCommits>0,'a valid pointer and actual manual shot must coincide');
  }
  const geometry=commits.map(row=>attempts.get(row.data.attemptSeq).data.geometry);
  const metric=name=>distribution(geometry.map(g=>g[name]).filter(Number.isFinite));
  return {ok:true,evidence:'native-observer-transcript; build/SWF/native-input evidence remains separate',
    runId:expectation.runId,variant:expectation.variant,caseId:scenario.id,sourceSha:begin.sourceSha,
    conditionsKey:begin.conditionsKey,frames:frames.length,attempts:attempts.size,commits:commits.length,
    modes:[...modes],directions:[...directions],profiles:[...profiles],rebuilds:end.rebuilds,
    identities:{scope:begin.identityScope,unitId:begin.unitId,worldId:begin.worldId,poseIds:[...identityGenerations.keys()]},
    advanceEvidence:{observations:advanceObservations,actualFrameStampChecked:advanceObservations>0,activeFramePhaseAllowance:1},
    laneCoverage,pointerRevocation,manualCommits,
    frameMsInstrumented:distribution(frames.slice(1).map((row,i)=>row.flashMs-frames[i].flashMs)),
    muzzleError:metric('muzzleError'),boreVelocityError:metric('boreVelocityError'),
    targetVelocityError:metric('targetVelocityError'),targetZResidual:metric('targetZResidual'),
    performanceClaim:false};
}
function within(root,file) {
  const target=path.resolve(file),relative=path.relative(path.resolve(root),target);
  assert.ok(relative && !relative.startsWith('..'+path.sep) && relative!=='..' && !path.isAbsolute(relative),'path outside expected root');
  return target;
}
async function record(options) {
  assert.equal(process.platform,'win32','record requires the separately authorized native Windows environment');
  const projectRoot=path.resolve(options.projectRoot || path.join(__dirname,'../..'));
  const statePath=within(path.join(projectRoot,'tmp','agent-harness'),options.state);
  const state=JSON.parse(fs.readFileSync(statePath,'utf8'));
  assert.equal(state.schema,'cf7-agent-harness-state.v1');
  assert.equal(path.resolve(state.projectRoot),projectRoot);
  assert.equal(state.runtimeIdentity.runtimeMode,'isolated_candidate','formal runtime is not a probe target');
  assert.match(state.pipeName,/^[A-Za-z0-9._-]{4,80}$/);
  assertAgentSlot(options.slot);
  const outDir=within(path.join(projectRoot,'tmp'),options.out);
  assert.ok(!fs.existsSync(outDir),'use a fresh evidence directory');
  const durationMs=Number(options.durationMs || 60000);
  assert.ok(Number.isInteger(durationMs) && durationMs>=1000 && durationMs<=300000);
  const tracePath=path.resolve(options.trace);
  assert.ok(fs.statSync(tracePath).isFile(),'explicit native trace file required');
  const client=new PipeRpcClient('\\\\.\\pipe\\'+state.pipeName,state.sessionEpoch);
  const rpc=async(method,params={})=>{
    const envelope=await client.request(method,params,10000);
    assert.ok(envelope.ok!==false && envelope.result && envelope.result.ok!==false,'RPC refused: '+method);
    return envelope.result;
  };
  fs.mkdirSync(outDir,{recursive:true});
  const save=(name,value)=>fs.appendFileSync(path.join(outDir,name),JSON.stringify(value)+'\n');
  let logSeq=0, samples=0;
  try {
    await client.connect(10000);
    const initial=await rpc('session.status');
    assert.equal(initial.pid,state.pid);assert.equal(initial.sessionEpoch,state.sessionEpoch);
    assert.equal(initial.boundAs2Slot,options.slot,'exact currently bound isolated slot required');
    assert.equal(initial.runtimeIdentity.runtimeMode,'isolated_candidate');
    assert.equal(initial.runtimeIdentity.coreSha256,state.runtimeIdentity.coreSha256,'same observed Core identity');
    save('session.jsonl',initial);logSeq=initial.logSeq;
    const deadline=Date.now()+durationMs;
    do {
      const status=await rpc('session.status');
      assert.equal(status.pid,state.pid);assert.equal(status.sessionEpoch,state.sessionEpoch);
      assert.equal(status.boundAs2Slot,options.slot,'slot changed during recording');
      const snapshot=await rpc('world.snapshot',{includePlayer:false});
      save('world.jsonl',{capturedAt:new Date().toISOString(),snapshot});
      const logs=await rpc('logs.query',{sinceSeq:logSeq,limit:1000});
      for (const line of logs.lines) save('host-logs.jsonl',line);
      if (logs.lines.length>=1000) throw new Error('Host log window saturated; reduce recording interval and rerun');
      logSeq=logs.lastSeq;samples++;
      // This is a real WebView screenshot only. There is no Flash-capture RPC here.
      if (options.webScreenshot==='true' && status.activePanel && samples%4===1) {
        const envelope=await client.request('web.screenshot',{outputPath:path.join(outDir,'web-'+samples+'.png')},10000);
        save('web-screenshots.jsonl',envelope.result || envelope);
      }
      if (Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,500));
    } while (Date.now()<deadline);
    const bytes=fs.readFileSync(tracePath);assert.ok(bytes.length<=32*1024*1024,'trace too large; isolate the run');
    const selected=bytes.toString('utf8').split(/\r?\n/).filter(line=>line.includes(prefix));
    assert.ok(selected.length,'no native probe markers; missing include/attach is not a pass');
    fs.writeFileSync(path.join(outDir,'pose.trace'),selected.join('\n')+'\n');
    save('session.jsonl',await rpc('session.status'));
    return {ok:true,samples,outDir,readOnly:true,worldScreenshots:false,gameStopped:false};
  } finally {client.close();}
}
function argumentsFrom(argv) {
  const result={command:argv[0]};
  for(let i=1;i<argv.length;i+=2) {
    assert.ok(argv[i].startsWith('--') && argv[i+1]!=null,'options require values');
    const key=argv[i].slice(2).replace(/-([a-z])/g,(_,c)=>c.toUpperCase());
    assert.ok(!(key in result),'duplicate option '+key);result[key]=argv[i+1];
  }
  return result;
}
async function main(argv) {
  const options=argumentsFrom(argv);
  if(options.command==='plan') return plan(options.plan);
  if(options.command==='record') return record(options);
  if(options.command==='check') return checkTrace(fs.readFileSync(options.trace,'utf8'),
    {caseId:options.case,runId:options.runId,variant:options.variant,sourceSha:options.sourceSha},plan(options.plan));
  if(options.command==='compare') {
    const manifest=plan(options.plan);
    const baseline=checkTrace(fs.readFileSync(options.baseline,'utf8'),{caseId:options.case,runId:options.baselineRun,variant:'baseline'},manifest);
    const candidate=checkTrace(fs.readFileSync(options.candidate,'utf8'),{caseId:options.case,runId:options.candidateRun,variant:'candidate'},manifest);
    assert.equal(baseline.conditionsKey,candidate.conditionsKey);
    return {ok:true,baseline,candidate,buildIdentityAndVisualReviewStillRequired:true,performanceClaim:false};
  }
  throw new Error('Usage: native-probe.js plan | check --trace FILE --case ID --run-id ID --variant baseline|candidate | compare --baseline FILE --baseline-run ID --candidate FILE --candidate-run ID --case ID | record --state FILE --slot cf7_agent_ID --trace FILE --out tmp/NEW_DIR [--duration-ms 60000] [--web-screenshot true]');
}
module.exports={plan,rows,checkTrace,distribution,within,argumentsFrom,main};
if(require.main===module) main(process.argv.slice(2)).then(result=>console.log(JSON.stringify(result,null,2))).catch(error=>{
  console.error(error.stack || String(error));process.exitCode=1;
});
