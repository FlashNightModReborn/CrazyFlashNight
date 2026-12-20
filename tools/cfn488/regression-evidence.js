'use strict';
// Classifies existing gates without weakening them, modifying their manifests, or
// treating a known failure/environment block as a passing production gate.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const cp=require('node:child_process'),crypto=require('node:crypto'),vm=require('node:vm');
const assert=require('node:assert/strict'),{createRequire}=require('node:module');
const root=path.resolve(__dirname,'../..');
const baseline='9ea2a04af6b508eedc337e793954f28b1d137cc8';
const index=process.argv.indexOf('--output-dir');
const out=path.resolve(index<0?path.join(root,'tmp/cfn488-regression'):process.argv[index+1]);
fs.mkdirSync(out,{recursive:true});
const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'cfn488-gates-baseline-'));
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const oid=bytes=>crypto.createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
// Only use a CRLF-normalized candidate as a baseline if its full blob OID matches.
const lf=bytes=>Buffer.from(bytes.toString('utf8').replace(/\r\n/g,'\n'),'utf8');
const sameSource=relative=>sha(lf(fs.readFileSync(path.join(temporary,relative))))===sha(lf(fs.readFileSync(path.join(root,relative))));
const readJson=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const sourceGate='tools/player-stat-refresh/run-source-probes.js';
const aiGate='tools/player-stat-refresh/test-ai-auxiliary.js';
const saveGate='tools/save-api-migration/check-callsites.js';
const kshopGate='tools/run-kshop-harness.js';
const records=[];
const snapshotRows=[];
function inSnapshot(p) {
    return p.startsWith('scripts/')&&p.endsWith('.as')
        || /^(CRAZYFLASHER7MercenaryEmpire|flashswf\/UI)\//.test(p)&&p.endsWith('.xml')
        || /^tools\/(player-stat-refresh|save-api-migration)\//.test(p)&&/\.(js|json)$/.test(p)
        || p===kshopGate || /^tools\/(lib|workbench-live-e2e\/lib)\//.test(p)&&p.endsWith('.js')
        || p.startsWith('launcher/web/')&&/\.(js|css|html)$/.test(p);
}
function materializeBaseline() {
    // ls-tree without -l never asks Git to retrieve unrelated binary blob sizes.
    const tree=cp.execFileSync('git',['ls-tree','-r','-z','--full-tree',baseline],{cwd:root,maxBuffer:16*1024*1024}).toString('utf8');
    let bytesTotal=0,gitReads=0;
    for(const row of tree.split('\0').filter(Boolean)) {
        const split=row.indexOf('\t'),meta=row.slice(0,split).split(' '),relative=row.slice(split+1);
        if(meta[1]!=='blob'||!inSnapshot(relative))continue;
        const live=path.join(root,relative);let bytes=fs.existsSync(live)?fs.readFileSync(live):null;
        if(bytes && oid(bytes)!==meta[2]) {
            const normalized=lf(bytes);
            if(oid(normalized)===meta[2]) bytes=normalized;
        }
        if(bytes===null||oid(bytes)!==meta[2]) {
            bytes=cp.execFileSync('git',['show',baseline+':'+relative],{cwd:root,maxBuffer:32*1024*1024});gitReads++;
        }
        assert.equal(oid(bytes),meta[2],relative+': frozen blob mismatch');
        const destination=path.join(temporary,relative);fs.mkdirSync(path.dirname(destination),{recursive:true});fs.writeFileSync(destination,bytes);
        bytesTotal+=bytes.length;snapshotRows.push({path:relative,gitBlob:meta[2],sha256:sha(bytes),bytes:bytes.length});
    }
    fs.writeFileSync(path.join(out,'baseline-inputs.json'),JSON.stringify(snapshotRows,null,2)+'\n');
    return {files:snapshotRows.length,bytes:bytesTotal,gitReads,
        inventory:'baseline-inputs.json',inventorySha256:sha(fs.readFileSync(path.join(out,'baseline-inputs.json')))};
}
function run(label,cwd,script,args=[]) {
    const started=Date.now();
    const result=cp.spawnSync(process.execPath,[script,...args],{cwd,encoding:'utf8',maxBuffer:32*1024*1024,timeout:180000});
    const stdout=result.stdout||'',stderr=result.stderr||'';
    fs.writeFileSync(path.join(out,label+'.stdout.log'),stdout);
    fs.writeFileSync(path.join(out,label+'.stderr.log'),stderr);
    const record={name:label,script,args,exitCode:result.status,signal:result.signal,error:result.error?.message||null,
        elapsedMs:Date.now()-started,scriptSha256:sha(fs.readFileSync(path.join(cwd,script))),
        stdout:{file:label+'.stdout.log',sha256:sha(stdout)},stderr:{file:label+'.stderr.log',sha256:sha(stderr)}};
    records.push(record);
    process.stdout.write(label+': exit '+record.exitCode+'\n');
    return {record,stdout,stderr};
}
function saveHits(directory) {
    const filename=path.join(directory,saveGate),context={require:createRequire(filename),module:{exports:{}},
        __dirname:path.dirname(filename),__filename:filename,process:{argv:[]},console};
    // Execute the exact scanner functions; only expose observations, do not replace any assertion.
    const text=fs.readFileSync(filename,'utf8')+'\nmodule.exports.collect=function(){return {scripts:scanFiles(scriptsProductionAsFiles(),false),xfl:scanFiles(xflXmlFiles().all,true)};};';
    vm.runInNewContext(text,context,{filename,timeout:3000});
    const hits=context.module.exports.collect(),rows=[];
    for(const [layer,families]of Object.entries(hits))for(const [family,list]of Object.entries(families))
        for(const hit of list)rows.push({layer,family,...hit});
    return rows;
}
function compareHits(before,after) {
    const key=row=>[row.layer,row.family,row.file,row.snippet].join('|');
    function groups(rows) {const map=new Map();for(const row of rows){const k=key(row);if(!map.has(k))map.set(k,[]);map.get(k).push(row);}return map;}
    const old=groups(before),current=groups(after),added=[],removed=[],lineShifts=[];
    for(const k of new Set([...old.keys(),...current.keys()])) {
        const a=old.get(k)||[],b=current.get(k)||[];
        added.push(...b.slice(a.length));removed.push(...a.slice(b.length));
        for(let i=0;i<Math.min(a.length,b.length);i++)if(a[i].line!==b[i].line)
            lineShifts.push({file:b[i].file,family:b[i].family,snippet:b[i].snippet,baselineLine:a[i].line,currentLine:b[i].line});
    }
    return {baselineHits:before.length,currentHits:after.length,added,removed,lineShifts};
}
function browserPrerequisites() {
    const modules=process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES
        || '/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules';
    const result={nodeModules:modules,playwright:fs.existsSync(path.join(modules,'playwright')),
        repoPlaywright:fs.existsSync(path.join(root,'launcher/perf/node_modules/playwright')),browserCaches:{},
        chromiumWrapper:fs.existsSync('/usr/bin/chromium'),chromiumBinary:fs.existsSync('/usr/lib/chromium/chromium')};
    for(const location of ['/root/.cache/ms-playwright','/home/agent/.cache/ms-playwright'])
        result.browserCaches[location]=fs.existsSync(location)?fs.readdirSync(location):null;
    if(result.playwright) {
        const browser=require(path.join(modules,'playwright')).chromium;
        result.bundledChromium=browser.executablePath();result.bundledChromiumExists=fs.existsSync(result.bundledChromium);
    }
    fs.writeFileSync(path.join(out,'browser-prerequisites.json'),JSON.stringify(result,null,2)+'\n');
    return result;
}
let evidence;
try {
    const snapshot=materializeBaseline();process.stdout.write('baseline text snapshot: '+snapshot.files+' files\n');
    const probeBefore=run('baseline-source-probes',temporary,sourceGate,['--source',temporary,'--mode','fixed','--output',path.join(out,'baseline-source-probes.json')]);
    const probeAfter=run('current-source-probes',root,sourceGate,['--source',root,'--mode','fixed','--output',path.join(out,'current-source-probes.json')]);
    const aiBefore=run('baseline-ai-auxiliary',temporary,aiGate,['--source='+temporary,'--output='+path.join(out,'baseline-ai-auxiliary.json')]);
    const aiAfter=run('current-ai-auxiliary',root,aiGate,['--source='+root,'--output='+path.join(out,'current-ai-auxiliary.json')]);
    const saveBefore=run('baseline-save-callsites',temporary,saveGate,['--json']);
    const saveAfter=run('current-save-callsites',root,saveGate,['--json']);
    const webValidate=run('current-panel-contract-validation',root,'tools/validate-panel-contracts.js');
    const webTests=run('current-panel-contract-tests',root,'tools/test-panel-contracts.js');
    const kshopBefore=run('baseline-kshop',temporary,kshopGate);
    const kshopAfter=run('current-kshop',root,kshopGate);
    const beforeSave=JSON.parse(saveBefore.stdout),afterSave=JSON.parse(saveAfter.stdout);
    const hitDelta=compareHits(saveHits(temporary),saveHits(root));
    fs.writeFileSync(path.join(out,'save-callsite-delta.json'),JSON.stringify(hitDelta,null,2)+'\n');
    const beforeAI=readJson(path.join(out,'baseline-ai-auxiliary.json')),afterAI=readJson(path.join(out,'current-ai-auxiliary.json'));
    const extractCauses=result=>result.results.filter(x=>!x.passed).map(x=>({name:x.name,error:x.error}));
    const missingPlaywright=[kshopBefore,kshopAfter].every(x=>x.record.exitCode===2&&x.stderr.includes('Missing Playwright dependency'));
    const checks={
        probeSameRunner:sameSource(sourceGate),
        probeFixed:probeBefore.record.exitCode===1 && probeBefore.stderr.includes('ReferenceError: CritResolver is not defined')
            && probeAfter.record.exitCode===0,
        aiSameRunner:sameSource(aiGate),
        aiFixed:aiBefore.record.exitCode===1 && extractCauses(beforeAI).length>0
            && aiAfter.record.exitCode===0 && afterAI.failed===0 && afterAI.passed===beforeAI.passed+beforeAI.failed,
        saveSameRunner:sameSource(saveGate),
        saveSameManifest:sameSource('tools/save-api-migration/callsites.v1.json'),
        saveSameCounts:JSON.stringify(beforeSave.counts)===JSON.stringify(afterSave.counts),
        saveSameErrors:JSON.stringify(beforeSave.errors)===JSON.stringify(afterSave.errors),
        saveNoAddedOrRemovedApiCalls:hitDelta.added.length===0&&hitDelta.removed.length===0,
        panelContractValidationPassed:webValidate.record.exitCode===0,
        panelContractTestsPassed:webTests.record.exitCode===0,
        kshopSameRunner:sameSource(kshopGate),
        kshopResult:kshopAfter.record.exitCode===0 || missingPlaywright
    };
    const dress='scripts/类定义/org/flashNight/arki/unit/UnitComponent/Initializer/DressupInitializer.as';
    evidence={schema:'cfn488.regression-classification.v1',baseline,node:process.version,snapshot,browserPrerequisites:browserPrerequisites(),
        boundary:'Exact existing gate commands. Frozen text inputs verified against Git blob OIDs. Failures and unavailable browser/native prerequisites remain failures or blocked; no assertion or whole-repository manifest was changed.',
        classifications:{
            sourceProbes:{status:checks.probeFixed?'passed':'failed',baselineExit:probeBefore.record.exitCode,currentExit:probeAfter.record.exitCode,
                baselineCause:'DressupInitializer calls CritResolver, absent from the frozen probe.',
                productionPath:dress,baselineSha256:sha(fs.readFileSync(path.join(temporary,dress))),currentSha256:sha(fs.readFileSync(path.join(root,dress)))},
            aiAuxiliary:{status:checks.aiFixed?'passed':'failed',baselinePassed:beforeAI.passed,baselineFailed:beforeAI.failed,currentPassed:afterAI.passed,currentFailed:afterAI.failed,causes:extractCauses(afterAI)},
            saveCallsites:{status:hitDelta.lineShifts.length?'pre_existing_manifest_drift_with_candidate_line_shifts':'pre_existing_manifest_drift',baselineExit:saveBefore.record.exitCode,currentExit:saveAfter.record.exitCode,
                baselineScanned:beforeSave.scanned,currentScanned:afterSave.scanned,baselineErrorCount:beforeSave.errors.length,currentErrorCount:afterSave.errors.length,
                counts:afterSave.counts,delta:'save-callsite-delta.json',addedApiCalls:hitDelta.added.length,removedApiCalls:hitDelta.removed.length,lineShifts:hitDelta.lineShifts.length},
            panelContracts:{status:webValidate.record.exitCode===0&&webTests.record.exitCode===0?'passed':'failed',
                checked:JSON.parse(webValidate.stdout).checked,tests:JSON.parse(webTests.stdout).summary},
            kshop:{status:missingPlaywright?'environment_blocked':checks.kshopResult?'passed':'failed',baselineExit:kshopBefore.record.exitCode,currentExit:kshopAfter.record.exitCode,
                cause:missingPlaywright?'Playwright unavailable in both runs':null}
        },checks,classificationComplete:Object.values(checks).every(Boolean),commands:records};
    fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify(evidence,null,2)+'\n');
    process.stdout.write(JSON.stringify({output:path.join(out,'summary.json'),checks,classifications:evidence.classifications},null,2)+'\n');
    if(!evidence.classificationComplete)process.exitCode=1;
} finally {fs.rmSync(temporary,{recursive:true,force:true});}
