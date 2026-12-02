'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const assert = require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const Generic=require('../workbench-live-e2e/kshop/generic-opener');
const Clone=require('../workbench-live-e2e/lib/clone-save-guard');
const Live=require('../workbench-live-e2e/lib/launcher-observation');
const Legacy=require('../lib/legacy-http-client');
const {connectExactTarget,evaluateByValue}=require('../workbench-live-e2e/kshop/cdp-client');
const {atomicWriteJson,sleep,timestampId}=require('../workbench-live-e2e/kshop/common');
const {resolveRoute}=require('./route-config');
const root=path.resolve(__dirname,'../..'),base='tmp/workbench-live-e2e/cf6';
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
async function until(label,ms,read,interval=400) {
    const end=Date.now()+ms;
    do { const value=await read();if(value)return value;await sleep(interval); } while(Date.now()<end);
    throw Error(label+' timed out');
}
function loadSlot(slot) {
    assert.match(slot,/^(?:cf7_agent_[a-z0-9_]+|bookrun_[a-f0-9]{24})$/);
    const file=path.join(root,'saves',slot+'.json');return fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):null;
}
async function main(routeName,leaf,tag,start='A07') {
    const route=resolveRoute(routeName);
    assert.match(leaf,/^[a-z0-9][a-z0-9-]{0,31}$/);assert.match(tag,/^[a-z0-9]{1,8}$/);
    assert(['A06','A07'].includes(start));
    const dir=path.join(root,base,timestampId()+'-checkpoint-'+routeName);
    fs.mkdirSync(dir,{recursive:true});
    const args={slot:'cf7_agent_ckp_'+(routeName==='type61'?'t':'h')+'_'+tag,seedSlot:'cf7_agent_scene_ready_1014',
        candidateRoot:path.join(root,'tmp/runtime-candidates/v2',leaf),preserveSeedBytes:true,ownedBaseRelative:base,
        readyTimeoutMs:120000,pollMs:250,cloneBaselineTimeoutMs:30000,cloneBaselineStableMs:1100};
    const headless=process.env.CF7_R1_PASSIVE_PROBE_NO_WGC==='1';
    const report={fixture:'existing debug-start at '+start+', seed 1110',presentation:headless?'project no-WGC probe':'interactive',route:routeName,origin:args.slot,steps:[],status:'running'};
    function step(label,data={}) {report.steps.push({label,time:new Date().toISOString(),...data});atomicWriteJson(path.join(dir,'checkpoint-journey.json'),report);console.log(label,JSON.stringify(data));}
    let runtime,original,client,active,checkpointFile,originalData;
    const readCheckpoint=()=>{const bytes=fs.readFileSync(checkpointFile);assert.equal(bytes[64],10);assert.equal(bytes.subarray(0,64).toString().toLowerCase(),digest(bytes.subarray(65)));return {body:JSON.parse(bytes.subarray(65)),sha:digest(bytes)};};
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
        assert.equal(runtime.cdpBinding.runtimePid,runtime.identity.pid);assert.equal(runtime.cdpBinding.exclusiveBeforeLaunch,true);
        ({client}=await connectExactTarget(runtime.cdpBinding.port,'https://overlay.local/overlay.html',20000,200));
        await client.call('Runtime.enable',{},10000);
    }
    async function dom(expr) {return evaluateByValue(client,expr,'production bookshelf checkpoint: DOM snapshot');}
    async function ui() {
        return dom("(function(){var p=document.getElementById('panel-container'),a=document.querySelector('[data-action=remake]'),m=document.querySelector('[data-map]'),l=document.querySelector('[data-action=checkpoint]');return {panel:p&&p.dataset.panel,action:a&&a.textContent,canPlay:!!a&&!a.disabled,route:document.querySelector('[data-action=route]')?.value,maps:m?Array.from(m.options,x=>x.value):[],selected:m&&m.value,canLoad:!!l&&!l.disabled,attention:document.getElementById('bookshelf-status')?.textContent};})()");
    }
    async function click(selector) {
        const geo=await until('visible '+selector,18000,()=>dom('(function(s){var e=document.querySelector(s);if(!e||e.disabled||!e.getClientRects().length)return null;e.scrollIntoView({block:"nearest"});var r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,h=document.elementFromPoint(x,y);return h&&(h===e||e.contains(h))?{x:x,y:y}:null;})('+JSON.stringify(selector)+')'));
        for(const type of ['mouseMoved','mousePressed','mouseReleased'])await client.call('Input.dispatchMouseEvent',{type,x:geo.x,y:geo.y,button:type==='mouseMoved'?'none':'left',buttons:type==='mousePressed'?1:0,clickCount:1},3000);
        await sleep(180);
    }
    async function shelf() {
        const res=await runtime.session.agentControl('openBookshelf',{expectedSlot:args.slot,expectedAttemptId:runtime.ready.expectedAttemptId});
        Live.assertResponseSucceeded(res,'checkpoint','original bookshelf');
        await until('bookshelf visible',20000,async()=>(await ui()).panel==='bookshelf');
    }
    async function consoleFixed(command) {
        const ctx=Legacy.readExactLauncherHttpContext(root,{expectedHttpPort:runtime.session.evidence.httpPort});
        assert.equal(ctx.pid,runtime.identity.pid);
        const response=await fetch('http://localhost:'+ctx.httpPort+'/console',{method:'POST',headers:{'Content-Type':'application/json',...Legacy.authorizationHeadersFor(ctx,'/console')},body:JSON.stringify({command:encodeURIComponent(command)}),signal:AbortSignal.timeout(7000)});
        const data=await response.json();assert.equal(response.ok,true);return data;
    }
    async function reboot(label) {
        const previous=runtime;
        client.close();client=null;
        // The Windows close button sends WM_CLOSE to the observed candidate's main window.
        const pid=previous.identity.pid;assert(Number.isSafeInteger(pid)&&pid>0);
        const receipt=candidateWindow('Close');step(label+' Windows close requested',{pid,receipt});
        await until('Windows close exit',20000,()=>{try{return Generic.assertNoLauncherBeforeMutation();}catch{return false;}},850);
        runtime=null;
        runtime=await Generic.restartGenericRuntime(root,args,original.preparation,original.expectedIdentity,previous);
        step(label+' fresh process',{pid:runtime.identity.pid,attempt:runtime.ready.expectedAttemptId});
        await requireForeground();
        await connect();await shelf();
    }
    try {
        runtime=await Generic.openGenericRuntime(root,args,dir);original=runtime;
        atomicWriteJson(path.join(dir,'clone-protection.json'),{preparation:original.preparation,collateralBefore:original.collateralBefore});
        originalData=loadSlot(args.slot);assert(!originalData.ext?.bookshelf?.active);
        step('original character ready',{pid:runtime.identity.pid,build:runtime.identity.buildIdentity});
        await requireForeground();
        const debug=await consoleFixed('#func:_root.书中调试(1110,'+(start==='A06'?6:7)+',cf6-sting,'+route.id+')1:int2:int');
        step('debug-start request',{response:debug});
        await connect();await shelf();await click('[data-book="crazy-flasher"]');await click('[data-chapter="6"]');
        if(route.id==='type61'){
            await click('[data-action="route"]');
            for (const [key,code] of [['End',35],['Enter',13]]) for(const type of ['keyDown','keyUp']) await client.call('Input.dispatchKeyEvent',{type,key,code:key,windowsVirtualKeyCode:code},3000);
        }
        await until('route ready',15000,async()=>{const s=await ui();return s.route===route.id&&s.canPlay&&s.action==='进入重制版';});
        await click('[data-action="remake"]');
        active=await until('durable enrollment',35000,()=>loadSlot(args.slot)?.ext?.bookshelf?.active);
        assert.equal(active.originSlot,args.slot);assert.equal(active.routeId,route.id);assert.match(active.slot,/^bookrun_[a-f0-9]{24}$/);
        originalData=loadSlot(args.slot); // first canonical permanent-role write, before playing the temporary character
        step('enrolled',{run:active.slot,seed:active.seed});
        checkpointFile=path.join(root,'saves','book-checkpoints',active.slot,'A07.ckpt');
        if(start==='A06'){
            const prior=path.join(path.dirname(checkpointFile),'A06.ckpt');
            await until('real A06 entry',65000,()=>fs.existsSync(prior));
            step('A06 ready for normal door',{pid:runtime.identity.pid,slot:active.slot,cdp:runtime.cdpBinding.port,
                exe:runtime.identity.processPath,sha256:digest(fs.readFileSync(prior))});
        }
        await until('real A07 entry published',start==='A06'?360000:65000,()=>fs.existsSync(checkpointFile));
        const frozen=readCheckpoint(),entry=frozen.body.entry,run=frozen.body.snapshot.ext.bookRun;
        assert.equal(run.debug,true);assert.equal(run.planSeed,1110);assert.equal(run.slot,active.slot);assert.equal(run.routeId,route.id);
        if(start==='A06')assert(run.playTimeMs>0);
        fs.copyFileSync(checkpointFile,path.join(dir,'initial-A07.ckpt'),fs.constants.COPYFILE_EXCL);
        step('A07 captured',{sha256:frozen.sha,resources:entry.resources,cooldowns:entry.cooldowns,taurusActive:entry.taurusActive,elapsed:run.playTimeMs});
        for (let i=1;i<=2;i++) {
            await reboot('rewind '+i);
            const offered=await until('A07 offered',15000,async()=>{const view=await ui();return view.canLoad&&view.selected==='A07'&&view;});
            step('bookshelf selected real A07',{maps:offered.maps});
            const logFile=path.join(root,'logs','launcher.log'),logOffset=fs.statSync(logFile).size;
            await click('[data-action="checkpoint"]');
            await until('durable reload lane',20000,()=>loadSlot(args.slot)?.ext?.bookshelf?.active?.reloaded===true);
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
            assert.deepEqual(working.inventory,source.inventory);
            assert.deepEqual(working['5'],source['5']);
            assert.deepEqual(working.ext.bookRun.cf6SoldierLoot,source.ext.bookRun.cf6SoldierLoot);
            assert.equal(working['0'][2],source['0'][2]);
            step('restored actor and immutable readback',{iteration:i,sha256:frozen.sha,restored,probe:sample});
        }
        await reboot('explicit end');
        await until('end action',18000,async()=>(await ui()).action==='结束本局');
        await click('[data-action="remake"]');
        assert.equal((await ui()).action,'确认结算并关闭本局存档');
        assert.equal(loadSlot(args.slot).ext.bookshelf.active.slot,active.slot);
        await click('[data-action="remake"]');
        const final=await until('permanent result',30000,()=>{const d=loadSlot(args.slot);return d?.ext?.bookshelf?.lastRun===active.slot&&!d.ext.bookshelf.active&&d;});
        const results=final.ext.bookshelf.routes['cf6-sting.'+route.id];
        assert.equal(results.reloaded.history.filter(r=>r.runId===active.slot).length,1);
        assert(!(results.history||[]).some(r=>r.runId===active.slot));assert.equal(results.reloaded.history[0].sp,0);
        for (const key of ['0','1','5','7','inventory','collection','tasks','pets','shop'])assert.deepEqual(final[key],originalData[key],key);
        await until('receipted temporary run cleanup',12000,()=>fs.existsSync(path.join(root,'saves',active.slot+'.tombstone'))
            && !fs.existsSync(path.join(root,'saves',active.slot+'.json')) && !fs.existsSync(checkpointFile));
        step('one reload-lane result, original character preserved',{outcome:results.reloaded.history[0].outcome});
        report.status='verified_pending_cleanup';
    } catch(e) {report.status='failed_preserved';step('failed',{message:e.message});throw e;}
    finally {
        if(client)client.close();
        if(runtime) {
            try {Live.assertResponseSucceeded(await runtime.session.agentControl('shutdown'),'checkpoint','owned cleanup');await until('shutdown',30000,()=>{try{return Generic.assertNoLauncherBeforeMutation();}catch{return false;}},800);}
            catch(e){report.status='failed_preserved';step('cleanup pending',{message:e.message});process.exitCode=1;}
        }
        if(original && report.status==='verified_pending_cleanup') {
            try {
                Generic.assertNoLauncherBeforeMutation();
                const after=Generic.captureSaveUniverse(root,original.appData,args.slot);
                const stripBook=u=>u.artifacts.filter(a=>!a.locator.replace(/\\/g,'/').split('/').at(-1).startsWith(active.slot+'.'));
                assert.deepEqual(stripBook(after),stripBook(original.collateralBefore));
                Clone.releaseDedicatedClone({preparation:original.preparation,lock:original.lock,appData:original.appData});
                report.status='passed';
            } catch(e) {report.status='failed_preserved';step('clone cleanup pending',{message:e.message});process.exitCode=1;}
        }
        atomicWriteJson(path.join(dir,'checkpoint-journey.json'),report);
    }
}
if (require.main===module) main(...process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
