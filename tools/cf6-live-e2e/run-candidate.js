#!/usr/bin/env node
'use strict';
const fs=require('fs'),path=require('path');
const assert=require('node:assert/strict');
const Preflight=require('./preflight'),Closure=require('./source-closure'),Affiliated=require('./affiliated-slot');
const {openInput}=require('./cdp-input-channel');
const {resolveRoute}=require('./route-config');
const {TranscriptWriter,attachPassiveObserver}=require('./passive-observer');
const {observeVerifiedReturn}=require('./verified-return-observation');
const Clone=require('../workbench-live-e2e/lib/clone-save-guard');
const E=require('../workbench-live-e2e/lib/evidence-artifact');
const Launcher=require('../workbench-live-e2e/lib/launcher-observation');
const Generic=require('../workbench-live-e2e/kshop/generic-opener');
const {atomicWriteJson,canonicalJson,sha256Text,sleep,timestampId}=require('../workbench-live-e2e/kshop/common');
const Saves=require('../cf7-agent/lib/harness-save-files');
const Retirement=require('./retirement');
const ROOT=path.resolve(__dirname,'../..'),BASE=path.join('tmp','workbench-live-e2e','cf6');
function parseArgs(argv) {
    if (argv.includes('--help')) return {help:true};
    const args=argv.slice(),options={};
    for (const flag of ['--execute-isolated-candidate','--observe-only','--allow-clone-book-writes']) {
        const count=args.filter(a=>a===flag).length;if(count>1)throw Error('duplicate execution flag');
        options[flag]=count===1;if(count)args.splice(args.indexOf(flag),1);
    }
    const waitIndex=args.indexOf('--await-return-seconds');let wait=1800;
    if(waitIndex>=0){wait=Number(args[waitIndex+1]);args.splice(waitIndex,2);}
    if(!Number.isInteger(wait)||wait<30||wait>14400)throw Error('return wait must be 30..14400 seconds');
    if(!options['--execute-isolated-candidate']||options['--observe-only']===options['--allow-clone-book-writes'])
        throw Error('choose execute-isolated-candidate and exactly observe-only or allow-clone-book-writes');
    const parsed=Preflight.parseArgs(args);
    if(!parsed.expectedBuildIdentity||!parsed.expectedPayloadClosure||!parsed.expectedAsloaderSha256)
        throw Error('pin candidate build, closure and compiled asLoader SHA-256');
    return {...parsed,slot:resolveRoute(parsed.routeId).slot,ownedBaseRelative:BASE,
        readyTimeoutMs:180000,pollMs:200,cloneBaselineTimeoutMs:30000,cloneBaselineStableMs:2000,
        observeOnly:options['--observe-only'],awaitReturnMs:wait*1000};
}
async function until(label,timeout,fn) {
    const end=Date.now()+timeout;
    while(Date.now()<end){const result=await fn();if(result)return result;await sleep(200);}
    throw Error(label+' timed out; no business mutation will be replayed');
}
function message(event){return event&&['bridge_send','webview_message'].includes(event.kind)?event.message:null;}
function readSave(slot) {
    if(!/^(cf7_agent_[A-Za-z0-9_-]+|bookrun_[a-f0-9]{24})$/.test(slot))throw Error('unsafe read slot');
    const {data,bytes}=Saves.readSlot(ROOT,slot);
    if(!Saves.isCommit(data._store,slot))throw Error('missing Host-bound CF6 JSON');
    return {data,sha256:E.sha256Bytes(bytes),bytes};
}
// Check every intervening digest while it is still retained. A later restart
// can then use this exact head without extending the game's history window.
function commitsSince(data,before,readPrevious) {
    return Saves.verifiedCommitsSince(data,before,readPrevious|| (name=>{
        const file=path.join(Saves.slotsRoot(ROOT),'.history',before.slot,name);
        const archive=E.readExactRegularFile(file,{phase:'cf6_history',maximumBytes:16*1024*1024});
        return Saves.parseSnapshot(archive.bytes,before.slot);
    }));
}
function assertEnrollment(active,run) {
    assert(active?.bookId==='cf6-sting' && Affiliated.SLOT.test(active.slot)
        && Number.isSafeInteger(active.startedAt) && Number.isSafeInteger(active.seed)
        && run?.slot===active.slot && run.originSlot===active.originSlot && run.bookId===active.bookId
        && run.routeId===resolveRoute(active.routeId).id && run.seed===active.seed && run.startedAt===active.startedAt,
        'CF6 enrollment changed');
}
function retainedPair(read,active,parent,child,readPrevious) {
    const origin=read(active.originSlot),working=read(active.slot);
    assert(parent.slot===active.originSlot && child.slot===active.slot && child.saveId!==parent.saveId);
    commitsSince(origin,parent,readPrevious);
    Retirement.advance(child,working._store);
    assertEnrollment(active,origin.ext?.bookshelf?.active);
    assertEnrollment(active,working.ext?.bookRun);
    return {parent:origin._store,child:working._store,run:working.ext.bookRun};
}
function assertPending(snapshot,active) {
    assert(snapshot?.panelInstanceId && snapshot.success===true && snapshot.inRun===false
        && snapshot.activeSlot===active.originSlot && snapshot.pendingBookId==='cf6-sting'
        && snapshot.pendingRun===active.slot && snapshot.pendingRouteId===active.routeId,
        'return did not retain the admitted CF6 run');
}
// A query may report an earlier commit, but it must be a real matched
// request/response of this instance and token. Never issue our own retry.
function applied(events,instance,token,kind,target,after=0) {
    const scoped=events.filter(e=>e.sequence>after && message(e)?.panel==='bookshelf'
        && e.message.domain==='bookshelf' && e.message.panelInstanceId===instance);
    const writes=scoped.filter(e=>e.kind==='bridge_send' && e.message.type==='panel'
        && e.message.cmd==='commit' && e.message.payload?.kind===kind);
    if(!writes.length)return null;
    const request=writes[0].message;
    assert(writes.length===1 && request.callId && request.payload.token===token && request.payload.target===target,
        'duplicate or unrelated CF6 '+kind);
    const reply=scoped.find(e=>e.kind==='webview_message' && e.sequence>writes[0].sequence
        && e.message.type==='panel_resp' && e.message.token===token && e.message.phase==='applied');
    if(!reply)return null;
    const m=reply.message;
    assert(m.success===true && m.kind===kind && m.target===target && m.callId
        && (m.cmd==='commit' && m.callId===request.callId || m.cmd==='query' && scoped.some(e=>
            e.kind==='bridge_send' && e.sequence>writes[0].sequence && e.sequence<reply.sequence
            && e.message.type==='panel' && e.message.cmd==='query' && e.message.callId===m.callId
            && e.message.payload?.token===token)), 'unpaired CF6 '+kind+' response');
    return reply;
}
function retainedReturn(events,terminal,active) {
    const response=applied(events,terminal.panelInstanceId,terminal.token,'return',active.originSlot);
    if(!response)return null;
    const returned=response.message,result=returned.returningResult;
    assertPending(returned,active);
    assert(returned.returningRouteId===active.routeId && result?.runId===active.slot
        && result.bookId===active.bookId && result.outcome===terminal.runOutcome && result.sp===0
        && returned.nextToken && returned.nextToken!==terminal.token,'CF6 return disagrees with terminal result');
    // The page reads a fresh editing token when return completes.
    const snapshot=events.find(e=>e.sequence>response.sequence && e.kind==='webview_message'
        && e.message?.type==='panel_resp' && e.message.panel==='bookshelf' && e.message.cmd==='snapshot'
        && e.message.panelInstanceId===terminal.panelInstanceId && e.message.token===returned.nextToken
        && e.message.success===true && e.message.phase==='editing')?.message;
    if(!snapshot)return null;
    assertPending(snapshot,active);
    return {snapshot,receipt:{phase:returned.phase,activeSlot:returned.activeSlot,result,
        pendingRun:returned.pendingRun,pendingRouteId:returned.pendingRouteId}};
}
async function settleRun({input,session,events,snapshot,active,parent,child,outcome,read,wait=until}) {
    assertPending(snapshot,active);
    assert(snapshot.cmd==='snapshot' && snapshot.phase==='editing' && snapshot.token,'missing CF6 editing snapshot');
    const instance=snapshot.panelInstanceId,route=active.routeId;
    async function samePanel() {
        const panel=(await session.agentControl('status')).activePanel;
        assert(panel?.name==='bookshelf' && panel.instanceId===instance,'CF6 settlement panel changed');
    }
    function checkPair(){
        const pair=retainedPair(read,active,parent,child);
        assert(pair.run.outcome===outcome,'CF6 child result changed before settlement');
        parent=pair.parent;child=pair.child;
    }
    checkPair();
    await samePanel();
    const view=await input.readState();
    if(!view.adventures || view.routeId!==route)await input.selectRoute(route);
    await wait('CF6 settlement offered',18000,async()=>{
        const s=await input.readState();
        return s.canSettle && !s.confirming && s.routeId===route;
    });
    await samePanel();
    await input.click('settle',route);
    await wait('CF6 settlement confirmation',10000,async()=>(await input.readState()).confirming);
    await samePanel();
    checkPair();
    assert(!events.some(e=>e.kind==='bridge_send' && e.message?.panel==='bookshelf'
        && e.message.panelInstanceId===instance && e.message.cmd==='commit'
        && e.message.payload?.kind==='settle' && e.message.payload.token===snapshot.token),
        'another CF6 settlement was already sent');
    const click=await input.click('confirm',route);
    const reply=await wait('single confirmed CF6 settlement',45000,()=>
        applied(events,instance,snapshot.token,'settle',active.slot,click.afterSequence));
    const m=reply.message;
    assert(m.activeSlot===active.originSlot && m.inRun===false && m.pendingRun==='',
        'CF6 settlement did not clear pending run');
    const final=await wait('durable CF6 settlement',30000,()=>{
        const data=read(active.originSlot),shelf=data?.ext?.bookshelf;
        if(shelf?.lastRun!==active.slot || shelf.active)return null;
        assert(Saves.advancesCommit(parent,data._store) && data._store.rev>parent.rev,
            'CF6 settlement did not advance the parent');
        return data;
    });
    const record=Saves.settledRecord(final.ext.bookshelf);
    assert(record?.runId===active.slot && record.bookId===active.bookId && record.routeId===route
        && record.outcome===(outcome==='active'?'abandoned':outcome) && record.sp===0,
        'durable CF6 record disagrees with the retained child');
    return {parent,child,final,receipt:{instance,kind:m.kind,target:m.target,callId:m.callId,phase:m.phase,
        inputSequence:click.inputSequence,replySequence:reply.sequence,parentRev:final._store.rev,childRev:child.rev}};
}
function preserveSaveSnapshot(runDir,label,slot,snapshot,routeId) {
    E.assertOwnedRunDirectory(ROOT,runDir,BASE,'cf6_save_snapshot');
    if(!['origin-before-play','origin-entry','book-entry','origin-returned','origin-readback'].includes(label)
            ||!(slot===resolveRoute(routeId).slot||Affiliated.SLOT.test(slot)))throw Error('unsafe save evidence identity');
    const name=label+'.json',target=path.join(runDir,name);
    fs.writeFileSync(target,snapshot.bytes,{flag:'wx',mode:0o600});
    const saved=E.readExactRegularFile(target,{phase:'cf6_save_snapshot',maximumBytes:128*1024*1024});
    if(saved.sha256!==snapshot.sha256)throw Error('save evidence bytes changed');
    return {file:name,slot,bytes:snapshot.bytes.length,sha256:snapshot.sha256};
}
async function shutdown(runtime) {
    Launcher.assertResponseSucceeded(await runtime.session.agentControl('shutdown'),'cf6_shutdown','supported shutdown');
    await until('exact owned runtime exit',30000,()=>{
        try{return Generic.assertNoLauncherBeforeMutation();}catch(_){return false;}
    });
    return {pid:runtime.identity.pid,normalShutdownRequested:true};
}
function release(runtime,admission,routeId,retirement) {
    Generic.assertNoLauncherBeforeMutation();
    const after=Generic.captureSaveUniverse(ROOT,runtime.appData,resolveRoute(routeId).slot);
    const collateral=Affiliated.assertCollateral(runtime.collateralBefore,after,admission,retirement);
    if(collateral.affiliatedArtifacts.length)throw Error('CF6 retirement incomplete');
    const clone=Clone.releaseDedicatedClone({preparation:runtime.preparation,lock:runtime.lock,appData:runtime.appData});
    return {collateral,clone};
}
async function main(argv) {
    const args=parseArgs(argv);
    if(args.help){console.log('See tools/cf6-live-e2e/README.md. Requires pinned candidate, seed and asLoader; observe-only or explicit clone book writes.');return;}
    const route=resolveRoute(args.routeId);
    const preflight=Preflight.inspect(args),sourceClosure=Closure.capture(ROOT,route.id);
    const runDir=path.join(ROOT,BASE,timestampId()+'-cf6');fs.mkdirSync(runDir,{recursive:true});
    E.assertOwnedRunDirectory(ROOT,runDir,BASE,'cf6_run');
    const writer=new TranscriptWriter(runDir,'cf6-'+timestampId());
    const report={schema:'cf7-cf6-e2e.candidate-journey.v1',status:'running',routeId:route.id,preflight,sourceClosure,runDir,
        gameplayDriver:'external production input; this runner does not drive combat or fake termination'};
    let runtime=null,input=null,observer=null,admission=null,entryRequest=null,originBefore=null,completed=false,released=false;
    const persist=()=>atomicWriteJson(path.join(runDir,'report.json'),report);
    persist();
    async function attach(current){
        observer=await attachPassiveObserver({root:ROOT,runDir,writer,cdpBinding:current.cdpBinding,
            runtimeIdentity:current.identity,sourceClosure,timeoutMs:30000,pollMs:200});
        input=await openInput({cdpBinding:current.cdpBinding,runtimeIdentity:current.identity,writer,runDir});
    }
    async function detach(){
        const oldInput=input,oldObserver=observer;input=null;observer=null;
        try { if(oldInput)oldInput.close(); }
        finally { if(oldObserver)await oldObserver.detach(); }
    }
    try {
        runtime=await Generic.openGenericRuntime(ROOT,args,runDir);
        if(runtime.preparation.transformId!=='business-snapshot-v1'||runtime.preparation.seedBegin.setSha256!==preflight.seedArtifactSetSha256
                ||runtime.preparation.targetBefore.setSha256!==preflight.targetBeforeArtifactSetSha256
                ||runtime.expectedIdentity.buildIdentity.toUpperCase()!==preflight.candidate.buildIdentity.toUpperCase()
                ||runtime.expectedIdentity.payloadClosure.toUpperCase()!==preflight.candidate.payloadClosure.toUpperCase())
            throw Error('candidate or clone changed after preflight');
        const protectionPath=path.join(runDir,'save-protection-before.json');
        atomicWriteJson(protectionPath,{schema:'cf7-cf6-e2e.save-protection.v1',
            preparation:runtime.preparation,collateralBefore:runtime.collateralBefore,loadedCloneBaseline:runtime.baseline});
        report.saveProtectionBefore={file:path.basename(protectionPath),
            sha256:E.readExactRegularFile(protectionPath,{phase:'cf6_save_protection',maximumBytes:128*1024*1024}).sha256};
        report.candidate={...runtime.identity};persist();await attach(runtime);
        const opener=await runtime.session.agentControl('openBookshelf',{expectedSlot:args.slot,
            expectedAttemptId:runtime.ready.expectedAttemptId});
        Launcher.assertResponseSucceeded(opener,'cf6_open','fixed bookshelf opener');
        if(opener.note!=='bookshelf_panel_open_requested')throw Error('unexpected opener receipt');
        const opened=await until('production bookshelf open',30000,async()=>{
            const status=await runtime.session.agentControl('status');
            const active=status.activePanel;if(active?.name!=='bookshelf'||!active.instanceId)return null;
            const event=writer.events.find(e=>{const m=message(e);return m?.type==='panel_cmd'&&m.cmd==='open'
                &&m.panel==='bookshelf'&&m.panelInstanceId===active.instanceId&&m.initData?.token;});
            const snapshot=writer.events.find(e=>{const m=message(e);return m?.type==='panel_resp'&&m.panel==='bookshelf'
                &&m.panelInstanceId===active.instanceId&&m.cmd==='snapshot'&&m.success===true&&m.activeSlot===args.slot;});
            return event&&snapshot?{instance:active.instanceId,openSequence:event.sequence,snapshotSequence:snapshot.sequence}:null;
        });
        report.open=opened;report.loadedWeb=await observer.assertLoadedCf6Scripts();
        report.openScreenshot=await input.screenshot('bookshelf-open.png');persist();
        originBefore=readSave(args.slot);
        report.saveSnapshots={beforePlay:preserveSaveSnapshot(runDir,'origin-before-play',args.slot,originBefore,route.id)};persist();
        if(args.observeOnly){
            await input.click('close');
            await until('bookshelf close',10000,async()=> (await runtime.session.agentControl('status')).activePanel?.name!=='bookshelf');
        } else {
            await input.selectRoute(route.id);
            report.selectionScreenshot=await input.screenshot('cf6-selected.png');
            const clicked=await input.click('play',route.id);
            entryRequest=await until('production CF6 play request',10000,()=>writer.events.map(e=>({e,m:message(e)})).find(({e,m})=>
                e.sequence>clicked.afterSequence&&m?.type==='panel'&&m.panel==='bookshelf'&&m.cmd==='commit'
                &&m.panelInstanceId===opened.instance&&m.payload?.kind==='play'&&m.payload?.target===route.playTarget)?.m);
            report.entryRequest={callId:entryRequest.callId,instance:entryRequest.panelInstanceId,tokenRef:entryRequest.payload.token};persist();
            admission=await until('durable CF6 entry and exact affiliated slot',120000,()=>{
                const originFile=readSave(args.slot),origin=originFile.data,active=origin.ext?.bookshelf?.active;
                if(!active||!Affiliated.SLOT.test(active.slot))return null;
                const receipt=writer.events.map(message).find(m=>m?.type==='panel_resp'&&m.token===entryRequest.payload.token
                    &&m.panelInstanceId===opened.instance&&m.kind==='play'&&m.target===route.playTarget&&m.success===true
                    &&['switching','applied'].includes(m.phase)&&(m.pendingRun===active.slot||m.activeSlot===active.slot));
                if(!receipt||!fs.existsSync(path.join(Saves.slotsRoot(ROOT),active.slot+'.json')))return null;
                const runFile=readSave(active.slot),run=runFile.data;
                const receiptRequest=writer.events.map(message).find(m=>m?.type==='panel'&&m.callId===receipt.callId
                    &&m.panelInstanceId===opened.instance&&m.cmd===receipt.cmd);
                const accepted=Affiliated.admit({before:runtime.collateralBefore,request:entryRequest,receipt,receiptRequest,
                    originSave:origin,runSave:run,originSlot:args.slot,instance:opened.instance,routeId:route.id});
                if(run.ext.bookRun.started!==true)return null;
                Retirement.advance(originBefore.data._store,origin._store);
                report.saveSnapshots.originEntry=preserveSaveSnapshot(runDir,'origin-entry',args.slot,originFile,route.id);
                report.saveSnapshots.bookEntry=preserveSaveSnapshot(runDir,'book-entry',active.slot,runFile,route.id);persist();
                const chapter=JSON.parse(E.readExactRegularFile(path.join(ROOT,route.chapterPath),
                    {phase:'cf6_actor',maximumBytes:32*1024*1024}).bytes.toString('utf8'));
                report.initialActor=Affiliated.assertActor(run,chapter);
                report.initialActor.slot=active.slot;report.initialActor.runStarted=true;
                // Compare return with the real production entry-barrier snapshot, after normal load migration.
                originBefore=originFile;report.originEntrySnapshotSha256=originFile.sha256;
                return accepted;
            });
            report.affiliated=admission;persist();console.log('CF6 entry verified. Awaiting genuine death, retreat or victory; drive combat through normal game input.');
            const terminal=await until('production terminal bookshelf',args.awaitReturnMs,()=>writer.events.map(message).find(m=>
                m?.type==='panel_resp'&&m.panel==='bookshelf'&&m.success===true&&m.inRun===true
                &&m.cmd==='snapshot'&&m.phase==='editing'&&m.exitRequired===true&&m.canSwitch===true
                &&m.activeSlot===admission.slot&&m.originSlot===args.slot&&m.bookId==='cf6-sting'&&m.routeId===route.id
                &&['failure','defeat','retreat','victory','abandoned'].includes(m.runOutcome)));
            const active=originBefore.data.ext.bookshelf.active;
            // Production returns to the character automatically, retaining this run for retry.
            const returned=await until('retained CF6 return and editing snapshot',120000,()=>
                retainedReturn(writer.events,terminal,active));
            report.returnReceipt=returned.receipt;persist();
            const settlement=await settleRun({input,session:runtime.session,events:writer.events,
                snapshot:returned.snapshot,active,parent:admission.parent,child:admission.child,
                outcome:terminal.runOutcome,read:slot=>readSave(slot).data});
            report.settlementReceipt=settlement.receipt;persist();
            await Clone.captureStableSlotArtifactSet({root:ROOT,appData:runtime.appData,slot:args.slot,requireJson:true,
                timeoutMs:30000,stableMs:2000,pollMs:200});
            const returnedSave=readSave(args.slot);
            report.saveSnapshots.returned=preserveSaveSnapshot(runDir,'origin-returned',args.slot,returnedSave,route.id);persist();
            report.result=Affiliated.assertReturned(originBefore.data,returnedSave.data,admission.slot,route.id);persist();
            if(report.result.outcome!==terminal.runOutcome || report.result.outcome!==report.returnReceipt.result.outcome)
                throw Error('terminal status, returned result and JSON disagree');
            report.retirement=await until('verified child retirement',12000,()=>Retirement.capture(ROOT,runtime.session,
                settlement.parent,settlement.child,route.id,report.result.outcome));persist();
            const presentation=await observeVerifiedReturn({before:originBefore.data,after:returnedSave.data,
                slot:admission.slot,originSlot:args.slot,receipt:report.returnReceipt,input,detach,routeId:route.id});
            report.returnScreenshot=presentation.screenshot;
            report.postReturnObservationWarnings=presentation.warnings;persist();
        }
        await detach();report.shutdown=await shutdown(runtime);
        // A separate process reloads the clone through the same production bootstrap before release.
        if(!args.observeOnly){
            const first=runtime;
            try { runtime=await Generic.restartGenericRuntime(ROOT,args,first.preparation,first.expectedIdentity,first); }
            catch(error) { report.partialRestartShutdown=await Generic.cleanupAuthenticatedPartialStart(ROOT,first.expectedIdentity);throw error; }
            report.restart={pid:runtime.identity.pid,firstPid:first.identity.pid,attempt:runtime.ready.expectedAttemptId};
            const readbackSave=readSave(args.slot);
            Retirement.advance(report.retirement.parent,readbackSave.data._store);
            report.saveSnapshots.readback=preserveSaveSnapshot(runDir,'origin-readback',args.slot,readbackSave,route.id);persist();
            report.readback=Affiliated.assertReturned(originBefore.data,readbackSave.data,admission.slot,route.id);
            if(report.readback.outcome!==report.result.outcome)throw Error('settlement changed on restart');
            report.restartShutdown=await shutdown(runtime);runtime=first;
        }
        Closure.assertUnchanged(sourceClosure,Closure.capture(ROOT,route.id));
        report.transcript=writer.flush({journeyComplete:true,observeOnly:args.observeOnly});
        report.release=release(runtime,admission,route.id,report.retirement);released=true;
        report.status=args.observeOnly?'passed_observe_only':'passed_entry_terminal_return_readback';completed=true;
        report.completedAt=new Date().toISOString();report.sha256=sha256Text(canonicalJson(report));persist();
        console.log(JSON.stringify({status:report.status,runDir,sha256:report.sha256,result:report.result||null},null,2));
    } catch(error) {
        report.status=released?'failed_after_verified_release':'failed_preserved';report.failure={message:String(error.message||error),code:error.code||null};
        try{await detach();}catch(e){report.detachFailure=String(e.message||e);}
        try{if(runtime)report.failureShutdown=await shutdown(runtime);}catch(e){report.shutdownFailure=String(e.message||e);}
        if(runtime&&report.failureShutdown){
            try{
                const after=Generic.captureSaveUniverse(ROOT,runtime.appData,args.slot);
                const target=Clone.captureSlotArtifactSet({root:ROOT,appData:runtime.appData,slot:args.slot,requireJson:false});
                const protectionPath=path.join(runDir,'save-protection-after-failure.json');
                atomicWriteJson(protectionPath,{schema:'cf7-cf6-e2e.save-protection.v1',collateralAfter:after,targetAfter:target});
                report.failureSaveProtection={file:path.basename(protectionPath),
                    sha256:E.readExactRegularFile(protectionPath,{phase:'cf6_save_protection',maximumBytes:128*1024*1024}).sha256};
                report.failureSaveProtection.collateral=Affiliated.assertCollateral(runtime.collateralBefore,after,admission);
            }catch(e){report.failureSaveProtectionError=String(e.message||e);}
        }
        // Do not unlock, restore or delete on failure: a durable or unknown book write may exist.
        report.recovery={required:!released,cloneSlot:args.slot,affiliatedSlot:admission?.slot||null,
            policy:'preserve clone, exact recovery record, all affiliated artifacts and source hashes; no automatic business retry or restore'};
        try{report.transcript=writer.flush({journeyComplete:false});}catch(e){report.transcriptFailure=String(e.message||e);}
        persist();throw error;
    } finally {if(!completed)console.error('CF6 evidence and clone recovery state retained at '+runDir);}
}
module.exports={parseArgs,main,message,assertEnrollment,commitsSince,retainedPair,retainedReturn,settleRun};
if(require.main===module)main(process.argv.slice(2)).catch(error=>{console.error(error.stack||String(error));process.exitCode=1;});
