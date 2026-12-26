#!/usr/bin/env node
'use strict';

// Executes production Web request/response and enter functions. Only DOM/rendering,
// clocks and transport are substituted; Host legality is tested by the real C# suite.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(ROOT, 'launcher/web/modules', name), 'utf8');
const fixtureScope = { window: {} };
vm.runInNewContext(read('arena/dev/host-preview-fixtures.js'), fixtureScope);
const fixtures = JSON.parse(JSON.stringify(fixtureScope.window.ArenaHarnessPreviewFixtures));
let passed = 0;
function test(name, run) { run(); passed++; console.log('PASS ' + name); }

function harness() {
    const sent = [], timers = [], listeners = {}, closes = [], statuses = [];
    const context = { console, Set, Object, Array, Number, String, Math,
        setTimeout(fn) { timers.push(fn); return timers.length; }, clearTimeout() {},
        document: { getElementById() { return null; }, createElement() { return { textContent: '', innerHTML: '' }; } },
        Workbench: { WorkbenchState: { PENDING: 'pending', ERROR: 'error', READY: 'ready', IDLE: 'idle' } },
        WorkbenchComponents: {}, EnemyPortraits: {}, MercPortraits: {},
        Bridge: { send(message) { sent.push(message); return true; }, on(type, cb) { listeners[type] = cb; } },
        Panels: { getActive() { return 'arena'; } },
        ArenaCustomEditor: {}, ArenaShell: { requestClose(options) { closes.push(options); } }
    };
    context.window = context;
    vm.createContext(context);
    vm.runInContext(read('arena/arena-core.js'), context);
    // Test-only access to the exact production entry function, without a second implementation.
    const browser = read('arena/arena-challenge-browser.js').replace('window.ArenaChallengeBrowser = {',
        'window.ArenaChallengeBrowser = { enterChallengeForTests: enterChallenge,');
    vm.runInContext(browser, context);
    ['renderCardSummary', 'renderOpponents'].forEach(name => {
        context.ArenaChallengeBrowser[name] = function() {};
    });
    vm.runInContext(read('arena/arena-preview-authority.js'), context);
    const S = context.ArenaCore.state;
    S._session = 1;
    S._snapshot = { money: 100000 };
    S._activeCards = [{ id: 'session:arena-10', mode: 'standard', standardRole: 'monster', deposit: 500, reward: 1000 }];
    S._commitBar = { update(value) { statuses.push(value); } };
    function respond(message) { listeners.panel_resp(Object.assign({ panel: 'arena' }, message)); }
    function preview(opponents, overrides) {
        context.ArenaPreviewAuthority.requestPreviewForCard(0);
        const request = sent[sent.length - 1];
        respond(Object.assign({ success: true, cmd: 'preview', callId: request.callId,
            calibratedRosterId: 'session:plan:' + request.generation, generation: request.generation,
            kind: 'monster', faction: '关卡组合', source: 'meta-team', opponents: opponents }, overrides));
        return request;
    }
    return { context, S, sent, timers, closes, statuses, respond, preview };
}

function customPveHarness() {
    const h = harness();
    vm.runInContext(read('arena-custom-match-code.js'), h.context);
    vm.runInContext(read('arena-unit-catalog.js'), h.context);
    const editor = read('arena/arena-custom-editor.js').replace('window.ArenaCustomEditor = {',
        'window.ArenaCustomEditor = { startCustomPveMatchForTests: startCustomPveMatch,');
    vm.runInContext(editor, h.context);
    h.parsed = h.context.ArenaCustomMatchCode.parseMatchCode(
        'CF7ARENA:v1;mode=pve;seed=3307;enemy=u44@30x1;player=current',
        { unitCatalog: h.context.ArenaUnitCatalog.units });
    h.S._activeMode = 'custom';
    h.S._customMatch = { code: h.parsed.canonical, parsed: h.parsed };
    h.S._customEditor = { mode: 'pve' };
    h.start = () => h.context.ArenaCustomEditor.startCustomPveMatchForTests(h.parsed);
    return h;
}

function loadShellLifecycle(h) {
    h.S._moneyEl = { textContent: '' };
    h.context.ArenaResult = { clearCustomPoll() {}, normalizeCustomResultInitData() { return null; } };
    h.context.PanelTooltip = { hide() {} };
    // DOM construction is outside this VM scope; onOpen/onClose and their write state are real.
    h.context.ArenaChallengeBrowser.rebuildForMode = mode => { h.S._activeMode = mode; h.S._activeCards = []; };
    vm.runInContext(read('arena/arena-shell.js'), h.context);
}

test('automatic preview works without Web sampling catalogs and preserves all 24 ordered entities', () => {
    const h = harness();
    // Captured from the actual complete-catalog Host generation/enter contract.
    const opponents = fixtures.monster24.opponents;
    const request = h.preview(opponents);
    assert.deepStrictEqual(Object.keys(request).sort(), ['type', 'panel', 'cmd', 'callId', 'cardIndex', 'cardId', 'generation'].sort());
    assert.strictEqual(h.S._previewCache[0].length, 24);
    assert.deepStrictEqual(Array.from(h.S._previewCache[0], x => x.type), opponents.map(x => x.type));
    assert.strictEqual(h.S._previewPlan[0].generation, request.generation);
    assert.strictEqual(h.context.ArenaPreviewAuthority.sampleMixedSquadForTests, undefined);
    assert.strictEqual(JSON.stringify(h.S._previewCache[0]), JSON.stringify(opponents));
});

test('actual 24 and 32 entity responses retain all reserves while formation binds only the first twelve', () => {
    for (const fixture of [fixtures.monster24, fixtures.monster32]) {
        const h = harness();
        vm.runInContext(read('arena/arena-formation-stage.js'), h.context);
        h.preview(fixture.opponents);
        const layout = h.context.ArenaFormationStage.computeFormationSlots(h.S._previewCache[0]);
        assert.strictEqual(layout.totalCount, fixture.opponents.length);
        assert.strictEqual(layout.slots.length, 12);
        assert.strictEqual(layout.overflowCount, fixture.opponents.length - 12);
        h.context.ArenaChallengeBrowser.enterChallengeForTests(0, h.S._activeCards[0], h.S._previewCache[0]);
        const request = h.sent[h.sent.length - 1];
        assert.deepStrictEqual(Array.from(request.formation, slot => slot.oppIndex), Array.from({ length: 12 }, (_, i) => i));
        assert.strictEqual(h.S._previewCache[0].length, fixture.opponents.length);
        assert.strictEqual(request.roster, undefined);
    }
});

test('real no-merc meta and synthetic responses hydrate visuals without changing identity, order or parameters', () => {
    for (const fixture of [fixtures.noMercMeta, fixtures.noMercSynthetic]) {
        const h = harness();
        vm.runInContext(read('arena-unit-catalog.js'), h.context);
        h.preview(fixture.opponents, { source: fixture.source, kind: fixture.kind });
        const projected = h.S._previewCache[0];
        assert.strictEqual(projected.length, fixture.opponents.length);
        projected.forEach((row, i) => {
            assert.strictEqual(row.type, fixture.opponents[i].type);
            assert.strictEqual(row.level, fixture.opponents[i].level);
            assert.strictEqual(JSON.stringify(row.parameters), JSON.stringify(fixture.opponents[i].parameters));
            if (row.rosterKind === 'humanoid') {
                const catalog = h.context.ArenaUnitCatalog.units.find(unit => unit.type === row.type);
                assert.strictEqual(row.portraitKind, 'dressup');
                assert.strictEqual(JSON.stringify(row.portrait.actor), JSON.stringify(catalog.portrait.actor));
            }
        });
    }
});

test('enter sends frozen identity and no roster, parameters or economic override', () => {
    const h = harness();
    h.preview(Array.from({ length: 24 }, (_, i) => ({ type: '兵种' + i, level: 60, parameters: { damage: i } })));
    const plan = h.S._previewPlan[0];
    h.context.ArenaChallengeBrowser.enterChallengeForTests(0, h.S._activeCards[0], h.S._previewCache[0]);
    const request = h.sent[h.sent.length - 1];
    assert.strictEqual(request.cmd, 'enter');
    assert.strictEqual(request.calibratedRosterId, plan.calibratedRosterId);
    assert.strictEqual(request.generation, plan.generation);
    for (const key of ['roster', 'expr', 'deposit', 'reward', 'pool', 'faction', 'opponentCount', 'parameters']) assert(!(key in request), key);
    h.context.ArenaChallengeBrowser.enterChallengeForTests(0, h.S._activeCards[0], h.S._previewCache[0]);
    assert.strictEqual(h.sent.filter(x => x.cmd === 'enter').length, 1, 'double submit must not dispatch');
});

test('calibrated six-entity group displays the frozen four-slot budget', () => {
    const h = harness();
    h.preview(Array.from({ length: 6 }, (_, i) => ({ type: '兵种' + i, level: 60, isMonster: true,
        sourceGroupId: 'calibrated@1', rosterKind: 'nonhuman' })), { source: 'calibrated-roster', equivalentCount: 4 });
    h.S._selectedCardIdx = 0;
    h.S._detailMetaEl = {};
    h.context.ArenaChallengeBrowser.renderDetailMeta(h.S._activeCards[0], h.S._previewCache[0]);
    assert.match(h.S._detailMetaEl.innerHTML, /等效 ×4/);
    assert.match(h.S._detailMetaEl.innerHTML, /实体 ×6/);
    assert.match(h.S._detailMetaEl.innerHTML, /怪物组 ×1/);
});

test('only a terminal failure retires the submitted plan and requires a deliberate new preview', () => {
    for (const hidden of [false, true]) {
        const h = harness(), card = h.S._activeCards[0];
        card.isHiddenChallenge = hidden;
        const opponents = hidden ? [{ hidden: true }] : [{ type: '兵种185', level: 60 }];
        h.preview(opponents);
        const plan = h.S._previewPlan[0];
        const send = () => h.context.ArenaChallengeBrowser.enterChallengeForTests(0, card, opponents);
        send();
        const request = h.sent.at(-1);
        h.respond({ callId: request.callId, success: false, error: 'arena_enter_unknown', requiresReconcile: true });
        assert.strictEqual(h.S._previewPlan[0], plan);
        h.respond({ callId: request.callId, success: false, error: 'stage_load_failed' });
        assert.strictEqual(h.S._previewCache[0], undefined);
        assert.strictEqual(h.S._previewPlan[0], undefined);
        assert.match(h.S._previewError[0], hidden ? /全部重抽/ : /换一批/);
        send();
        assert.strictEqual(h.sent.length, 2);
        if (hidden) continue;
        h.preview(opponents);
        send();
        assert.strictEqual(h.sent.at(-1).cmd, 'enter');
        assert.notStrictEqual(h.sent.at(-1).calibratedRosterId, plan.calibratedRosterId);
    }
});

test('missing or mismatched plan proof never enables a successful preview', () => {
    for (const override of [{ calibratedRosterId: '' }, { generation: -1 }, { opponents: [] }]) {
        const h = harness(); h.preview([{ type: '兵种50' }], override);
        assert.strictEqual(h.S._previewCache[0], undefined);
        assert.strictEqual(h.S._previewPlan[0], undefined);
        assert(h.S._previewError[0]);
    }
});

test('late preview cannot replace a rerolled generation or remapped card', () => {
    const h = harness();
    h.context.ArenaPreviewAuthority.requestPreviewForCard(0);
    const old = h.sent[0];
    delete h.S._previewPending[0];
    h.context.ArenaPreviewAuthority.requestPreviewForCard(0);
    const fresh = h.sent[1];
    assert(fresh.generation > old.generation);
    h.respond({ success: true, callId: old.callId, generation: old.generation, calibratedRosterId: 'old', opponents: [{ name: 'old' }] });
    assert.strictEqual(h.S._previewPlan[0], undefined);
    h.S._activeCards[0] = { id: 'other-session:arena-10' };
    h.respond({ success: true, callId: fresh.callId, generation: fresh.generation, calibratedRosterId: 'fresh', opponents: [{ name: 'fresh' }] });
    assert.strictEqual(h.S._previewPlan[0], undefined);
});

test('failed refresh discards previous successful plan and does not fall back locally', () => {
    const h = harness(); h.preview([{ type: '兵种50' }]);
    h.context.ArenaPreviewAuthority.requestPreviewForCard(0);
    const request = h.sent[h.sent.length - 1];
    h.respond({ success: false, callId: request.callId, error: 'no_roster_candidates' });
    assert.strictEqual(h.S._previewPlan[0], undefined);
    assert.strictEqual(h.S._previewCache[0], undefined);
    assert(h.S._previewError[0].includes('解锁'));
});

test('timeout and Host unknown result preserve exact pending until late terminal proof', () => {
    const h = harness(); h.preview([{ type: '兵种50' }]);
    h.context.ArenaChallengeBrowser.enterChallengeForTests(0, h.S._activeCards[0], h.S._previewCache[0]);
    const request = h.sent[h.sent.length - 1];
    h.timers[h.timers.length - 1]();
    assert.strictEqual(h.S._busy, true);
    assert.strictEqual(h.S._enterUnknown, true);
    assert.strictEqual(typeof h.S._pendingReq[request.callId], 'function');
    h.respond({ callId: request.callId, success: false, error: 'arena_enter_unknown', requiresReconcile: true });
    assert.strictEqual(typeof h.S._pendingReq[request.callId], 'function');
    h.context.ArenaChallengeBrowser.enterChallengeForTests(0, h.S._activeCards[0], h.S._previewCache[0]);
    assert.strictEqual(h.sent.filter(x => x.cmd === 'enter').length, 1);
    h.respond({ callId: request.callId, success: true, closePanel: true });
    assert.strictEqual(h.S._enterUnknown, false);
    assert.strictEqual(h.S._enterRequest, null);
    assert.strictEqual(h.closes.length, 1);
});

test('old-session terminal resolves pending without closing a newly opened panel', () => {
    const h = harness(); h.preview([{ type: '兵种50' }]);
    h.context.ArenaChallengeBrowser.enterChallengeForTests(0, h.S._activeCards[0], h.S._previewCache[0]);
    const request = h.sent[h.sent.length - 1];
    h.S._session++;
    h.respond({ callId: request.callId, success: true, closePanel: true });
    assert.strictEqual(h.S._enterRequest, null);
    assert.strictEqual(h.closes.length, 0);
    assert.strictEqual(h.sent[h.sent.length - 1].cmd, 'snapshot');
});

test('the real close lifecycle preserves an unresolved exact enter callback', () => {
    const h = harness(); h.preview([{ type: '兵种50' }]);
    h.context.ArenaChallengeBrowser.enterChallengeForTests(0, h.S._activeCards[0], h.S._previewCache[0]);
    const request = h.sent[h.sent.length - 1];
    loadShellLifecycle(h);
    h.context.ArenaShell.onClose();
    assert.strictEqual(h.S._busy, true);
    assert.strictEqual(typeof h.S._pendingReq[request.callId], 'function');
    assert.strictEqual(Object.keys(h.S._previewPlan).length, 0);
    h.context.Panels.getActive = () => 'stage-select';
    h.context.Panels.close = () => { throw new Error('late result must not close another panel'); };
    h.respond({ callId: request.callId, success: true, closePanel: true });
    assert.strictEqual(h.S._busy, false);
    assert.strictEqual(h.S._enterRequest, null);
});

test('real custom_pve parser and entry retain custom roster while sharing the exact enter lifecycle', () => {
    const h = customPveHarness();
    const notices = [];
    h.context.ArenaCore.showToast = (message) => notices.push(message);
    h.start();
    const request = h.sent[h.sent.length - 1];
    assert.strictEqual(request.cmd, 'enter');
    assert.strictEqual(request.mode, 'custom_pve');
    assert.strictEqual(request.matchCode, h.parsed.canonical);
    assert.strictEqual(JSON.stringify(request.roster), JSON.stringify(h.parsed.enterPayload.roster));
    assert.strictEqual(request.calibratedRosterId, undefined, 'custom PVE keeps its separately validated input');
    assert.strictEqual(h.S._enterRequest.callId, request.callId);
    h.start();
    assert.strictEqual(h.sent.filter(message => message.cmd === 'enter').length, 1);
    h.respond({ callId: request.callId, success: true, closePanel: true });
    assert.strictEqual(h.S._busy, false);
    assert.strictEqual(h.S._enterRequest, null);
    assert.strictEqual(h.closes.length, 1);
    assert.ok(notices.includes('玩家对怪物挑战已确认'));
    assert.ok(notices.every(text => !text.includes('已开始')), 'entry receipt must not announce combat before Start');
});

test('custom_pve timeout, Host unknown and malformed replies retain responsibility until exact late success', () => {
    const h = customPveHarness(); h.start();
    const request = h.sent[h.sent.length - 1];
    h.timers[h.timers.length - 1]();
    for (const response of [
        { success: false, error: 'arena_enter_unknown', requiresReconcile: true },
        { success: 'true', closePanel: true }, { success: true, closePanel: false }, { success: false },
    ]) {
        h.respond(Object.assign({ callId: request.callId }, response));
        assert.strictEqual(h.S._busy, true);
        assert.strictEqual(h.S._enterUnknown, true);
        assert.strictEqual(typeof h.S._pendingReq[request.callId], 'function');
        h.start();
        assert.strictEqual(h.sent.filter(message => message.cmd === 'enter').length, 1);
    }
    h.respond({ callId: request.callId, success: true, closePanel: true });
    assert.strictEqual(h.S._enterUnknown, false);
    assert.strictEqual(h.S._enterRequest, null);
    assert.strictEqual(h.closes.length, 1);
});

test('custom_pve exact failure settles pending without closing and permits a deliberate later submission', () => {
    const h = customPveHarness(); h.start();
    const request = h.sent[h.sent.length - 1];
    h.respond({ callId: request.callId, success: false, error: 'stage_state_changed' });
    assert.strictEqual(h.S._busy, false);
    assert.strictEqual(h.S._enterUnknown, false);
    assert.strictEqual(h.S._enterRequest, null);
    assert.strictEqual(h.closes.length, 0);
    h.start();
    assert.strictEqual(h.sent.filter(message => message.cmd === 'enter').length, 2);
});

test('custom_pve close and real reopen preserve unknown, and late terminal cannot close the replacement arena', () => {
    const h = customPveHarness(); h.start();
    const request = h.sent[h.sent.length - 1];
    h.timers[h.timers.length - 1]();
    loadShellLifecycle(h);
    h.context.Panels.close = () => { throw new Error('old PVE must not close replacement arena'); };
    h.context.ArenaShell.onClose();
    h.context.ArenaShell.onOpen(null, {});
    assert.strictEqual(h.S._busy, true);
    assert.strictEqual(h.S._enterUnknown, true);
    assert.strictEqual(typeof h.S._pendingReq[request.callId], 'function');
    const read = h.sent[h.sent.length - 1];
    assert.strictEqual(read.cmd, 'snapshot');
    h.respond({ callId: read.callId, success: false, error: 'arena_enter_pending', requiresReconcile: true });
    assert.strictEqual(h.S._busy, true, 'a fresh read cannot unlock the unresolved write');
    h.respond({ callId: request.callId, success: true, closePanel: true });
    assert.strictEqual(h.S._busy, false);
    assert.strictEqual(h.S._enterUnknown, false);
    assert.strictEqual(h.S._enterRequest, null);
    assert.strictEqual(h.sent.filter(message => message.cmd === 'snapshot').length, 2);
});

test('custom_pve late success after close cannot close a successor stage-select panel', () => {
    const h = customPveHarness(); h.start();
    const request = h.sent[h.sent.length - 1];
    loadShellLifecycle(h);
    h.context.ArenaShell.onClose();
    h.context.Panels.getActive = () => 'stage-select';
    h.context.Panels.close = () => { throw new Error('old PVE must not close successor panel'); };
    h.respond({ callId: request.callId, success: true, closePanel: true });
    assert.strictEqual(h.S._busy, false);
    assert.strictEqual(h.S._enterRequest, null);
    assert.strictEqual(h.sent.filter(message => message.cmd === 'snapshot').length, 0);
});

test('a stale snapshot is discarded before touching current session state', () => {
    const h = harness();
    h.context.ArenaPreviewAuthority.requestSnapshot();
    const old = h.sent[h.sent.length - 1];
    h.S._session++;
    h.respond({ callId: old.callId, success: true, snapshot: { money: -1, knownEnemies: ['stale'] } });
    assert.strictEqual(h.S._snapshot.money, 100000);
    assert.strictEqual(h.S._knownEnemyCount, 0);
});

test('runtime rejection diagnostics are actionable and do not echo hidden roster data', () => {
    const h = harness();
    for (const code of ['stale_arena_session', 'invalid_plan_identity', 'preview_expired', 'roster_unit_unavailable',
        'roster_unit_locked', 'roster_unit_protected', 'roster_merc_unavailable', 'stage_state_changed']) {
        const text = h.context.ArenaCore.errorMessage(code);
        assert.notStrictEqual(text, code);
        assert(/重新|更新|基地/.test(text), code);
        assert(!/兵种\d|mercId|calibratedRosterId/.test(text), code);
    }
});

test('hidden preview stores only the redacted placeholder and identity', () => {
    const h = harness(); h.S._activeCards[0].isHiddenChallenge = true;
    h.preview([{ hidden: true }], { kind: 'mixed', faction: undefined, source: undefined });
    assert.deepStrictEqual(Array.from(h.S._previewCache[0], x => Object.keys(x)), [['hidden']]);
    assert.strictEqual(h.S._previewPlan[0].faction, '');
});

console.log('Arena frozen-plan Web projection: ' + passed + ' passed.');
