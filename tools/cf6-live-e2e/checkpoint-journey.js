'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const assert = require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {assertActor,assertCollateral,artifactSlot}=require('./affiliated-slot');
const Generic=require('../workbench-live-e2e/kshop/generic-opener');
const Clone=require('../workbench-live-e2e/lib/clone-save-guard');
const Live=require('../workbench-live-e2e/lib/launcher-observation');
const Legacy=require('../lib/legacy-http-client');
const {openInput}=require('./cdp-input-channel');
const {TranscriptWriter,attachPassiveObserver}=require('./passive-observer');
const Closure=require('./source-closure');
const {atomicWriteJson,sleep,timestampId}=require('../workbench-live-e2e/kshop/common');
const {resolveRoute}=require('./route-config');
const Saves=require('../cf7-agent/lib/harness-save-files');
const Retirement=require('./retirement');
const {assertEnrollment,commitsSince,retainedPair,retainedReturn,settleRun}=require('./run-candidate');
const root=path.resolve(__dirname,'../..'),base='tmp/workbench-live-e2e/cf6';
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
async function until(label,ms,read,interval=400) {
    const end=Date.now()+ms;
    do { const value=await read();if(value)return value;await sleep(interval); } while(Date.now()<end);
    throw Error(label+' timed out');
}
function loadSlot(slot) {
    assert.match(slot,/^(?:cf7_agent_[A-Za-z0-9_-]+|bookrun_[a-f0-9]{24})$/);
    if(!fs.existsSync(path.join(Saves.slotsRoot(root),slot+'.json')))return null;
    const {data}=Saves.readSlot(root,slot);
    assert(Saves.isCommit(data._store,slot),'missing Host-bound CF6 JSON');
    return data;
}
// The parent only retains the enrollment. The child is authoritative for
// reloaded, including the second rewind where that bit is already true.
function confirmedReload(before,current,active,token,readPrevious) {
    if(!current)return null;
    const revisions=commitsSince(current,before,readPrevious);
    const restored=revisions.find(data=>{
        const h=data._store;
        return h.kind==='transition' && h.operationId.startsWith('start.')
            && 'sha256:'+digest(h.operationId.slice('start.'.length))===token;
    });
    if(!restored)return null;
    for(const data of [restored,current]) {
        const run=data.ext?.bookRun;
        assertEnrollment(active,run);
        assert(data._store.slot===active.slot && run.reloaded===true && run.outcome==='active',
            'wrong checkpoint child state');
    }
    return current._store;
}
function assertCharacterPreserved(before,after) {
    for (const key of ['0','1','5','7','inventory','collection','pets','shop'])assert.deepEqual(after[key],before[key],key);
    // Dictionary.getStaticUID assigns negative, non-enumerable object keys.
    // A legacy seed may serialize that ID. Only allow its removal on this exact dictionary.
    const tasks=structuredClone(before.tasks);
    const chain=tasks.task_chains_progress;
    const removed=Number.isSafeInteger(chain?.__dictUID)&&chain.__dictUID<0
        &&after.tasks?.task_chains_progress&&!Object.hasOwn(after.tasks.task_chains_progress,'__dictUID');
    if(removed)delete chain.__dictUID;
    assert.deepEqual(after.tasks,tasks,'tasks');
    return {legacyDictionaryIdRemoved:!!removed};
}
async function main(routeName,leaf,tag,start='A07',seedSlot='cf7_agent_scene_ready_1014',exit='close') {
    const route=resolveRoute(routeName);
    assert.match(leaf,/^(?:[a-z0-9][a-z0-9-]{0,31}|c-[a-f0-9]{12}-[a-f0-9]{10}-[0-9]{8}t[0-9]{9}z-[a-f0-9]{8})$/);
    assert.match(tag,/^[a-z0-9]{1,8}$/);
    assert.match(seedSlot,/^cf7_agent_[A-Za-z0-9_-]{1,70}$/);
    assert(['retreat','close'].includes(exit));
    assert(['A06','A07'].includes(start));
    const dir=path.join(root,base,timestampId()+'-checkpoint-'+routeName);
    fs.mkdirSync(dir,{recursive:true});
    const args={slot:'cf7_agent_ckp_'+(routeName==='type61'?'t':'h')+'_'+tag,seedSlot,
        candidateRoot:path.join(root,'tmp/runtime-candidates/v2',leaf),ownedBaseRelative:base,
        readyTimeoutMs:120000,pollMs:250,cloneBaselineTimeoutMs:30000,cloneBaselineStableMs:1100};
    assert.notEqual(args.slot,seedSlot);
    const seed=Saves.readSlot(root,seedSlot).data;
    assert(Generic.isValidSaveData(seed)&&Number(seed.tasks.tasks_finished['21'])>=1&&!seed.ext?.bookRun&&!seed.ext?.bookshelf?.active,
        'An existing test character with story 21 completed and no active book is required');
    const sourceClosure=Closure.capture(root,route.id);
    const writer=new TranscriptWriter(dir,'cf6-checkpoint-'+timestampId());
    const headless=process.env.CF7_R1_PASSIVE_PROBE_NO_WGC==='1';
    const report={sourceDigest:sourceClosure.closureSha256,sourceFiles:sourceClosure.files.length,seedSlot,fixture:'existing debug-start at '+start+', seed 1110',presentation:headless?'project no-WGC probe':'interactive',route:routeName,origin:args.slot,steps:[],status:'running'};
    function step(label,data={}) {report.steps.push({label,time:new Date().toISOString(),...data});atomicWriteJson(path.join(dir,'checkpoint-journey.json'),report);console.log(label,JSON.stringify(data));}
    let runtime,original,input,observer,active,checkpointFile,originalData;
    const readCheckpoint=(file=checkpointFile)=>{const bytes=fs.readFileSync(file);assert.equal(bytes[64],10);assert.equal(bytes.subarray(0,64).toString().toLowerCase(),digest(bytes.subarray(65)));return {body:JSON.parse(bytes.subarray(65)),sha:digest(bytes)};};
    function candidateWindow(action) {
        return execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',
            path.join(__dirname,'checkpoint-window.ps1'),'-OwnerPid',String(runtime.identity.pid),
            '-ExpectedExe',runtime.identity.processPath,'-Action',action],{encoding:'utf8',windowsHide:true}).trim();
    }
    async function requireForeground() {
        if(headless)return;
        step('awaiting candidate foreground',{pid:runtime.identity.pid});
        const window=await until('candidate foreground',45000,()=>{
            try {return candidateWindow('Focus');} catch {return false;}
        },3500);
        step('window foreground',{window});
    }
    async function connect() {
        observer=await attachPassiveObserver({root,runDir:dir,writer,cdpBinding:runtime.cdpBinding,
            runtimeIdentity:runtime.identity,sourceClosure,timeoutMs:30000,pollMs:200});
        input=await openInput({cdpBinding:runtime.cdpBinding,runtimeIdentity:runtime.identity,writer,runDir:dir});
    }
    async function detach() {
        const oldInput=input,oldObserver=observer;input=null;observer=null;
        try {if(oldInput)oldInput.close();} finally {if(oldObserver)await oldObserver.detach();}
    }
    const ui=()=>input.readState();
    async function shelf() {
        const cursor=writer.events.length;
        const res=await runtime.session.agentControl('openBookshelf',{expectedSlot:args.slot,expectedAttemptId:runtime.ready.expectedAttemptId});
        Live.assertResponseSucceeded(res,'checkpoint','original bookshelf');
        const snapshot=await until('fresh bookshelf snapshot',30000,async()=>{
            const s=await ui();
            if(s.panel!=='bookshelf'||s.hidden)return false;
            const events=writer.events.slice(cursor).filter(e=>e.kind==='webview_message').map(e=>e.message);
            const open=events.find(m=>m?.type==='panel_cmd'&&m.panel==='bookshelf'&&m.cmd==='open'&&m.panelInstanceId);
            return open&&events.find(m=>m?.type==='panel_resp'&&m.panel==='bookshelf'&&m.cmd==='snapshot'
                &&m.panelInstanceId===open.panelInstanceId&&m.success===true&&m.activeSlot===args.slot
                &&(!active||(m.pendingRun===active.slot&&m.pendingRouteId===route.id)));
        });
        const loaded=await observer.assertLoadedCf6Scripts();
        const chosen=await input.selectRoute(route.id);
        step('trusted adventure selection',{pid:runtime.identity.pid,routeId:chosen.routeId,click:chosen.inputSequence,loaded});
        return snapshot;
    }
    async function consoleFixed(command) {
        const ctx=Legacy.readExactLauncherHttpContext(root,{expectedHttpPort:runtime.session.evidence.httpPort});
        assert.equal(ctx.pid,runtime.identity.pid);
        const response=await fetch('http://localhost:'+ctx.httpPort+'/console',{method:'POST',headers:{'Content-Type':'application/json',...Legacy.authorizationHeadersFor(ctx,'/console')},body:JSON.stringify({command:encodeURIComponent(command)}),signal:AbortSignal.timeout(7000)});
        const data=await response.json();assert.equal(response.ok,true);return data;
    }
    async function reboot(label) {
        const previous=runtime;
        await detach();
        // The Windows close button sends WM_CLOSE to the observed candidate's main window.
        const pid=previous.identity.pid;assert(Number.isSafeInteger(pid)&&pid>0);
        const receipt=candidateWindow('Close');step(label+' Windows close requested',{pid,receipt});
        await until('Windows close exit',20000,()=>{try{return Generic.assertNoLauncherBeforeMutation();}catch{return false;}},850);
        runtime=null;
        runtime=await Generic.restartGenericRuntime(root,args,original.preparation,original.expectedIdentity,previous);
        step(label+' fresh process',{pid:runtime.identity.pid,attempt:runtime.ready.expectedAttemptId});
        await requireForeground();
        await connect();return shelf();
    }
    try {
        runtime=await Generic.openGenericRuntime(root,args,dir);original=runtime;
        atomicWriteJson(path.join(dir,'clone-protection.json'),{preparation:original.preparation,collateralBefore:original.collateralBefore});
        originalData=loadSlot(args.slot);assert(!originalData.ext?.bookshelf?.active);
        step('original character ready',{pid:runtime.identity.pid,build:runtime.identity.buildIdentity,core:runtime.identity.coreSha256,closure:runtime.identity.payloadClosure});
        await requireForeground();
        const debug=await consoleFixed('#func:_root.书中调试(1110,'+(start==='A06'?6:7)+',cf6-sting,'+route.id+')1:int2:int');
        step('debug-start request',{response:debug});
        await connect();await shelf();
        await until('route ready',15000,async()=>{const s=await ui();return s.routeId===route.id&&s.canPlay&&s.action==='play';});
        await input.click('play',route.id);
        active=await until('durable enrollment',35000,()=>loadSlot(args.slot)?.ext?.bookshelf?.active);
        assert.equal(active.originSlot,args.slot);assert.equal(active.routeId,route.id);assert.match(active.slot,/^bookrun_[a-f0-9]{24}$/);
        const enrolled=loadSlot(args.slot);
        Retirement.advance(originalData._store,enrolled._store);
        originalData=enrolled;
        let parent=enrolled._store;
        assert(!original.collateralBefore.artifacts.some(row=>artifactSlot(row)?.toLowerCase()===active.slot),
            'preexisting CF6 child');
        let child=(await until('first bound child snapshot',30000,()=>loadSlot(active.slot)))._store;
        assert.notEqual(originalData._store.saveId,child.saveId);
        step('enrolled',{run:active.slot,seed:active.seed});
        checkpointFile=path.join(Saves.slotsRoot(root),'book-checkpoints',active.slot,'A07.ckpt');
        function verifyStart(checkpoint) {
            const snapshot=checkpoint.body.snapshot,info=snapshot.ext.bookRun;
            assert.equal(checkpoint.body.entry.mapId,start);
            assert.equal(info.debug,true);assert.equal(info.planSeed,1110);
            assert.equal(info.slot,active.slot);assert.equal(info.originSlot,args.slot);assert.equal(info.routeId,route.id);
            const chapter=JSON.parse(fs.readFileSync(path.join(root,route.chapterPath),'utf8'));
            step('initial character and equipment verified',assertActor(snapshot,chapter));
        }
        if(start==='A06'){
            const prior=path.join(path.dirname(checkpointFile),'A06.ckpt');
            await until('real A06 entry',65000,()=>fs.existsSync(prior));
            const first=readCheckpoint(prior);
            verifyStart(first);
            step('A06 ready for normal door',{pid:runtime.identity.pid,slot:active.slot,cdp:runtime.cdpBinding.port,
                exe:runtime.identity.processPath,sha256:first.sha});
        }
        await until('real A07 entry published',start==='A06'?360000:65000,()=>fs.existsSync(checkpointFile));
        const frozen=readCheckpoint(),entry=frozen.body.entry,run=frozen.body.snapshot.ext.bookRun;
        if(start==='A07')verifyStart(frozen);
        assert.equal(entry.mapId,'A07');assert.equal(run.originSlot,args.slot);
        assert.equal(run.debug,true);assert.equal(run.planSeed,1110);assert.equal(run.slot,active.slot);assert.equal(run.routeId,route.id);
        if(start==='A06'){
            const prior=path.join(path.dirname(checkpointFile),'A06.ckpt');
            assert.equal(digest(fs.readFileSync(prior)),report.steps.find(s=>s.label==='A06 ready for normal door').sha256);
            assert(run.playTimeMs>0);
        }
        fs.copyFileSync(checkpointFile,path.join(dir,'initial-A07.ckpt'),fs.constants.COPYFILE_EXCL);
        step('A07 captured',{sha256:frozen.sha,resources:entry.resources,cooldowns:entry.cooldowns,taurusActive:entry.taurusActive,elapsed:run.playTimeMs});
        if(exit==='retreat') {
            step('waiting for player to open map',{pid:runtime.identity.pid,slot:active.slot});
            await until('player opened map',180000,async()=>{
                const s=await ui();return !s.hidden&&s.panel==='map'&&s.canRetreat;
            });
            const cursor=writer.events.length;
            await input.click('retreat');
            const events=kind=>writer.events.slice(cursor).filter(e=>e.kind===kind).map(e=>e.message);
            const terminal=await until('retreat snapshot',45000,()=>events('webview_message').find(m=>
                m?.type==='panel_resp'&&m.panel==='bookshelf'&&m.inRun===true&&m.success===true
                &&m.bookId==='cf6-sting'&&m.routeId===route.id&&m.runOutcome==='retreat'
                &&m.activeSlot===active.slot&&m.originSlot===args.slot&&m.panelInstanceId&&m.token));
            const returned=await until('automatic return applied',60000,()=>
                retainedReturn(writer.events.slice(cursor),terminal,active));
            const retained=retainedPair(loadSlot,active,parent,child);
            assert.equal(retained.run.outcome,'retreat');
            parent=retained.parent;child=retained.child;
            assert.equal(readCheckpoint().sha,frozen.sha);
            step('map retreat returned to original character with run retained',{result:returned.receipt.result,origin:returned.receipt.activeSlot});
            await input.click('close');
            await until('return shelf closed',15000,async()=>{const s=await ui();return s.hidden||s.panel!=='bookshelf';});
        }
        for (let i=1;i<=2;i++) {
            const snapshot=await reboot('rewind '+i);
            const offered=await until('A07 offered',15000,async()=>{const view=await ui();return view.canLoad&&view.selected==='A07'&&view;});
            if(start==='A06')assert(offered.maps.includes('A06'));
            step('bookshelf selected real A07',{maps:offered.maps});
            const logFile=path.join(root,'logs','launcher.log'),logOffset=fs.statSync(logFile).size;
            const before=retainedPair(loadSlot,active,parent,child);
            await input.click('checkpoint',route.id);
            child=await until('new checkpoint child commit',20000,()=>
                confirmedReload(before.child,loadSlot(active.slot),active,snapshot.token));
            parent=retainedPair(loadSlot,active,before.parent,child).parent;
            step('checkpoint child advanced',{iteration:i,fromRev:before.child.rev,toRev:child.rev,
                digest:child.digest,parentRev:parent.rev,parentDigest:parent.digest});
            let sample;
            await until('restored actor in actual A07',50000,async()=>{
                const p=await consoleFixed('#eval:gameworld.__playerSceneGate.checkpointRestored');sample=p;
                return p.success===true && /= true\s*$/.test(p.result||'');
            },900);
            assert.equal(readCheckpoint().sha,frozen.sha);
            const restored=await until('entry-time resources',12000,()=>{
                const log=fs.readFileSync(logFile);
                const rows=log.subarray(log.length<logOffset?0:logOffset).toString('utf8');
                const pattern=/\[CF6Checkpoint\] actor_ready slot=(bookrun_[0-9a-f]{24}) map=(A\d\d) hp=([\d.]+) mp=([\d.]+) hpMax=([\d.]+) mpMax=([\d.]+)/g;
                for (const m of rows.matchAll(pattern)) if(m[1]===active.slot&&m[2]==='A07')
                    return {hp:+m[3],mp:+m[4],hpMax:+m[5],mpMax:+m[6]};
            });
            assert.deepEqual(restored,entry.resources);
            const working=loadSlot(active.slot),source=frozen.body.snapshot;
            Retirement.advance(child,working._store);child=working._store;
            assert.equal(working.ext.bookRun.routeId,route.id);
            assert.equal(working.ext.bookRun.slot,active.slot);
            assert.equal(working.ext.bookRun.originSlot,args.slot);
            assert.deepEqual(working.inventory,source.inventory);
            assert.deepEqual(working['5'],source['5']);
            for(const key of ['cf6SoldierLoot','type61Constellations','type61Claims','type61FieldIssued'])
                assert.deepEqual(working.ext.bookRun[key],source.ext.bookRun[key],key);
            assert.equal(working['0'][2],source['0'][2]);
            step('restored actor and immutable readback',{iteration:i,sha256:frozen.sha,restored,probe:sample});
        }
        const snapshot=await reboot('explicit end');
        const prior=retainedPair(loadSlot,active,parent,child);
        assert.equal(prior.run.reloaded,true);
        const settlement=await settleRun({input,session:runtime.session,events:writer.events,
            snapshot,active,parent:prior.parent,child:prior.child,outcome:prior.run.outcome,read:loadSlot});
        report.settlementReceipt=settlement.receipt;
        const final=settlement.final;
        const results=final.ext.bookshelf.routes['cf6-sting.'+route.id];
        assert.equal(results.reloaded.history[0].runId,active.slot);
        assert.equal(results.reloaded.history[0].routeId,route.id);
        assert.equal(results.reloaded.history.filter(r=>r.runId===active.slot).length,1);
        assert(!(results.history||[]).some(r=>r.runId===active.slot));assert.equal(results.reloaded.history[0].sp,0);
        report.character=assertCharacterPreserved(originalData,final);
        report.retirement=await until('receipted temporary run cleanup',12000,()=>Retirement.capture(root,runtime.session,
            settlement.parent,settlement.child,route.id,results.reloaded.history[0].outcome));
        step('one reload-lane result, original character preserved',{outcome:results.reloaded.history[0].outcome});
        Closure.assertUnchanged(sourceClosure,Closure.capture(root,route.id));
        report.transcript=writer.flush({journeyComplete:true});
        report.status='verified_pending_cleanup';
    } catch(e) {report.status='failed_preserved';step('failed',{message:e.message,stack:e.stack});throw e;}
    finally {
        try {await detach();} catch(e) {report.status='failed_preserved';step('detach failed',{message:e.message});process.exitCode=1;}
        if(runtime) {
            try {Live.assertResponseSucceeded(await runtime.session.agentControl('shutdown'),'checkpoint','owned cleanup');await until('shutdown',30000,()=>{try{return Generic.assertNoLauncherBeforeMutation();}catch{return false;}},800);}
            catch(e){report.status='failed_preserved';step('cleanup pending',{message:e.message});process.exitCode=1;}
        }
        if(original && report.status==='verified_pending_cleanup') {
            try {
                Generic.assertNoLauncherBeforeMutation();
                const after=Generic.captureSaveUniverse(root,original.appData,args.slot);
                report.collateral=assertCollateral(original.collateralBefore,after,null,report.retirement);
                Clone.releaseDedicatedClone({preparation:original.preparation,lock:original.lock,appData:original.appData});
                report.status='passed';
            } catch(e) {report.status='failed_preserved';step('clone cleanup pending',{message:e.message});process.exitCode=1;}
        }
        atomicWriteJson(path.join(dir,'checkpoint-journey.json'),report);
    }
}
if (require.main===module) main(...process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={assertCharacterPreserved,confirmedReload};
