#!/usr/bin/env node
'use strict';

const assert = require('assert');
const PanelRuntime = require('../launcher/web/modules/panel-runtime.js');
const DiscardModule = require('../launcher/web/modules/character-build/character-build-candidate-discard.js');
const Projection = require('../launcher/web/modules/character-build/character-build-projection.js');

let passed = 0;
function test(name, run) {
    run();
    passed++;
    process.stdout.write('ok - ' + name + '\n');
}

function timers() {
    const rows = [];
    return {
        rows,
        setTimer(callback) {
            const row = {callback, cleared:false};
            rows.push(row);
            return row;
        },
        clearTimer(row) { row.cleared = true; },
        expire() {
            const row = rows.slice().reverse().find(value => !value.cleared);
            assert(row, 'expected live timer');
            row.callback();
        }
    };
}

function candidate(slot, lease, overrides) {
    const item = Object.assign({
        name:'磨损防具',
        displayName:'磨损防具',
        icon:'磨损防具',
        itemKind:'equipment',
        majorType:'防具',
        use:'上装装备',
        quantity:1,
        enhancementLevel:0,
        tierSlotUsed:false,
        modSlotUsed:0
    }, overrides && overrides.item || {});
    return Object.assign({
        key:'backpack:' + slot + ':' + lease,
        name:item.displayName,
        type:item.use,
        physicalSlot:slot,
        blocked:false,
        discardable:true,
        presentation:item,
        raw:{
            physicalSlot:slot,
            item:item,
            source:{
                containerId:'背包',
                slot:slot,
                expectedLease:lease
            }
        }
    }, overrides || {});
}

function backpackSnapshot(slotCount) {
    return [{
        containerId:'背包',
        offset:0,
        limit:50,
        capacity:50,
        accessibleCapacity:50,
        slots:new Array(slotCount || 0)
    }];
}

function fixture() {
    const sent = [];
    const states = [];
    const settled = [];
    const clock = timers();
    const router = new PanelRuntime.PanelResponseRouter();
    const controller = new DiscardModule.Controller({
        send(message) { sent.push(message); return true; },
        setTimer:clock.setTimer,
        clearTimer:clock.clearTimer,
        timeoutMs:100,
        sessionNonce:'candidate-discard-test',
        router,
        onState(state, reason, debug) { states.push({state, reason, debug}); },
        onSettled(response, committed, pending) { settled.push({response, committed, pending}); }
    });
    assert.strictEqual(controller.bind('panel.workbench.build.1', 9), true);
    return {controller, sent, states, settled, clock, router};
}

test('sourceOf validates exact backpack candidate source and rejects near-shapes', function() {
    assert.deepStrictEqual(DiscardModule.sourceOf(candidate(4, 'lease.4')), {
        containerId:'背包', slot:4, expectedLease:'lease.4'
    });
    const wrongContainer = candidate(4, 'lease.4');
    wrongContainer.raw.source.containerId = '战备箱';
    assert.strictEqual(DiscardModule.sourceOf(wrongContainer), null);

    const extraKey = candidate(4, 'lease.4');
    extraKey.raw.source.quantity = 1;
    assert.strictEqual(DiscardModule.sourceOf(extraKey), null);

    const mismatchSlot = candidate(4, 'lease.4');
    mismatchSlot.raw.physicalSlot = 5;
    assert.strictEqual(DiscardModule.sourceOf(mismatchSlot), null);

    assert.strictEqual(DiscardModule.sourceOf(candidate(50, 'lease.50')), null);
    assert.strictEqual(DiscardModule.sourceOf(candidate(-1, 'lease.neg')), null);
});

test('buildConfirmSpec renders destructive modal copy and high-value highlights', function() {
    let confirmed = 0;
    const plain = DiscardModule.buildConfirmSpec(candidate(1, 'lease.1', {
        item:{displayName:'普通药剂', quantity:5, enhancementLevel:0, tierSlotUsed:false, modSlotUsed:0}
    }), () => { confirmed++; });
    assert.strictEqual(plain.kind, 'discard');
    assert.strictEqual(plain.title, '丢弃 普通药剂？');
    assert.strictEqual(plain.message, '将丢弃整组，共 5 件。');
    assert.strictEqual(plain.detail, '丢弃后无法找回。');
    plain.actions[1].onSelect();
    assert.strictEqual(confirmed, 1);

    const enhanced = DiscardModule.buildConfirmSpec(candidate(2, 'lease.2', {
        item:{displayName:'镜之虎彻', quantity:1, enhancementLevel:12, tierSlotUsed:true, modSlotUsed:2}
    }));
    assert(enhanced.detail.includes('强化 +12'));
    assert(enhanced.detail.includes('已进阶'));
    assert(enhanced.detail.includes('已装 2 件插件'));
    assert(enhanced.detail.includes('丢弃后无法找回'));
});

test('exact discard wire envelope carries fenced character_build_candidate context and settles commit', function() {
    const fx = fixture();
    const row = candidate(7, 'lease.7');
    const callId = fx.controller.discard(row);
    assert(callId);
    assert.strictEqual(fx.controller.debugState().state, 'write_pending');
    assert.strictEqual(fx.sent.length, 1);
    const msg = fx.sent[0];
    assert.deepStrictEqual(Object.keys(msg).sort(), [
        'callId', 'cmd', 'domain', 'panel', 'panelInstanceId', 'payload', 'type'
    ]);
    assert.strictEqual(msg.type, 'panel');
    assert.strictEqual(msg.panel, 'workbench');
    assert.strictEqual(msg.domain, 'inventory');
    assert.strictEqual(msg.cmd, 'discard');
    assert.strictEqual(msg.panelInstanceId, 'panel.workbench.build.1');
    assert.deepStrictEqual(msg.payload, {
        v:1,
        source:{containerId:'背包', slot:7, expectedLease:'lease.7'},
        context:{kind:'character_build_candidate', sessionGeneration:9}
    });

    assert.strictEqual(fx.router.handleResponse({
        type:'panel_resp',
        panel:'workbench',
        domain:'inventory',
        cmd:'discard',
        callId:msg.callId,
        panelInstanceId:msg.panelInstanceId,
        success:true,
        v:1,
        operation:'discard',
        discarded:{displayName:'磨损防具'},
        snapshots:backpackSnapshot(10)
    }), true);
    assert.strictEqual(fx.controller.debugState().state, 'idle');
    assert.strictEqual(fx.settled.length, 1);
    assert.strictEqual(fx.settled[0].committed, true);
    assert.strictEqual(fx.settled[0].response.snapshots[0].containerId, '背包');
});

test('definitive rejection returns to idle without replaying discard', function() {
    const fx = fixture();
    const callId = fx.controller.discard(candidate(3, 'lease.3'));
    assert(callId);
    assert.strictEqual(fx.router.handleResponse({
        type:'panel_resp',
        panel:'workbench',
        domain:'inventory',
        cmd:'discard',
        callId,
        panelInstanceId:'panel.workbench.build.1',
        success:false,
        error:'stale_state'
    }), true);
    assert.strictEqual(fx.controller.debugState().state, 'idle');
    assert.strictEqual(fx.sent.length, 1);
    assert.strictEqual(fx.settled.length, 1);
    assert.strictEqual(fx.settled[0].committed, false);
    assert.strictEqual(fx.settled[0].response.error, 'stale_state');
});

test('unknown discard write never replays discard and reconciles via fenced backpack snapshot', function() {
    const fx = fixture();
    const row = candidate(9, 'lease.9');
    assert(fx.controller.discard(row));
    assert.strictEqual(fx.sent.length, 1);
    assert.strictEqual(fx.sent[0].cmd, 'discard');

    // Expire discard -> enters needs_reconcile and immediately sends non-destructive snapshot probe
    fx.clock.expire();
    assert.strictEqual(fx.sent.length, 2);
    const probe1 = fx.sent[1];
    assert.strictEqual(probe1.cmd, 'snapshot');
    assert.deepStrictEqual(probe1.payload, {
        v:1,
        requests:[{containerId:'背包', offset:0, limit:50}],
        context:{kind:'character_build_candidate', sessionGeneration:9}
    });
    assert.strictEqual(fx.controller.debugState().state, 'reconcile_pending');

    // First reconcile probe also times out -> remains locked in needs_reconcile
    fx.clock.expire();
    assert.strictEqual(fx.controller.debugState().state, 'needs_reconcile');
    assert.strictEqual(fx.settled.length, 0);

    // Same-session bind must NOT clear needs_reconcile lock
    assert.strictEqual(fx.controller.bind('panel.workbench.build.1', 9), true);
    assert.strictEqual(fx.controller.debugState().state, 'needs_reconcile');

    // Calling discard() while in needs_reconcile only issues non-destructive snapshot reconcile
    const retryCallId = fx.controller.discard(row);
    assert(retryCallId);
    assert.strictEqual(fx.sent.length, 3);
    assert.strictEqual(fx.sent[2].cmd, 'snapshot');

    // Valid backpack snapshot unlocks write gate and settles reconciled=true
    assert.strictEqual(fx.router.handleResponse({
        type:'panel_resp',
        panel:'workbench',
        domain:'inventory',
        cmd:'snapshot',
        callId:retryCallId,
        panelInstanceId:'panel.workbench.build.1',
        success:true,
        v:1,
        snapshots:backpackSnapshot(8)
    }), true);
    assert.strictEqual(fx.controller.debugState().state, 'idle');
    assert.strictEqual(fx.settled.length, 1);
    assert.strictEqual(fx.settled[0].committed, false);
    assert.strictEqual(fx.settled[0].response.reconciled, true);
    assert.strictEqual(fx.sent.filter(m => m.cmd === 'discard').length, 1);
});

test('malformed success without backpack snapshots enters reconcile instead of trusting success', function() {
    const fx = fixture();
    const callId = fx.controller.discard(candidate(5, 'lease.5'));
    assert.strictEqual(fx.router.handleResponse({
        type:'panel_resp',
        panel:'workbench',
        domain:'inventory',
        cmd:'discard',
        callId,
        panelInstanceId:'panel.workbench.build.1',
        success:true,
        operation:'discard',
        snapshots:[]
    }), true);
    assert.strictEqual(fx.controller.debugState().state, 'reconcile_pending');
    assert.strictEqual(fx.sent[1].cmd, 'snapshot');
});

test('CharacterBuildProjection marks valid backpack rows discardable even when blocked for equipping', function() {
    const projected = Projection.viewCandidates({
        target:{kind:'backpack'},
        candidateScope:'backpack',
        backpackVersion:3,
        candidates:[
            {
                physicalSlot:0,
                disabled:true,
                blockedReason:'incompatible_item',
                item:{name:'废铁零件', displayName:'废铁零件', icon:'废铁零件', itemKind:'stack', majorType:'材料', use:'材料', quantity:4},
                source:{containerId:'背包', slot:0, expectedLease:'lease.mat.0'}
            },
            {
                physicalSlot:1,
                disabled:true,
                blockedReason:'level_locked',
                item:{name:'高阶步枪', displayName:'高阶步枪', icon:'高阶步枪', itemKind:'equipment', majorType:'武器', use:'长枪', enhancementLevel:0},
                source:{containerId:'背包', slot:1, expectedLease:'lease.gun.1'}
            },
            {
                physicalSlot:2,
                disabled:false,
                blockedReason:'',
                item:{name:'非法源', displayName:'非法源', icon:'非法源', itemKind:'equipment', majorType:'武器', use:'长枪', enhancementLevel:1},
                source:{containerId:'战备箱', slot:2, expectedLease:'lease.box.2'}
            }
        ]
    });
    assert.strictEqual(projected[0].blocked, true);
    assert.strictEqual(projected[0].discardable, true);
    assert.strictEqual(projected[1].blocked, true);
    assert.strictEqual(projected[1].discardable, true);
    assert.strictEqual(projected[2].discardable, false);
});

process.stdout.write('PASS ' + passed + ' character-build candidate discard tests\n');
