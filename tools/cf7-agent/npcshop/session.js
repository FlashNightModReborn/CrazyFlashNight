'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { HarnessOrchestrator, resolveRuntimeExecutable } = require('../harness-orchestrator');
const { assertAgentSlot, findFlashSharedObjectDirs, snapshotPlayerSaves,
    verifyPlayerSavesUnchanged } = require('../player-save-guard');
const { cloneSave, deleteAgentSave } = require('../save-manager');
const Runtime = require('../../workbench-live-e2e/lib/runtime-guard');
const { captureSlotArtifactSet, findOwnedSolFiles } = require('../../workbench-live-e2e/lib/clone-save-guard');
const { queryLauncherCoreProcesses } = require('../../workbench-live-e2e/lib/launcher-observation');

const root = path.resolve(__dirname, '../../..');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const prefs = ['cf7.wb.pref.npcshop.purchaseProtection','cf7.wb.pref.npcshop.saleProtection',
    'cf7.itemgrid.mode.npcshop','cf7.npcshop.guide.v1.bulk_sale','cf7.npcshop.guide.v1.settlement',
    'cf7.npcshop.guide.v1.inventory_full'];
const items = [
    {name:'抗生素',value:5}, {name:'普通hp药剂',value:7}, {name:'普通mp药剂',value:8},
    ...['砍刀','破旧的军刀','十文字大剑','MP7'].flatMap(name =>
        (name === 'MP7' ? [1,1,1,3] : [1,1,3]).map(level => ({name,value:{level,mods:[]}})))
];

function parse(args) {
    assert([4,6].includes(args.length) && args[0] === '--live' && args[1] === '--seed', 'see --help');
    const [, , seed, target, flag, value = '1000'] = args;
    if (args.length === 6) assert.equal(flag, '--expected-buy-rate-permille');
    assert(/^(0|[1-9][0-9]{0,2}|1000)$/.test(value), 'expected an integer rate in 0..1000');
    assertAgentSlot(seed, 'seed');
    assert(target === '--formal' || /^--candidate=c-[a-z0-9-]+$/.test(target), 'select one runtime');
    return {seed, candidate:target.split('=')[1], rate:Number(value)};
}

function assertSolOwner(bytes, slot) {
    assertAgentSlot(slot);
    assert(bytes.length >= 18 && bytes.toString('ascii',6,10) === 'TCSO'
        && bytes.toString('utf8',18,18 + bytes.readUInt16BE(16)) === slot, 'unexpected SOL owner');
}

function cleanupSlot(slot) {
    assert(/^cf7_agent_npc_[a-f0-9]{16}$/.test(slot), 'not an NPC regression clone');
    // save-manager only checks flat localhost SOLs. The actual SWF path is nested.
    assert(!findFlashSharedObjectDirs().some(d => fs.existsSync(path.join(d,slot+'.sol'))),
        'unexpected flat SOL, preserving the clone');
    const paths = findOwnedSolFiles({root, slot});
    assert(paths.length > 0, 'missing owned SOL');
    for (const file of paths) assertSolOwner(fs.readFileSync(file),slot);
    for (const file of paths) fs.unlinkSync(file);
    assert(deleteAgentSave({projectRoot:root,slot}).ok);
    assert.equal(captureSlotArtifactSet({root,slot,requireJson:false}).artifacts.length,0);
    assert(!fs.readdirSync(path.join(root,'saves')).some(f => f.startsWith(slot)));
}

function validateSeed(data) {
    const bag = Object.values(data.inventory?.['背包'] || {});
    assert(Array.isArray(data['0']) && data.inventory && bag.length + items.length <= 50, 'seed needs ' + items.length + ' free bag slots');
    assert(!bag.some(s => items.some(x => x.name === s.name)), 'seed already contains a test item');
}

// Observe at the router entrance. A webview message listener installed after Bridge
// sees the automatic commit BEFORE the preview that synchronously triggered it.
function observe() {
    const events = [], input = [];
    function record(dir, message) {
        if (message?.panel === 'npcshop' && message.cmd !== 'tooltip' && message.cmd !== 'close') {
            events.push({dir, ms:performance.now(), message:structuredClone(message)});
        }
    }
    function watch(object, method, dir) {
        const original = object[method];
        object[method] = function (message, ...rest) {
            record(dir, message);
            return original.call(this, message, ...rest);
        };
    }
    const router = window.PanelRuntime?.sharedResponseRouter;
    if (router) watch(router, 'handleResponse', 'response');
    else window.Bridge.on('panel_resp', message => record('response', message));
    watch(window.Bridge, 'send', 'request');
    for (const type of ['mousedown','mouseup','click','dblclick','contextmenu']) {
        document.addEventListener(type, e => {
            if (e.target.closest('.npcshop-panel')) input.push({type,detail:e.detail,trusted:e.isTrusted});
        }, true);
    }
    window.__npcAudit = {events, input};
}

async function verifyScripts(page) {
    const cdp = await page.context().newCDPSession(page);
    const seen = new Map(), checks = {};
    cdp.on('Debugger.scriptParsed', e => seen.set(e.url, e.scriptId));
    try {
        await cdp.send('Debugger.enable');
        for (const name of ['npcshop.js','npcshop-secondary-pages.js','npcshop-runtime.js','inventory-runtime.js']) {
            const scriptId = seen.get('https://overlay.local/modules/' + name);
            assert(scriptId, 'missing executed module ' + name);
            const {scriptSource} = await cdp.send('Debugger.getScriptSource', {scriptId});
            checks[name] = hash(scriptSource);
            assert.equal(checks[name], hash(fs.readFileSync(path.join(root,'launcher/web/modules',name))), name);
        }
    } finally { await cdp.detach(); }
    return checks;
}

async function run(options, journey) {
    assert.equal(process.platform, 'win32');
    assert(!process.env.WEBVIEW2_USER_DATA_FOLDER, 'use the project WebView2 profiles');
    const { chromium } = require('../../../launcher/perf/node_modules/playwright');
    const {seed,candidate} = options;
    const runtimeMode = candidate ? 'isolated_candidate' : 'formal_runtime';
    const bin = resolveRuntimeExecutable(root, runtimeMode);
    if (candidate) assert.equal(bin.deploymentRoot, path.join(root,'tmp/runtime-candidates/v2',candidate),
        'requested candidate must be the candidate selected by the project harness');
    assertAgentSlot(seed);
    const seedPath = path.join(root,'saves',seed + '.json');
    assert(fs.lstatSync(seedPath).isFile() && fs.realpathSync.native(seedPath) === seedPath);
    const seedDigest = captureSlotArtifactSet({root,slot:seed}).setSha256;
    const bytes = fs.readFileSync(seedPath);
    const template = JSON.parse(bytes.toString('utf8'));
    validateSeed(template);
    // Allow the inventory-full case to reach AS2 even with an almost empty seed.
    const gold = Object.keys(template.inventory.背包 || {}).length < 8 ? 650000 : 500000;
    // Long SharedObject names can become ##.../00000001.sol, outside exact slot cleanup.
    const slot = 'cf7_agent_npc_' + randomUUID().replaceAll('-', '').slice(0,16);
    const out = path.join(root,'tmp','npcshop',slot);
    const H = new HarnessOrchestrator(root);
    const report = {slot, runtimeMode, expectedRate:options.rate, sessions:[], trades:[], passed:false};
    let page, browser, preferences, created = false;
    const guard = snapshotPlayerSaves(root);
    function verifyFiles() {
        assert.equal(captureSlotArtifactSet({root,slot:seed}).setSha256, seedDigest, 'seed changed');
        const result = verifyPlayerSavesUnchanged(guard);
        if (!result.ok) report.protectedChanges = result.violations.map(v => ({
            type:v.type, pathHash:hash(v.path)
        }));
        assert(result.ok, 'protected files changed');
        report.protectedFiles = result.checkedFiles;
    }
    function idle() {
        assert.equal(queryLauncherCoreProcesses().length, 0, 'another Launcher is active');
        for (const name of ['compile_state_uncertain.marker','testloader_scratch_inflight.marker']) {
            assert(!fs.existsSync(path.join(root,'scripts',name)), 'Flash verification in progress');
        }
    }
    async function boot() {
        idle();
        const {port} = await Runtime.allocateLoopbackCdpPort();
        const s = await Runtime.withWebViewDebugEnvironment(port, () => H.startSession({
            slot, runtimeMode, bootTimeoutMs:90000, enterTimeoutMs:100000
        }));
        assert(s.ok && s.slot === slot && s.status.readyForRuntimeAutomation, s.error || 'enter failed');
        assert.equal(s.executable, bin.coreExe);
        const identity = s.runtimeIdentity;
        assert(identity.buildIdentity && identity.payloadClosure && identity.coreSha256);
        assert.equal(identity.runtimeMode, runtimeMode);
        assert.equal(identity.processPath, bin.coreExe);
        if (report.sessions.length) {
            assert.notEqual(s.corePid, report.sessions[0].pid);
            assert.deepEqual(identity, report.sessions[0].identity);
        }
        report.sessions.push({pid:s.corePid, identity});
        Runtime.attestLoopbackCdpEndpoint({port,runtimePid:s.corePid,expectedExecutableName:'msedgewebview2.exe'});
        browser = await chromium.connectOverCDP('http://127.0.0.1:' + port, {timeout:15000});
        const overlays = browser.contexts().flatMap(c => c.pages()).filter(p => p.url() === 'https://overlay.local/overlay.html');
        assert.equal(overlays.length, 1);
        page = overlays[0];
        page.setDefaultTimeout(15000);
        preferences = await page.evaluate(keys => Object.fromEntries(keys.map(k => [k,localStorage.getItem(k)])), prefs);
        fs.writeFileSync(path.join(out,'prefs.json'), JSON.stringify(preferences));
        await page.evaluate(observe);
        return page;
    }
    async function detach() {
        if (preferences) {
            await page.evaluate(p => {
                for (const [k,v] of Object.entries(p)) {
                    if (v === null) localStorage.removeItem(k);
                    else localStorage.setItem(k,v);
                    if (localStorage.getItem(k) !== v) throw Error('preference restore failed');
                }
            }, preferences);
            preferences = null;
            report.sessions.at(-1).preferencesRestored = true;
            fs.unlinkSync(path.join(out,'prefs.json'));
        }
        if (browser) await browser.close();
        browser = page = null;
    }
    async function restart(balance) {
        await detach();
        const result = await H.saveAndExit({timeoutMs:65000});
        assert(result.ok && result.exitedCleanly && result.slot === slot, 'save/exit unconfirmed');
        assert.equal(result.saveSummary.gold, balance);
        const saved = captureSlotArtifactSet({root,slot});
        assert(saved.artifacts.some(f => f.kind === 'sol'), 'missing SOL before restart');
        report.saved = saved.artifacts.map(({kind,bytes,sha256}) => ({kind,bytes,sha256}));
        verifyFiles();
        return boot();
    }

    idle();
    fs.mkdirSync(out, {recursive:true});
    console.log('NPC shop evidence:', out);
    try {
        assert(!fs.readdirSync(path.join(root,'saves')).some(f => f.startsWith(slot)));
        assert.equal(findOwnedSolFiles({root,slot}).length, 0);
        assert(!findFlashSharedObjectDirs().some(d => fs.existsSync(path.join(d,slot+'.sol'))));
        const clone = cloneSave({projectRoot:root, fromSlot:seed, toSlot:slot, patches:{gold,addItems:items}});
        assert(clone.ok && clone.removedSolCount === 0);
        created = true;
        await journey({H, boot, restart, report, out});
        report.readback = true;
    } catch (error) {
        report.failure = error.code || error.name;
        console.error('journey stopped:', report.failure, error.message.slice(0,180));
        throw error;
    } finally {
        // Never retry a trade or a save on timeout. Retain any failed run's clone.
        try {
            try { await detach(); }
            finally {
                if (H.activeSession) assert((await H.shutdownSession({forceOnTimeout:false})).ok);
                verifyFiles();
            }
            if (report.readback) {
                idle();
                cleanupSlot(slot);
                created = false;
                verifyFiles();
                report.passed = true;
            }
        } finally {
            report.cloneRetained = created;
            fs.writeFileSync(path.join(out,'result.json'), JSON.stringify(report,null,2));
        }
    }
    console.log('NPC shop passed:', report.trades.length, 'commits, balance', report.balance,
        'protected files', report.protectedFiles);
}

module.exports = { run, parse, verifyScripts, validateSeed, assertSolOwner, observe };
