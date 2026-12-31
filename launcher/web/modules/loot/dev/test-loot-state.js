#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const LootState = require('../loot-state.js');
const LootRuntime = require('../loot-runtime.js');
const LootOrganizer = require('../loot-organizer.js');
const PanelRuntime = require('../../panel-runtime.js');

function loadLootView() {
    const context = {setTimeout:setTimeout, clearTimeout:clearTimeout};
    const source = fs.readFileSync(path.join(__dirname, '..', 'loot-view.js'), 'utf8');
    vm.runInNewContext(source + '\nthis.__lootView = LootView;', context,
        {filename:'loot-view.js'});
    return context.__lootView;
}

const LootView = loadLootView();

const identity = {
    panelInstanceId:'panel.loot.test.1', chestSessionId:'chest.test.1', lootContainerId:'loot.test.1',
    containerEpoch:7, source:'map_chest'
};

function slot(index, name, lease, targetDomain) {
    return name ? {physicalSlot:index, occupied:true, slotLease:lease,
        targetDomain:targetDomain || 'inventory',
        item:{name:name, displayName:name, icon:name, itemKind:'stack', quantity:1}}
        : {physicalSlot:index, occupied:false, slotLease:'lease.empty.' + index, item:null};
}
function windowSnapshot(containerId, slots, closeLease) {
    return {containerId, offset:0, limit:slots.length, capacity:slots.length,
        accessibleCapacity:slots.length, snapshotSeq:1, containerVersion:1, closeLease:closeLease || '', slots};
}
function active(revision, lootSlots, extra) {
    extra = extra || {};
    return Object.assign({success:true, error:'', authorityRevision:revision,
        lastAppliedOperationId:extra.lastAppliedOperationId || '', state:'LOOT_ACTIVE',
        remainingCount:lootSlots.filter(x => x.occupied).length,
        closeLease:'close.' + revision,
        snapshots:[windowSnapshot(identity.lootContainerId, lootSlots, 'close.' + revision),
            windowSnapshot('背包', [slot(0), slot(1)]),
            windowSnapshot('药剂栏', [slot(0),slot(1),slot(2),slot(3),
                slot(4),slot(5),slot(6),slot(7)])], tooltip:null,materials:null,
        terminal:null}, extra);
}
function terminal(revision, kind, operationId, remaining) {
    return {success:true,error:'',authorityRevision:revision,lastAppliedOperationId:operationId,
        state:kind,remainingCount:remaining,closeLease:'',snapshots:[],tooltip:null,materials:null,
        terminal:{kind,reason:kind.toLowerCase(),remainingCount:remaining}};
}
function suspended(revision, operationId, remaining) {
    return {success:true,error:'',authorityRevision:revision,lastAppliedOperationId:operationId,
        state:'LOOT_SUSPENDED',remainingCount:remaining,closeLease:'',snapshots:[],tooltip:null,materials:null,
        terminal:null};
}
function rejectedNoWrite(error, revision, remaining, lastAppliedOperationId) {
    return {success:false,error,authorityRevision:revision,
        lastAppliedOperationId:lastAppliedOperationId || '',state:'LOOT_ACTIVE',
        remainingCount:remaining,closeLease:'',snapshots:[],tooltip:null,materials:null,terminal:null};
}

function hostFencedReconcile(revision, remaining, lastAppliedOperationId) {
    return {success:false,error:'reconcile_required',authorityRevision:revision,
        lastAppliedOperationId:lastAppliedOperationId || '',state:'LOOT_ACTIVE',
        remainingCount:remaining,closeLease:'',snapshots:[],tooltip:null,materials:null,terminal:null};
}

function rewardRoot(response, rootOperationId, rootStatus, resultKind, options) {
    options=options||{};
    const applied=options.appliedEntryIds
        ||(rootStatus==='committed'||resultKind==='partial_failed'
            ?['reward.entry.1']:[]);
    const blocked=options.blockedEntries||[];
    const remaining=options.remainingEntryIds||[];
    return Object.assign(response,{
        success:options.success!==undefined?options.success:rootStatus==='committed',
        error:String(options.error||''),rootOperationId,rootStatus,resultKind,
        result:{appliedEntryIds:applied,blockedEntries:blocked,
            remainingEntryIds:remaining},
        appliedCount:applied.length,stopReason:String(options.stopReason||'')
    });
}

function fakeTransport() {
    let sequence = 0;
    const calls = [];
    function request(cmd, fields, options, callback) {
        const entry = {callId:'call.' + (++sequence),cmd};
        const call = {cmd,fields,options,callback,entry}; calls.push(call);
        if (options && options.onIssued) options.onIssued(entry, {});
        return entry.callId;
    }
    return {calls, request, respond(index, response) {
        const call = calls[index]; call.callback(response, call.entry);
    }};
}

const checks = [];
function test(name, fn) {
    fn(); checks.push(name);
}

test('projection requires complete loot window and exact remaining count', () => {
    const valid = LootState.normalizeProjection(active(1, [slot(0,'强化石','lease.0'),slot(1)]), identity);
    assert(valid && valid.remainingCount === 1 && valid.closeLease === 'close.1');
    const corrupt = active(1, [slot(0,'强化石','lease.0'),slot(1)]);
    corrupt.remainingCount = 0;
    assert.strictEqual(LootState.normalizeProjection(corrupt, identity), null);
    const legacyState = active(1,[slot(0),slot(1)]); legacyState.state = 'SNAPSHOT_ACTIVE';
    assert.strictEqual(LootState.normalizeProjection(legacyState, identity), null);
    const stringRevision=active(1,[slot(0),slot(1)]);stringRevision.authorityRevision='1';
    assert.strictEqual(LootState.normalizeProjection(stringRevision,identity),null);
});

test('occupied item triples reject blank and wrapped-case undefined identities', () => {
    ['name','displayName','icon'].forEach((field,index) => {
        const response=active(1,[slot(0,'强化石','lease.identity.'+index),slot(1)]);
        response.snapshots[0].slots[0].item[field]=index===1?'   ':' Undefined ';
        assert.strictEqual(LootState.normalizeProjection(response,identity),null);
    });
});

test('nested mod triples reject blank and wrapped-case undefined identities', () => {
    ['name','displayName','icon'].forEach((field,index) => {
        const response=active(1,[slot(0,'强化石','lease.mod.'+index),slot(1)]);
        response.snapshots[0].slots[0].item.modSlots=[{
            name:'插件内部名',displayName:'插件展示名',icon:'插件图标'
        }];
        response.snapshots[0].slots[0].item.modSlots[0][field]=
            index===1?'   ':' Undefined ';
        assert.strictEqual(LootState.normalizeProjection(response,identity),null);
    });
    const meta=active(1,[slot(0,'强化石','lease.mod.meta'),slot(1)]);
    meta.snapshots[0].slots[0].item.modMeta={
        name:'插件内部名',displayName:'插件展示名',icon:' Undefined '
    };
    assert.strictEqual(LootState.normalizeProjection(meta,identity),null);
});

test('occupied backpack slot requires an authoritative confirm projection', () => {
    const response=active(1,[slot(0),slot(1)]);
    const occupied=slot(0,'强化石','lease.confirm.missing');
    Object.assign(occupied.item,{rarity:'普通',enhancementLevel:0});
    response.snapshots[1].slots[0]=occupied;
    assert.strictEqual(LootState.normalizeProjection(response,identity),null);
});

test('backpack confirm projection must agree exactly with its sanitized item identity and state', () => {
    const corruptions=['itemKind','name','displayName','quantity','enhancementLevel','rarity'];
    corruptions.forEach((field,index) => {
        const response=active(1,[slot(0),slot(1)]);
        const occupied=slot(0,'强化石','lease.confirm.'+index);
        Object.assign(occupied.item,{rarity:'普通',enhancementLevel:0});
        occupied.confirmProjection={
            itemKind:'stack',name:'强化石',displayName:'强化石',quantity:1,
            enhancementLevel:0,rarity:'普通',tier:'',modSignature:'',lastUpdate:1
        };
        occupied.confirmProjection[field]=field==='quantity'||field==='enhancementLevel'
            ? 2 : '伪造值';
        response.snapshots[1].slots[0]=occupied;
        assert.strictEqual(LootState.normalizeProjection(response,identity),null);
    });
    const extra=active(1,[slot(0),slot(1)]);
    const occupied=slot(0,'强化石','lease.confirm.extra');
    Object.assign(occupied.item,{rarity:'普通',enhancementLevel:0});
    occupied.confirmProjection={
        itemKind:'stack',name:'强化石',displayName:'强化石',quantity:1,
        enhancementLevel:0,rarity:'普通',tier:'',modSignature:'',lastUpdate:1,
        unproved:true
    };
    extra.snapshots[1].slots[0]=occupied;
    assert.strictEqual(LootState.normalizeProjection(extra,identity),null);
});

test('all frozen terminal tombstones are strict and carry no snapshots', () => {
    ['CONSUMED','ABANDONED','EXPIRED'].forEach((kind,index) => {
        const value=LootState.normalizeProjection(terminal(index+1,kind,'op.terminal.'+index,index),identity);
        assert(value&&value.terminal.kind===kind&&value.remainingCount===index);
    });
    const corrupt=terminal(4,'EXPIRED','op.terminal.bad',1);corrupt.snapshots=[windowSnapshot('背包',[slot(0)])];
    assert.strictEqual(LootState.normalizeProjection(corrupt,identity),null);
    const noTombstone=terminal(5,'EXPIRED','op.terminal.none',0);noTombstone.terminal=null;
    assert.strictEqual(LootState.normalizeProjection(noTombstone,identity),null);
    const leasedTerminal=terminal(6,'EXPIRED','op.terminal.lease',0);leasedTerminal.closeLease='close.stale';
    assert.strictEqual(LootState.normalizeProjection(leasedTerminal,identity),null);
    const mismatchedRemaining=terminal(7,'ABANDONED','op.terminal.count',1);mismatchedRemaining.terminal.remainingCount=2;
    assert.strictEqual(LootState.normalizeProjection(mismatchedRemaining,identity),null);
});

test('terminal disposition rejects impossible remaining counts', () => {
    assert.strictEqual(LootState.normalizeProjection(
        terminal(8,'CONSUMED','op.consumed.nonempty',1),identity),null);
    assert.strictEqual(LootState.normalizeProjection(
        terminal(9,'ABANDONED','op.abandoned.empty',0),identity),null);
});

test('suspended authority projection is nonterminal and strictly data-free', () => {
    const valid=LootState.normalizeProjection(suspended(2,'op.suspend.1',1),identity);
    assert(valid&&valid.state==='SUSPENDED'&&valid.terminal===null&&valid.remainingCount===1);
    const empty=suspended(2,'op.suspend.empty',0);
    assert.strictEqual(LootState.normalizeProjection(empty,identity),null);
    const settlementIdentity=Object.assign({},identity,{source:'stage_settlement'});
    assert.strictEqual(LootState.normalizeProjection(empty,settlementIdentity),null);
    const emptyProjection=LootState.normalizeProjection(empty,settlementIdentity,true);
    assert(emptyProjection&&emptyProjection.state==='SUSPENDED'
        &&emptyProjection.terminal===null&&emptyProjection.remainingCount===0);
    assert.strictEqual(LootState.normalizeProjection(empty,identity,true),null);
    const leased=suspended(2,'op.suspend.lease',1);leased.closeLease='close.stale';
    assert.strictEqual(LootState.normalizeProjection(leased,identity),null);
    const snapshot=suspended(2,'op.suspend.snapshot',1);
    snapshot.snapshots=[windowSnapshot(identity.lootContainerId,[slot(0,'材料','lease.mat')])];
    assert.strictEqual(LootState.normalizeProjection(snapshot,identity),null);
    const tombstone=suspended(2,'op.suspend.terminal',1);
    tombstone.terminal={kind:'ABANDONED',reason:'explicit_abandon',remainingCount:1};
    assert.strictEqual(LootState.normalizeProjection(tombstone,identity),null);
});

test('operation ids remain unique when the same authority session is rebound', () => {
    const first=fakeTransport(),second=fakeTransport();
    const a=new LootState.Coordinator({identity,capacity:2,operationNonce:'view.a',request:first.request});
    const b=new LootState.Coordinator({identity,capacity:2,operationNonce:'view.b',request:second.request});
    a.open();b.open();
    first.respond(0,active(1,[slot(0,'强化石','lease.0'),slot(1)]));
    second.respond(0,active(1,[slot(0,'强化石','lease.0'),slot(1)]));
    a.claim(a.projection().loot.slots[0]);b.claim(b.projection().loot.slots[0]);
    assert.notStrictEqual(first.calls[1].fields.operationId,second.calls[1].fields.operationId);
});

test('open requests authoritative backpack and whole loot windows', () => {
    const wire = fakeTransport();
    const model = new LootState.Coordinator({identity,capacity:2,request:wire.request});
    assert(model.open());
    assert.deepStrictEqual(wire.calls[0].fields, {loot:{offset:0,limit:2},backpack:{offset:0,limit:50}});
    wire.respond(0, active(1,[slot(0,'强化石','lease.0'),slot(1)]));
    assert.strictEqual(model.debugState().phase,'active');
});

test('coordinator rejects snapshots that contradict the bound capacities', () => {
    const wire=fakeTransport();
    const model=new LootState.Coordinator({identity,capacity:1,request:wire.request});
    model.open();wire.respond(0,active(1,[slot(0),slot(1)]));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
});

test('claim is one-way and exact target-full zero-write proof preserves source projection', () => {
    const wire = fakeTransport();
    const model = new LootState.Coordinator({identity,capacity:2,request:wire.request});
    model.open(); wire.respond(0, active(1,[slot(0,'强化石','lease.0'),slot(1)],
        {lastAppliedOperationId:'previous.operation'}));
    const source = model.projection().loot.slots[0];
    assert(model.claim(source));
    assert.strictEqual(wire.calls[1].fields.direction,'loot_to_player');
    assert.strictEqual(wire.calls[1].fields.targetContainerId,'自动');
    assert.deepStrictEqual(wire.calls[1].fields.source,
        {containerId:identity.lootContainerId,slot:0,expectedLease:'lease.0',expectedContainerVersion:1});
    assert.deepStrictEqual(Object.keys(wire.calls[1].fields).sort(),
        ['direction','expectedAuthorityRevision','operationId','source','targetContainerId'].sort());
    wire.respond(1,rejectedNoWrite('target_full',1,1,'previous.operation'));
    assert.strictEqual(model.debugState().phase,'active');
    assert.strictEqual(model.debugState().remainingCount,1);
    assert.strictEqual(model.debugState().blockReason,'target_full');
});

test('exact inventory-full zero-write proof remains active and can close through suspend', () => {
    const wire=fakeTransport();
    const model=new LootState.Coordinator({identity,capacity:2,request:wire.request});
    model.open();wire.respond(0,active(1,[slot(0,'强化石','lease.inventory-full'),slot(1)]));
    assert(model.claim(model.projection().loot.slots[0]));
    wire.respond(1,rejectedNoWrite('inventory_full',1,1,''));
    assert.strictEqual(model.debugState().phase,'active');
    assert.strictEqual(model.debugState().remainingCount,1);
    assert.strictEqual(model.debugState().blockReason,'inventory_full');
    assert(model.close(false));
    const close=wire.calls[2];
    const operationId=close.fields.operationId;
    assert.strictEqual(close.fields.abandon,false);
    wire.respond(2,suspended(2,operationId,1));
    assert.strictEqual(model.debugState().phase,'suspended');
    assert.strictEqual(wire.calls.filter(call => call.cmd === 'claim').length,1);
    assert.strictEqual(wire.calls.filter(call => call.cmd === 'close').length,1);
});

test('only a stage-settlement coordinator with a normalized report accepts suspended zero', () => {
    const empty=suspended(2,'op.suspend.empty.coordinator',0);
    const mapWire=fakeTransport();
    const mapModel=new LootState.Coordinator({identity,capacity:2,request:mapWire.request});
    mapModel.open();mapWire.respond(0,empty);
    assert.strictEqual(mapModel.debugState().phase,'reconcile_required');

    const settlementIdentity=Object.assign({},identity,{source:'stage_settlement'});
    const stageWire=fakeTransport();
    const stageModel=new LootState.Coordinator({identity:settlementIdentity,capacity:2,
        settlementReport:{v:1},request:stageWire.request});
    stageModel.open();stageWire.respond(0,empty);
    assert.strictEqual(stageModel.debugState().phase,'suspended');
    assert.strictEqual(stageModel.debugState().remainingCount,0);
});

test('claim batch freezes exact source refs and accepts only the proven partial authority advance', () => {
    const wire=fakeTransport();
    const model=new LootState.Coordinator({identity,capacity:3,request:wire.request});
    const before=[slot(0,'黑暗吉他','lease.batch.0'),slot(1,'抗生素','lease.batch.1'),
        slot(2,'强化石','lease.batch.2')];
    model.open();wire.respond(0,active(1,before));
    assert(model.claimBatch(model.projection().loot.slots));
    const write=wire.calls[1],operationId=write.fields.operationId;
    assert.strictEqual(write.cmd,'claimBatch');
    assert.deepStrictEqual(write.fields.sources,[
        {containerId:identity.lootContainerId,slot:0,expectedLease:'lease.batch.0',expectedContainerVersion:1},
        {containerId:identity.lootContainerId,slot:1,expectedLease:'lease.batch.1',expectedContainerVersion:1},
        {containerId:identity.lootContainerId,slot:2,expectedLease:'lease.batch.2',expectedContainerVersion:1}
    ]);
    assert.deepStrictEqual(Object.keys(write.fields).sort(),
        ['direction','expectedAuthorityRevision','operationId','sources','targetContainerId'].sort());
    wire.respond(1,active(3,[before[0],slot(1),slot(2)],
        {lastAppliedOperationId:operationId}));
    assert.strictEqual(model.debugState().phase,'active');
    assert.strictEqual(model.debugState().remainingCount,1);
    assert.strictEqual(model.projection().loot.slots[0].slotLease,'lease.batch.0');
});

test('claim batch capacity error needs an exact zero-write proof for every frozen source', () => {
    const wire=fakeTransport();
    const model=new LootState.Coordinator({identity,capacity:2,request:wire.request});
    const before=[slot(0,'物资A','lease.batch.full.0'),slot(1,'物资B','lease.batch.full.1')];
    model.open();wire.respond(0,active(4,before,{lastAppliedOperationId:'previous.batch'}));
    assert(model.claimBatch(model.projection().loot.slots));
    wire.respond(1,rejectedNoWrite('target_full',4,2,'previous.batch'));
    assert.strictEqual(model.debugState().phase,'active');
    assert.strictEqual(model.debugState().remainingCount,2);
    assert.strictEqual(model.debugState().blockReason,'target_full');

    assert(model.claimBatch(model.projection().loot.slots));
    const unproved=rejectedNoWrite('target_full',5,2,'previous.batch');
    wire.respond(2,unproved);
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert.strictEqual(model.debugState().unknown.refreshOnly,true);
});

test('unknown claim batch settles only against its exact frozen no-write prestate', () => {
    const wire=fakeTransport();
    const model=new LootState.Coordinator({identity,capacity:2,request:wire.request});
    const before=[slot(0,'物资A','lease.batch.unknown.0'),slot(1,'物资B','lease.batch.unknown.1')];
    model.open();wire.respond(0,active(7,before,{lastAppliedOperationId:'previous.operation'}));
    assert(model.claimBatch(model.projection().loot.slots));
    wire.respond(1,hostFencedReconcile(7,2,'previous.operation'));
    const unknown=model.debugState().unknown;
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert.deepStrictEqual(unknown.physicalSlots,[0,1]);
    assert.deepStrictEqual(unknown.slotLeases,['lease.batch.unknown.0','lease.batch.unknown.1']);
    assert(model.query());wire.respond(2,active(7,before,{lastAppliedOperationId:'previous.operation'}));
    assert.strictEqual(model.debugState().phase,'active');
    assert.strictEqual(model.debugState().remainingCount,2);
    assert.strictEqual(wire.calls.filter(call => call.cmd === 'claimBatch').length,1);
});

test('claim batch partial success with a rotated retained lease fails closed into reconcile', () => {
    const wire=fakeTransport();
    const model=new LootState.Coordinator({identity,capacity:2,request:wire.request});
    const before=[slot(0,'物资A','lease.batch.rotate.0'),slot(1,'物资B','lease.batch.rotate.1')];
    model.open();wire.respond(0,active(1,before));
    assert(model.claimBatch(model.projection().loot.slots));
    const operationId=wire.calls[1].fields.operationId;
    // 受阻格仍在原位但租约被轮换：与冻结值不同即证明不了精确推进，成功回包也必须 fail-closed。
    const rotated=[slot(0),slot(1,'物资B','lease.batch.rotated.1')];
    wire.respond(1,active(2,rotated,{lastAppliedOperationId:operationId}));
    const state=model.debugState();
    assert.strictEqual(state.phase,'reconcile_required');
    assert.strictEqual(state.remainingCount,2);
    assert.strictEqual(state.unknown.refreshOnly,false);
    assert.deepStrictEqual(state.unknown.physicalSlots,[0,1]);
    assert.deepStrictEqual(state.unknown.slotLeases,['lease.batch.rotate.0','lease.batch.rotate.1']);
    assert.strictEqual(wire.calls.filter(call => call.cmd === 'claimBatch').length,1);
});

test('claim batch reconcile clears when the query keeps the retained slot lease stable', () => {
    const wire=fakeTransport();
    const model=new LootState.Coordinator({identity,capacity:2,request:wire.request});
    const before=[slot(0,'物资A','lease.batch.stable.0'),slot(1,'物资B','lease.batch.stable.1')];
    model.open();wire.respond(0,active(1,before));
    assert(model.claimBatch(model.projection().loot.slots));
    const operationId=wire.calls[1].fields.operationId;
    const rotated=[slot(0),slot(1,'物资B','lease.batch.rotated.1')];
    wire.respond(1,active(2,rotated,{lastAppliedOperationId:operationId}));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    // 修复后的生产行为：未动格租约跨兄弟写稳定，query 投影与冻结值一致即可解除对账。
    assert(model.query());
    assert.strictEqual(wire.calls[2].cmd,'query');
    const settled=[slot(0),slot(1,'物资B','lease.batch.stable.1')];
    wire.respond(2,active(2,settled,{lastAppliedOperationId:operationId}));
    assert.strictEqual(model.debugState().phase,'active');
    assert.strictEqual(model.debugState().remainingCount,1);
    assert.strictEqual(model.projection().loot.slots[1].slotLease,'lease.batch.stable.1');
    assert.strictEqual(wire.calls.filter(call => call.cmd === 'claimBatch').length,1);
});

test('claim batch rejects duplicate physical slots before issuing a write', () => {
    const wire=fakeTransport();
    const model=new LootState.Coordinator({identity,capacity:2,request:wire.request});
    model.open();wire.respond(0,active(1,[slot(0,'物资A','lease.batch.duplicate'),slot(1)]));
    const source=model.projection().loot.slots[0];
    assert.strictEqual(model.claimBatch([source,source]),false);
    assert.strictEqual(wire.calls.filter(call => call.cmd === 'claimBatch').length,0);
});

test('capacity failures without every exact raw prestate field fail closed', () => {
    const corruptions=[
        response => { delete response.authorityRevision; },
        response => { response.authorityRevision=2; },
        response => { response.remainingCount=0; },
        response => { response.lastAppliedOperationId='other.operation'; },
        response => { response.closeLease='close.unexpected'; },
        response => { response.snapshots=[{}]; },
        response => { response.tooltip={}; },
        response => { response.terminal={}; }
    ];
    corruptions.forEach((corrupt,index) => {
        const wire=fakeTransport();
        const model=new LootState.Coordinator({identity,capacity:2,request:wire.request});
        model.open();wire.respond(0,active(1,[slot(0,'强化石','lease.capacity.'+index),slot(1)]));
        model.claim(model.projection().loot.slots[0]);
        const response=rejectedNoWrite(index%2?'inventory_full':'target_full',1,1,'');
        corrupt(response);wire.respond(1,response);
        assert.strictEqual(model.debugState().phase,'reconcile_required');
        assert.strictEqual(model.debugState().unknown.refreshOnly,true);
        assert.strictEqual(model.close(false),false);
        assert.strictEqual(wire.calls.filter(call => call.cmd === 'claim').length,1);
        assert.strictEqual(wire.calls.filter(call => call.cmd === 'close').length,0);
    });
});

test('capacity proof requires the exact requested local source lease', () => {
    const wire=fakeTransport();
    const model=new LootState.Coordinator({identity,capacity:2,request:wire.request});
    model.open();wire.respond(0,active(1,[slot(0,'强化石','lease.authority'),slot(1)]));
    assert(model.claim(slot(0,'强化石','lease.forged')));
    wire.respond(1,rejectedNoWrite('target_full',1,1,''));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert.strictEqual(model.debugState().unknown.refreshOnly,true);
    assert.strictEqual(wire.calls.filter(call => call.cmd === 'claim').length,1);
});

test('stale write failures always reconcile and a fresh authority query unlocks without replay', () => {
    ['stale_lease','stale_state'].forEach((error,index) => {
        const wire=fakeTransport();
        const model=new LootState.Coordinator({identity,capacity:2,request:wire.request});
        model.open();wire.respond(0,active(1,[slot(0,'强化石','lease.stale.old.'+index),slot(1)]));
        model.claim(model.projection().loot.slots[0]);
        wire.respond(1,rejectedNoWrite(error,2,1,'other.operation.'+index));
        assert.strictEqual(model.debugState().phase,'reconcile_required');
        assert.strictEqual(model.debugState().unknown.error,error);
        assert.strictEqual(model.debugState().unknown.refreshOnly,true);
        assert.strictEqual(model.debugState().unknown.freshnessWatermark,2);
        assert.strictEqual(model.close(false),false);
        assert(model.query());
        wire.respond(2,active(1,[slot(0,'强化石','lease.stale.old.'+index),slot(1)]));
        assert.strictEqual(model.debugState().phase,'reconcile_required');
        assert.strictEqual(model.debugState().blockReason,'stale_reconcile');
        assert(model.query());
        wire.respond(3,suspended(2,'other.suspend.'+index,1));
        assert.strictEqual(model.debugState().phase,'reconcile_required');
        assert.strictEqual(model.debugState().blockReason,'stale_reconcile');
        assert(model.query());
        wire.respond(4,active(2,[slot(0,'强化石','lease.stale.fresh.'+index),slot(1)],
            {lastAppliedOperationId:'other.operation.'+index}));
        assert.strictEqual(model.debugState().phase,'active');
        assert.strictEqual(model.projection().loot.slots[0].slotLease,'lease.stale.fresh.'+index);
        assert.strictEqual(wire.calls.filter(call => call.cmd === 'claim').length,1);
        assert.strictEqual(wire.calls.filter(call => call.cmd === 'close').length,0);
    });
});

test('refresh-only reconciliation may settle a fresh strict terminal tombstone', () => {
    const wire=fakeTransport();
    const model=new LootState.Coordinator({identity,capacity:1,request:wire.request});
    model.open();wire.respond(0,active(1,[slot(0,'强化石','lease.stale.terminal')]));
    model.claim(model.projection().loot.slots[0]);
    wire.respond(1,rejectedNoWrite('stale_state',2,1,'other.operation'));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    model.query();wire.respond(2,terminal(2,'EXPIRED','other.operation',1));
    assert.strictEqual(model.debugState().phase,'terminal');
    assert.strictEqual(model.debugState().terminal.kind,'EXPIRED');
    assert.strictEqual(wire.calls.filter(call => call.cmd === 'claim').length,1);
    assert.strictEqual(wire.calls.filter(call => call.cmd === 'close').length,0);
});

test('a valid terminal projection may settle a non-stale failed write', () => {
    const wire=fakeTransport();
    const model=new LootState.Coordinator({identity,capacity:1,request:wire.request});
    model.open();wire.respond(0,active(1,[slot(0,'强化石','lease.terminal')]));
    model.claim(model.projection().loot.slots[0]);
    const response=terminal(2,'EXPIRED','other.terminal',1);
    response.success=false;response.error='terminal';
    wire.respond(1,response);
    assert.strictEqual(model.debugState().phase,'terminal');
    assert.strictEqual(model.debugState().terminal.kind,'EXPIRED');
    assert.strictEqual(wire.calls.filter(call => call.cmd === 'claim').length,1);
});

test('prototype property names never satisfy terminal or no-write allowlists', () => {
    const forged=terminal(2,'EXPIRED','op.prototype',1);
    forged.state='constructor';forged.terminal.kind='constructor';
    assert.strictEqual(LootState.normalizeProjection(forged,identity),null);

    const claimWire=fakeTransport();
    const claimModel=new LootState.Coordinator({identity,capacity:2,request:claimWire.request});
    claimModel.open();claimWire.respond(0,active(1,[slot(0,'强化石','lease.prototype'),slot(1)]));
    claimModel.claim(claimModel.projection().loot.slots[0]);
    claimWire.respond(1,{success:false,error:'constructor'});
    assert.strictEqual(claimModel.debugState().phase,'reconcile_required');
    assert.strictEqual(claimModel.debugState().unknown.error,'constructor');

    const closeWire=fakeTransport();
    const closeModel=new LootState.Coordinator({identity,capacity:2,request:closeWire.request});
    closeModel.open();closeWire.respond(0,active(1,[slot(0,'强化石','lease.close.prototype'),slot(1)]));
    closeModel.close(false);closeWire.respond(1,{success:false,error:'constructor'});
    assert.strictEqual(closeModel.debugState().phase,'reconcile_required');
    assert.strictEqual(closeModel.debugState().unknown.error,'constructor');
});

test('claim success requires operation identity and applies fresh snapshots', () => {
    const wire = fakeTransport();
    const model = new LootState.Coordinator({identity,capacity:2,request:wire.request});
    model.open(); wire.respond(0,active(1,[slot(0,'带配件装备','lease.eq'),slot(1)]));
    model.claim(model.projection().loot.slots[0]);
    const op = wire.calls[1].fields.operationId;
    wire.respond(1,active(2,[slot(0),slot(1)],{lastAppliedOperationId:op}));
    assert.strictEqual(model.debugState().remainingCount,0);
    assert.strictEqual(model.debugState().phase,'active');
});

test('active refresh is read-only, freezes writes, and applies one fresh strict snapshot', () => {
    const wire=fakeTransport();
    const model=new LootState.Coordinator({identity,capacity:2,request:wire.request});
    model.open();wire.respond(0,active(1,[slot(0,'强化石','lease.refresh'),slot(1)]));
    let result=null;
    assert(model.refresh((success,response)=>{result={success,response}}));
    assert.strictEqual(model.debugState().pending.kind,'refresh');
    assert.strictEqual(model.claim(model.projection().loot.slots[0]),false);
    assert.strictEqual(model.close(false),false);
    assert.deepStrictEqual(wire.calls[1].fields,
        {loot:{offset:0,limit:2},backpack:{offset:0,limit:50}});
    const fresh=active(1,[slot(0,'强化石','lease.refresh'),slot(1)]);
    fresh.snapshots[1]=windowSnapshot('背包',[slot(0),slot(1)]);
    wire.respond(1,fresh);
    assert(result&&result.success===true);
    assert.strictEqual(model.debugState().phase,'active');
    assert.strictEqual(model.debugState().pending,null);
    assert.strictEqual(wire.calls.filter(call=>call.cmd==='claim').length,0);
    assert.strictEqual(wire.calls.filter(call=>call.cmd==='close').length,0);
});

test('active refresh failure retains the last projection and never enables replay through callback', () => {
    const wire=fakeTransport();
    const model=new LootState.Coordinator({identity,capacity:2,request:wire.request});
    model.open();wire.respond(0,active(2,[slot(0,'强化石','lease.refresh.fail'),slot(1)]));
    const before=model.projection();let succeeded=true;
    assert(model.refresh(success=>{succeeded=success}));
    wire.respond(1,{success:false,error:'snapshot_failed'});
    assert.strictEqual(succeeded,false);
    assert.strictEqual(model.debugState().phase,'active');
    assert.strictEqual(model.debugState().blockReason,'snapshot_failed');
    assert.strictEqual(model.projection(),before);
    assert.strictEqual(wire.calls.filter(call=>call.cmd==='claim'||call.cmd==='close').length,0);
    assert(model.refresh());
    wire.respond(2,active(1,[slot(0,'强化石','lease.stale'),slot(1)]));
    assert.strictEqual(model.projection(),before);
    assert.strictEqual(model.debugState().blockReason,'loot_refresh_failed');
});

test('claim success rejects every non-exact authority advance without replay', () => {
    const cases=[
        {
            name:'same revision',
            response:(op) => active(1,[slot(0),slot(1,'物资B','lease.b'),slot(2)],
                {lastAppliedOperationId:op})
        },
        {
            name:'revision jumps by two',
            response:(op) => active(3,[slot(0),slot(1,'物资B','lease.b'),slot(2)],
                {lastAppliedOperationId:op})
        },
        {
            name:'remaining count does not decrement',
            response:(op) => active(2,[slot(0),slot(1,'物资B','lease.b'),
                slot(2,'意外物资','lease.unexpected')],{lastAppliedOperationId:op})
        },
        {
            name:'remaining count decrements by two',
            response:(op) => active(2,[slot(0),slot(1),slot(2)],
                {lastAppliedOperationId:op})
        },
        {
            name:'a different slot empties while the requested slot remains occupied',
            response:(op) => active(2,[slot(0,'物资A','lease.a'),slot(1),slot(2)],
                {lastAppliedOperationId:op})
        }
    ];
    cases.forEach((value,index) => {
        const wire=fakeTransport();
        const model=new LootState.Coordinator({identity,capacity:3,request:wire.request});
        model.open();wire.respond(0,active(1,[slot(0,'物资A','lease.a'),
            slot(1,'物资B','lease.b'),slot(2)]));
        let callbackSuccess=null;
        assert(model.claim(model.projection().loot.slots[0],success => { callbackSuccess=success; }));
        const op=wire.calls[1].fields.operationId;
        wire.respond(1,value.response(op));
        assert.strictEqual(callbackSuccess,false,value.name);
        assert.strictEqual(model.debugState().phase,'reconcile_required',value.name);
        assert.strictEqual(model.debugState().authorityRevision,1,value.name);
        assert.strictEqual(model.debugState().remainingCount,2,value.name);
        assert.strictEqual(model.close(false),false,value.name);
        assert.strictEqual(wire.calls.filter(call => call.cmd === 'claim').length,1,value.name);
        assert.strictEqual(wire.calls.filter(call => call.cmd === 'close').length,0,value.name);
    });
});

test('claim success requires the exact requested physical slot to exist and be empty', () => {
    const wire=fakeTransport();
    const model=new LootState.Coordinator({identity,capacity:3,request:wire.request});
    model.open();wire.respond(0,active(1,[slot(0,'物资A','lease.a'),
        slot(1,'物资B','lease.b'),slot(2)]));
    assert(model.claim(slot(7,'伪造目标','lease.forged')));
    const op=wire.calls[1].fields.operationId;
    wire.respond(1,active(2,[slot(0),slot(1,'物资B','lease.b'),slot(2)],
        {lastAppliedOperationId:op}));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert.strictEqual(model.debugState().authorityRevision,1);
    assert.strictEqual(model.debugState().remainingCount,2);
    assert.strictEqual(wire.calls.filter(call => call.cmd === 'claim').length,1);
});

test('a rejected malformed claim success cannot be laundered through the next query', () => {
    const wire=fakeTransport();
    const model=new LootState.Coordinator({identity,capacity:3,request:wire.request});
    const before=[slot(0,'物资A','lease.a'),slot(1,'物资B','lease.b'),slot(2)];
    model.open();wire.respond(0,active(1,before));
    assert(model.claim(model.projection().loot.slots[0]));
    const op=wire.calls[1].fields.operationId;
    const wrong=active(2,[slot(0,'物资A','lease.a.next'),slot(1),slot(2)],
        {lastAppliedOperationId:op});
    wire.respond(1,wrong);
    assert.strictEqual(model.debugState().phase,'reconcile_required');

    assert(model.query());wire.respond(2,wrong);
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert.strictEqual(model.debugState().authorityRevision,1);
    assert.strictEqual(model.debugState().remainingCount,2);

    const sameRevisionDrift=active(1,[slot(0,'物资A','lease.changed'),
        slot(1,'物资B','lease.b'),slot(2)]);
    assert(model.query());wire.respond(3,sameRevisionDrift);
    assert.strictEqual(model.debugState().phase,'reconcile_required');

    const closeLeaseDrift=active(1,before);closeLeaseDrift.closeLease='close.changed';
    closeLeaseDrift.snapshots[0].closeLease='close.changed';
    assert(model.query());wire.respond(4,closeLeaseDrift);
    assert.strictEqual(model.debugState().phase,'reconcile_required');

    assert(model.query());wire.respond(5,active(1,before));
    assert.strictEqual(model.debugState().phase,'reconcile_required');

    assert(model.query());wire.respond(6,active(2,[slot(0),
        slot(1,'物资B','lease.b'),slot(2)],{lastAppliedOperationId:op}));
    assert.strictEqual(model.debugState().phase,'active');
    assert.strictEqual(model.debugState().remainingCount,1);
    assert.strictEqual(wire.calls.filter(call => call.cmd === 'claim').length,1);
});

test('a synthetic unknown claim may settle only on an exact unchanged authority prestate', () => {
    const wire=fakeTransport();
    const model=new LootState.Coordinator({identity,capacity:2,request:wire.request});
    const before=[slot(0,'物资A','lease.a'),slot(1)];
    model.open();wire.respond(0,active(1,before));
    assert(model.claim(model.projection().loot.slots[0]));
    wire.respond(1,{success:false,error:'reconcile_required',clientSynthetic:true,
        requiresReconcile:true});
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert(model.query());wire.respond(2,active(1,before));
    assert.strictEqual(model.debugState().phase,'active');
    assert.strictEqual(model.debugState().remainingCount,1);
    assert.strictEqual(wire.calls.filter(call => call.cmd === 'claim').length,1);
});

test('an observed higher malformed revision cannot be rolled back by a later query', () => {
    const wire=fakeTransport();
    const model=new LootState.Coordinator({identity,capacity:2,request:wire.request});
    model.open();wire.respond(0,active(1,[slot(0,'物资A','lease.a'),slot(1)]));
    assert(model.claim(model.projection().loot.slots[0]));
    const op=wire.calls[1].fields.operationId;
    wire.respond(1,active(3,[slot(0),slot(1)],{lastAppliedOperationId:op}));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert(model.query());wire.respond(2,active(3,[slot(0),slot(1)],
        {lastAppliedOperationId:op}));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert(model.query());wire.respond(3,active(2,[slot(0),slot(1)],
        {lastAppliedOperationId:op}));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert(model.query());wire.respond(4,terminal(4,'EXPIRED','other.expire',1));
    assert.strictEqual(model.debugState().phase,'terminal');
    assert.strictEqual(model.debugState().terminal.kind,'EXPIRED');
    assert.strictEqual(wire.calls.filter(call => call.cmd === 'claim').length,1);
});

test('Host r3 reconciliation fence survives Web queries until r3 terminal authority', () => {
    const wire=fakeTransport();
    const model=new LootState.Coordinator({identity,capacity:1,request:wire.request});
    model.open();wire.respond(0,active(1,[slot(0,'物资A','lease.a')]));
    assert(model.claim(model.projection().loot.slots[0]));
    const op=wire.calls[1].fields.operationId;

    // This is the exact projection-shaped error emitted by the Host when its
    // authority observer has seen r3 but cannot prove the write response.
    wire.respond(1,hostFencedReconcile(3,1));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert.strictEqual(model.debugState().unknown.freshnessWatermark,3);

    // The Host also fences an unprovable query at r3.  Web must retain that
    // floor even though the error body is intentionally not an ACTIVE snapshot.
    assert(model.query());wire.respond(2,hostFencedReconcile(3,1));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert.strictEqual(model.debugState().unknown.freshnessWatermark,3);

    assert(model.query());wire.respond(3,active(2,[slot(0)],
        {lastAppliedOperationId:op}));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert.strictEqual(model.debugState().authorityRevision,1);

    assert(model.query());wire.respond(4,terminal(2,'EXPIRED','other.expire',1));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert.strictEqual(model.debugState().authorityRevision,1);

    assert(model.query());wire.respond(5,terminal(3,'EXPIRED','other.expire',1));
    assert.strictEqual(model.debugState().phase,'terminal');
    assert.strictEqual(model.debugState().terminal.kind,'EXPIRED');
    assert.strictEqual(wire.calls.filter(call => call.cmd === 'claim').length,1);
});

test('an unproven higher query raises the freshness floor against later rollback', () => {
    const wire=fakeTransport();
    const model=new LootState.Coordinator({identity,capacity:2,request:wire.request});
    const before=[slot(0,'物资A','lease.a'),slot(1)];
    model.open();wire.respond(0,active(1,before));
    assert(model.claim(model.projection().loot.slots[0]));
    const op=wire.calls[1].fields.operationId;
    wire.respond(1,{success:false,error:'client_timeout',clientSynthetic:true,
        requiresReconcile:true});

    assert(model.query());wire.respond(2,active(5,before,
        {lastAppliedOperationId:'other.operation'}));
    assert.strictEqual(model.debugState().phase,'reconcile_required');

    assert(model.query());wire.respond(3,active(2,[slot(0),slot(1)],
        {lastAppliedOperationId:op}));
    assert.strictEqual(model.debugState().phase,'reconcile_required');

    assert(model.query());wire.respond(4,terminal(6,'EXPIRED','other.expire',1));
    assert.strictEqual(model.debugState().phase,'terminal');
    assert.strictEqual(model.debugState().terminal.kind,'EXPIRED');
    assert.strictEqual(wire.calls.filter(call => call.cmd === 'claim').length,1);
});

test('unknown claim accepts only a newer strict terminal tombstone', () => {
    const wire=fakeTransport();
    const model=new LootState.Coordinator({identity,capacity:1,request:wire.request});
    model.open();wire.respond(0,active(1,[slot(0,'物资A','lease.a')]));
    assert(model.claim(model.projection().loot.slots[0]));
    wire.respond(1,{success:false,error:'client_timeout',clientSynthetic:true,
        requiresReconcile:true});
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert(model.query());wire.respond(2,terminal(1,'EXPIRED','other.expire',1));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert(model.query());wire.respond(3,terminal(2,'EXPIRED','other.expire',1));
    assert.strictEqual(model.debugState().phase,'terminal');
    assert.strictEqual(model.debugState().terminal.kind,'EXPIRED');
    assert.strictEqual(wire.calls.filter(call => call.cmd === 'claim').length,1);
});

test('ambiguous claim never replays and a higher unproven query bars rollback', () => {
    const wire = fakeTransport();
    const model = new LootState.Coordinator({identity,capacity:2,request:wire.request});
    model.open(); wire.respond(0,active(1,[slot(0,'金币','lease.gold','collection'),slot(1)]));
    model.claim(model.projection().loot.slots[0]);
    const op = wire.calls[1].fields.operationId;
    wire.respond(1,{success:false,error:'client_timeout',clientSynthetic:true,requiresReconcile:true});
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert(model.query());
    assert.deepStrictEqual(wire.calls[2].fields,{});
    assert.strictEqual(wire.calls.filter(x => x.cmd === 'claim').length,1);
    wire.respond(2,active(3,[slot(0),slot(1)],{lastAppliedOperationId:'other.op'}));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert(model.query());
    wire.respond(3,active(2,[slot(0),slot(1)],{lastAppliedOperationId:op}));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert(model.query());
    wire.respond(4,terminal(4,'EXPIRED','other.expire',1));
    assert.strictEqual(model.debugState().phase,'terminal');
    assert.strictEqual(wire.calls.filter(x => x.cmd === 'claim').length,1);
});

test('known commit pending rejects same-revision and wrong-operation query proofs', () => {
    const wire = fakeTransport();
    const model = new LootState.Coordinator({identity,capacity:2,request:wire.request});
    model.open(); wire.respond(0,active(1,[slot(0,'金币','lease.gold','collection'),slot(1)]));
    model.claim(model.projection().loot.slots[0]);
    const op = wire.calls[1].fields.operationId;
    wire.respond(1,{success:false,error:'commit_pending',state:'LOOT_COMMIT_PENDING',
        authorityRevision:2,lastAppliedOperationId:op});
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert.strictEqual(model.debugState().unknown.requiresCausalCompletion,true);
    assert.strictEqual(model.claim(model.projection().loot.slots[0]),false);
    assert.strictEqual(model.close(true),false);

    model.query();
    wire.respond(2,active(1,[slot(0,'金币','lease.gold','collection'),slot(1)],
        {lastAppliedOperationId:'other.op'}));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    model.query();
    wire.respond(3,active(2,[slot(0),slot(1)],{lastAppliedOperationId:'other.op'}));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    model.query();
    wire.respond(4,active(2,[slot(0),slot(1)],{lastAppliedOperationId:op}));
    assert.strictEqual(model.debugState().phase,'active');
    assert.strictEqual(wire.calls.filter(x => x.cmd === 'claim').length,1);
    assert.strictEqual(wire.calls.filter(x => x.cmd === 'close').length,0);
});

test('known commit pending accepts an exact terminal authority projection', () => {
    const wire = fakeTransport();
    const model = new LootState.Coordinator({identity,capacity:1,request:wire.request});
    model.open(); wire.respond(0,active(4,[slot(0,'强化石','lease.0')]));
    model.claim(model.projection().loot.slots[0]);
    wire.respond(1,{success:false,error:'commit_pending',state:'LOOT_COMMIT_PENDING'});
    model.query();
    wire.respond(2,terminal(5,'EXPIRED','',1));
    assert.strictEqual(model.debugState().phase,'terminal');
    assert.strictEqual(model.debugState().terminal.kind,'EXPIRED');
    assert.strictEqual(wire.calls.filter(x => x.cmd === 'claim').length,1);
});

test('commit pending query upgrades an ambiguous write to causal-only reconciliation', () => {
    const wire = fakeTransport();
    const model = new LootState.Coordinator({identity,capacity:1,request:wire.request});
    model.open(); wire.respond(0,active(1,[slot(0,'强化石','lease.0')]));
    model.claim(model.projection().loot.slots[0]);
    const op = wire.calls[1].fields.operationId;
    wire.respond(1,{success:false,error:'client_timeout',clientSynthetic:true,requiresReconcile:true});
    model.query();
    wire.respond(2,{success:false,error:'commit_pending',state:'LOOT_COMMIT_PENDING'});
    assert.strictEqual(model.debugState().unknown.requiresCausalCompletion,true);

    model.query();
    wire.respond(3,active(1,[slot(0,'强化石','lease.0')],
        {lastAppliedOperationId:'other.op'}));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    model.query();
    wire.respond(4,active(2,[slot(0)],{lastAppliedOperationId:op}));
    assert.strictEqual(model.debugState().phase,'active');
    assert.strictEqual(wire.calls.filter(x => x.cmd === 'claim').length,1);
});

test('a causally queried authority terminal supersedes an ambiguous write', () => {
    const wire=fakeTransport();
    const model=new LootState.Coordinator({identity,capacity:2,request:wire.request});
    model.open();wire.respond(0,active(4,[slot(0,'强化石','lease.0'),slot(1)]));
    model.claim(model.projection().loot.slots[0]);
    wire.respond(1,{success:false,error:'client_timeout',clientSynthetic:true,requiresReconcile:true});
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    model.query();
    wire.respond(2,terminal(5,'EXPIRED','',1));
    assert.strictEqual(model.debugState().phase,'terminal');
    assert.strictEqual(model.debugState().terminal.kind,'EXPIRED');
});

test('ordinary suspended query after initial snapshot failure cannot close reconciliation', () => {
    const wire=fakeTransport(), model=new LootState.Coordinator({
        identity,capacity:1,request:wire.request
    });
    let querySucceeded=null;
    model.open();
    wire.respond(0,{success:false,error:'snapshot_failed'});
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert.strictEqual(model.debugState().unknown,null);

    assert(model.query((ok) => { querySucceeded=ok; }));
    wire.respond(1,suspended(3,'unrelated.suspend.operation',1));
    assert.strictEqual(querySucceeded,false);
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert.strictEqual(wire.calls.filter(x=>x.cmd==='close').length,0);
});

test('strict terminal error tombstone may settle a reconciliation query', () => {
    const wire=fakeTransport(), model=new LootState.Coordinator({
        identity,capacity:1,request:wire.request
    });
    let querySucceeded=null;
    model.open();
    wire.respond(0,{success:false,error:'snapshot_failed'});
    assert(model.query((ok) => { querySucceeded=ok; }));
    const tombstone=terminal(3,'EXPIRED','',0);
    tombstone.success=false;
    tombstone.error='terminal_state';
    wire.respond(1,tombstone);
    assert.strictEqual(querySucceeded,true);
    assert.strictEqual(model.debugState().phase,'terminal');
    assert.strictEqual(model.debugState().terminal.kind,'EXPIRED');
});

test('empty close consumes, nonempty normal close suspends, and danger close abandons', () => {
    let wire = fakeTransport();
    let model = new LootState.Coordinator({identity,capacity:1,request:wire.request});
    model.open(); wire.respond(0,active(1,[slot(0)]));
    assert(model.close(false));
    let op = wire.calls[1].fields.operationId;
    assert.strictEqual(wire.calls[1].fields.abandon,false);
    wire.respond(1,terminal(2,'CONSUMED',op,0));
    assert.strictEqual(model.debugState().terminal.kind,'CONSUMED');

    wire = fakeTransport(); model = new LootState.Coordinator({identity,capacity:1,request:wire.request});
    model.open(); wire.respond(0,active(1,[slot(0,'材料','lease.mat')]));
    assert(model.close(false));
    op = wire.calls[1].fields.operationId;
    assert(op.indexOf('loot-op.suspend.')===0);
    assert.strictEqual(wire.calls[1].fields.abandon,false);
    wire.respond(1,suspended(2,op,1));
    assert.strictEqual(model.debugState().phase,'suspended');

    wire = fakeTransport(); model = new LootState.Coordinator({identity,capacity:1,request:wire.request});
    model.open(); wire.respond(0,active(1,[slot(0,'材料','lease.mat')]));
    assert(model.close(true));
    op = wire.calls[1].fields.operationId;
    assert.strictEqual(wire.calls[1].fields.abandon,true);
    wire.respond(1,terminal(2,'ABANDONED',op,1));
    assert.strictEqual(model.debugState().terminal.kind,'ABANDONED');
});

test('suspend requires monotonic exact authority result and query settles ack loss', () => {
    let wire=fakeTransport(),model=new LootState.Coordinator({identity,capacity:1,request:wire.request});
    model.open();wire.respond(0,active(4,[slot(0,'材料','lease.mat')]));
    model.close(false);
    let op=wire.calls[1].fields.operationId;
    wire.respond(1,suspended(4,op,1));
    assert.strictEqual(model.debugState().phase,'reconcile_required');

    wire=fakeTransport();model=new LootState.Coordinator({identity,capacity:1,request:wire.request});
    model.open();wire.respond(0,active(4,[slot(0,'材料','lease.mat')]));
    model.close(false);op=wire.calls[1].fields.operationId;
    wire.respond(1,suspended(6,op,1));
    assert.strictEqual(model.debugState().phase,'reconcile_required');

    wire=fakeTransport();model=new LootState.Coordinator({identity,capacity:1,request:wire.request});
    model.open();wire.respond(0,active(4,[slot(0,'材料','lease.mat')]));
    model.close(false);op=wire.calls[1].fields.operationId;
    wire.respond(1,{success:false,error:'client_timeout',clientSynthetic:true,requiresReconcile:true});
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    model.query();wire.respond(2,suspended(5,'other.close.operation',1));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    model.query();wire.respond(3,suspended(4,op,1));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    model.query();wire.respond(4,suspended(5,op,2));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    model.query();wire.respond(5,suspended(5,op,1));
    assert.strictEqual(model.debugState().phase,'suspended');
    assert.strictEqual(wire.calls.filter(x=>x.cmd==='close').length,1);
});

test('unknown close rejects ACTIVE causal fiction and cannot roll back to an older no-write prestate', () => {
    const wire=fakeTransport(), model=new LootState.Coordinator({
        identity,capacity:3,request:wire.request
    });
    const before=[slot(0,'物资A','lease.a'),slot(1,'物资B','lease.b'),slot(2)];
    model.open();wire.respond(0,active(1,before));
    assert(model.close(false));
    const op=wire.calls[1].fields.operationId;
    wire.respond(1,{success:false,error:'client_timeout',clientSynthetic:true,
        requiresReconcile:true});
    assert.strictEqual(model.debugState().phase,'reconcile_required');

    assert(model.query());wire.respond(2,active(2,before,{lastAppliedOperationId:op}));
    assert.strictEqual(model.debugState().phase,'reconcile_required');

    assert(model.query());wire.respond(3,active(1,[slot(0,'物资A','lease.a'),slot(1),slot(2)]));
    assert.strictEqual(model.debugState().phase,'reconcile_required');

    const lastAppliedDrift=active(1,before,{lastAppliedOperationId:'other.operation'});
    assert(model.query());wire.respond(4,lastAppliedDrift);
    assert.strictEqual(model.debugState().phase,'reconcile_required');

    const closeLeaseDrift=active(1,before);closeLeaseDrift.closeLease='close.changed';
    closeLeaseDrift.snapshots[0].closeLease='close.changed';
    assert(model.query());wire.respond(5,closeLeaseDrift);
    assert.strictEqual(model.debugState().phase,'reconcile_required');

    const versionDrift=active(1,before);versionDrift.snapshots[0].containerVersion=2;
    assert(model.query());wire.respond(6,versionDrift);
    assert.strictEqual(model.debugState().phase,'reconcile_required');

    assert(model.query());wire.respond(7,active(1,before));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert(model.query());wire.respond(8,terminal(3,'EXPIRED','other.expire',2));
    assert.strictEqual(model.debugState().phase,'terminal');
    assert.strictEqual(wire.calls.filter(call => call.cmd === 'close').length,1);
});

test('synthetic unknown close accepts an exact unchanged ACTIVE no-write prestate', () => {
    const wire=fakeTransport(), model=new LootState.Coordinator({
        identity,capacity:3,request:wire.request
    });
    const before=[slot(0,'物资A','lease.a'),slot(1,'物资B','lease.b'),slot(2)];
    model.open();wire.respond(0,active(1,before));
    assert(model.close(false));
    wire.respond(1,{success:false,error:'reconcile_required',clientSynthetic:true,
        requiresReconcile:true});
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert(model.query());wire.respond(2,active(1,before));
    assert.strictEqual(model.debugState().phase,'active');
    assert.strictEqual(model.debugState().remainingCount,2);
    assert.strictEqual(wire.calls.filter(call => call.cmd === 'close').length,1);
});

test('close success disposition is exact for intent and active prestate', () => {
    let wire=fakeTransport(),model=new LootState.Coordinator({identity,capacity:1,request:wire.request});
    model.open();wire.respond(0,active(1,[slot(0,'材料','lease.mat')]));
    model.close(false);let op=wire.calls[1].fields.operationId;
    wire.respond(1,terminal(2,'CONSUMED',op,0));
    assert.strictEqual(model.debugState().phase,'reconcile_required');

    wire=fakeTransport();model=new LootState.Coordinator({identity,capacity:1,request:wire.request});
    model.open();wire.respond(0,active(1,[slot(0)]));
    model.close(false);op=wire.calls[1].fields.operationId;
    wire.respond(1,suspended(2,op,1));
    assert.strictEqual(model.debugState().phase,'reconcile_required');

    wire=fakeTransport();model=new LootState.Coordinator({identity,capacity:1,request:wire.request});
    model.open();wire.respond(0,active(1,[slot(0,'材料','lease.mat')]));
    model.close(true);op=wire.calls[1].fields.operationId;
    wire.respond(1,suspended(2,op,1));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
});

test('close ack loss queries terminal tombstone without replay', () => {
    const wire=fakeTransport(), model=new LootState.Coordinator({identity,capacity:1,request:wire.request});
    model.open(); wire.respond(0,active(1,[slot(0)])); model.close(false);
    const op=wire.calls[1].fields.operationId;
    wire.respond(1,{success:false,error:'client_timeout',clientSynthetic:true,requiresReconcile:true});
    model.query();
    wire.respond(2,terminal(2,'CONSUMED',op,0));
    assert.strictEqual(model.debugState().phase,'terminal');
    assert.strictEqual(wire.calls.filter(x=>x.cmd==='close').length,1);
});

test('unknown normal close requires a newer revision to prove consumed', () => {
    const wire=fakeTransport(), model=new LootState.Coordinator({
        identity,capacity:1,request:wire.request
    });
    model.open(); wire.respond(0,active(4,[slot(0)]));
    model.close(false);
    const op=wire.calls[1].fields.operationId;
    wire.respond(1,{success:false,error:'client_timeout',clientSynthetic:true,requiresReconcile:true});

    model.query(); wire.respond(2,terminal(4,'CONSUMED',op,0));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    model.query(); wire.respond(3,terminal(5,'CONSUMED',op,0));
    assert.strictEqual(model.debugState().phase,'terminal');
    assert.strictEqual(model.debugState().terminal.kind,'CONSUMED');
    assert.strictEqual(wire.calls.filter(x=>x.cmd==='close').length,1);
});

test('force detach ignores late authority responses', () => {
    const wire=fakeTransport(), model=new LootState.Coordinator({identity,capacity:1,request:wire.request});
    model.open(); model.forceDetach(); wire.respond(0,active(1,[slot(0)]));
    assert.strictEqual(model.debugState().phase,'detached');
});

test('runtime identity rejects non-positive and non-native integer epochs', () => {
    [-1,0,'1'].forEach(value => {
        assert.strictEqual(LootRuntime.normalizeIdentity(Object.assign({},identity,
            {containerEpoch:value})),null);
    });
    assert(LootRuntime.normalizeIdentity(identity));
});

test('reward inbox uses the exact root-discovery init shape and cannot open abandon', () => {
    const init={
        v:1,panelInstanceId:'panel.reward.1',chestSessionId:'reward.session.1',
        lootContainerId:'reward.container.1',containerEpoch:3,
        displayName:'待领取恢复批次',capacity:4,columns:4,sourceKind:'reward_inbox',
        recoverableRootOperationId:'',recoverableRootStatus:'not_started',
        recoveryRequired:false,recoveryOnly:false,rootAdmissionEnabled:true
    };
    const normalized=LootView.normalizeInitData(init);
    assert(normalized);
    assert.strictEqual(normalized.sourceKind,'reward_inbox');
    assert.strictEqual(normalized.rootAdmissionEnabled,true);
    assert.strictEqual(normalized.report,null);
    assert.strictEqual(LootView.normalizeInitData(Object.assign({},init,{report:null})),null);
    assert.strictEqual(LootView.normalizeInitData(Object.assign({},init,{sourceKind:'reward'})),null);
    assert.strictEqual(LootView.normalizeInitData(Object.assign({},init,
        {rootAdmissionEnabled:false})).rootAdmissionEnabled,false);
    const missingAdmission=Object.assign({},init);
    delete missingAdmission.rootAdmissionEnabled;
    assert.strictEqual(LootView.normalizeInitData(missingAdmission),null);

    const view=new LootView.View({init:normalized});
    let modalOpened=false;
    view.shell={openModal:function(){modalOpened=true;}};
    assert.strictEqual(view.isRewardInbox,true);
    assert.strictEqual(view.openAbandon(1,function(){}),false);
    assert.strictEqual(modalOpened,false);
    const presentation=LootView.commitPresentation({
        phase:'active',remainingCount:2,pending:null,blockReason:''
    },false,false,false,true);
    assert.strictEqual(
        presentation.status,
        '剩余 2 项待领取物品；关闭会保留，不能永久放弃。');
});

test('reward inbox rejects abandon before issuing a close write', () => {
    const rewardIdentity=Object.assign({},identity,{source:'reward_inbox'});
    const wire=fakeTransport(),model=new LootState.Coordinator({
        identity:rewardIdentity,capacity:1,request:wire.request
    });
    model.open();wire.respond(0,active(1,[slot(0,'恢复物品','lease.reward')]));
    assert.strictEqual(model.close(true),false);
    assert.strictEqual(wire.calls.filter(call=>call.cmd==='close').length,0);
    assert.strictEqual(model.close(false),true);
    assert.strictEqual(wire.calls[1].fields.abandon,false);
});

test('reward compat-disabled blocks new roots while exact recovery query stays available', () => {
    const rewardIdentity=Object.assign({},identity,{source:'reward_inbox'});
    const wire=fakeTransport(),model=new LootState.Coordinator({
        identity:rewardIdentity,capacity:1,request:wire.request,
        rewardRootAdmissionEnabled:false
    });
    model.open();wire.respond(0,active(1,[slot(0,'只读奖励','lease.compat.readonly')]));
    const current=model.projection().loot.slots[0];
    assert.strictEqual(model.claim(current),false);
    assert.strictEqual(model.claimBatch([current]),false);
    assert.strictEqual(wire.calls.filter(call=>call.cmd==='claim'
        ||call.cmd==='claimBatch').length,0);
    assert.strictEqual(model.debugState().rewardRootAdmissionEnabled,false);

    const recoveryWire=fakeTransport(),recovery=new LootState.Coordinator({
        identity:rewardIdentity,capacity:1,request:recoveryWire.request,
        rewardRootAdmissionEnabled:false,
        recoverableRootOperationId:'reward.compat.pending',
        recoverableRootStatus:'pending',recoveryRequired:true,recoveryOnly:true
    });
    recovery.open();recoveryWire.respond(0,active(1,[slot(0)]));
    assert.strictEqual(recovery.query(),true);
    assert.strictEqual(recoveryWire.calls[1].cmd,'query');
    assert.strictEqual(recoveryWire.calls[1].fields.rootOperationId,
        'reward.compat.pending');
});

test('reward response loss reconciles by the same root query and never replays the write', () => {
    const rewardIdentity=Object.assign({},identity,{source:'reward_inbox'});
    const wire=fakeTransport(),model=new LootState.Coordinator({
        identity:rewardIdentity,capacity:1,request:wire.request,
        recoverableRootOperationId:'',recoverableRootStatus:'not_started',
        recoveryRequired:false,recoveryOnly:false
    });
    model.open();wire.respond(0,active(1,[slot(0,'恢复物品','lease.reward.root')]));
    assert(model.claim(model.projection().loot.slots[0]));
    const rootId=wire.calls[1].fields.operationId;
    assert.strictEqual(wire.calls[1].fields.previousTerminalRootOperationId,'');
    wire.respond(1,{success:false,error:'client_timeout',clientSynthetic:true,
        requiresReconcile:true,rootOperationId:rootId,rootStatus:'not_started',
        resultKind:'none',result:{appliedEntryIds:[],blockedEntries:[],remainingEntryIds:[]},
        appliedCount:0,stopReason:''});
    assert.strictEqual(model.debugState().phase,'reconcile_required');

    assert(model.query());
    assert.strictEqual(wire.calls[2].cmd,'query');
    assert.strictEqual(wire.calls[2].fields.rootOperationId,rootId);
    wire.respond(2,rewardRoot(active(2,[slot(0)]),rootId,
        'committed','all_applied'));

    assert.strictEqual(model.debugState().phase,'write_pending');
    assert.strictEqual(wire.calls.filter(call=>call.cmd==='claim').length,1);
    assert.strictEqual(wire.calls.filter(call=>call.cmd==='query').length,2);
    assert.strictEqual(wire.calls[3].fields.rootOperationId,rootId);
    assert.strictEqual(wire.calls[3].fields.acknowledgeTerminalRootOperationId,rootId);
    wire.respond(3,rewardRoot(active(2,[slot(0)]),rootId,
        'committed','all_applied'));
    assert.strictEqual(model.debugState().rewardRoot.recoveryRequired,false);
    assert.strictEqual(model.debugState().phase, 'active');
});

test('reward partial capacity commit survives lease rotation and presents organizer', () => {
    const rewardIdentity=Object.assign({},identity,{source:'reward_inbox'});
    const wire=fakeTransport(),model=new LootState.Coordinator({
        identity:rewardIdentity,capacity:3,request:wire.request
    });
    const before=[slot(0,'已可领取','lease.reward.before.0'),
        slot(1,'容量保留甲','lease.reward.before.1'),
        slot(2,'容量保留乙','lease.reward.before.2')];
    model.open();wire.respond(0,active(1,before));
    let settled=null;
    assert(model.claimBatch(model.projection().loot.slots,
        success=>{ settled=success; }));
    const rootId=wire.calls[1].fields.operationId;
    const after=[slot(0),slot(1,'容量保留甲','lease.reward.rotated.1'),
        slot(2,'容量保留乙','lease.reward.rotated.2')];
    const partial=rewardRoot(active(2,after,{lastAppliedOperationId:rootId}),rootId,
        'committed','partial_applied',{
            appliedEntryIds:['reward.entry.1'],
            blockedEntries:[
                {entryId:'reward.entry.2',error:'target_full'},
                {entryId:'reward.entry.3',error:'target_full'}
            ],
            remainingEntryIds:['reward.entry.2','reward.entry.3'],
            stopReason:'capacity_limited'
        });
    wire.respond(1,partial);
    const state=model.debugState();
    assert.strictEqual(settled,true);
    assert.strictEqual(state.phase,'write_pending');
    assert.strictEqual(state.remainingCount,2);
    assert.strictEqual(state.blockReason,'target_full');
    assert.strictEqual(state.rewardRoot.exact.resultKind,'partial_applied');
    assert.strictEqual(wire.calls[2].fields.acknowledgeTerminalRootOperationId,rootId);
    wire.respond(2,rewardRoot(active(2,after,{lastAppliedOperationId:rootId}),rootId,
        'committed','partial_applied',{
            appliedEntryIds:['reward.entry.1'],
            blockedEntries:[
                {entryId:'reward.entry.2',error:'target_full'},
                {entryId:'reward.entry.3',error:'target_full'}
            ],
            remainingEntryIds:['reward.entry.2','reward.entry.3'],
            stopReason:'capacity_limited'
        }));
    assert.strictEqual(model.debugState().blockReason,'target_full');
    assert.strictEqual(model.debugState().phase, 'active');
    assert.strictEqual(LootView.commitPresentation(
        model.debugState(),false,false,false,true,true).label,'整理背包');
    assert.strictEqual(model.debugState().rewardRoot.recoveryRequired,false);
});

test('reward capacity roots require blocked and remaining ids to match exactly', () => {
    const base={success:true,error:'',rootOperationId:'reward.capacity.exact',
        rootStatus:'committed',resultKind:'partial_applied',
        result:{appliedEntryIds:['reward.entry.1'],
            blockedEntries:[{entryId:'reward.entry.2',error:'target_full'}],
            remainingEntryIds:['reward.entry.3']},
        appliedCount:1,stopReason:'capacity_limited'};
    assert.strictEqual(LootState.normalizeRewardRoot(base,'reward.capacity.exact'),null);
    base.result.remainingEntryIds=['reward.entry.2'];
    base.result.blockedEntries[0].error='child_failed';
    assert.strictEqual(LootState.normalizeRewardRoot(base,'reward.capacity.exact'),null);
});

test('reward malformed foreign or projection-only responses cannot settle a root', () => {
    ['projection_only','foreign_root','result_extra'].forEach((corruption,index) => {
        const rewardIdentity=Object.assign({},identity,{source:'reward_inbox'});
        const wire=fakeTransport(),model=new LootState.Coordinator({
            identity:rewardIdentity,capacity:1,request:wire.request
        });
        model.open();wire.respond(0,active(1,[slot(0,'恢复物品','lease.bad.'+index)]));
        assert(model.claim(model.projection().loot.slots[0]));
        const rootId=wire.calls[1].fields.operationId;
        let malformed=rewardRoot(active(2,[slot(0)]),rootId,
            'committed','all_applied');
        if(corruption==='projection_only') {
            ['rootOperationId','rootStatus','resultKind','result','appliedCount','stopReason']
                .forEach(field=>delete malformed[field]);
        } else if(corruption==='foreign_root') malformed.rootOperationId='reward.foreign';
        else malformed.result.forged=true;
        wire.respond(1,malformed);
        assert.strictEqual(model.debugState().phase,'reconcile_required',corruption);
        assert(model.query());
        const queryIndex=wire.calls.length-1;
        assert.strictEqual(wire.calls[queryIndex].fields.rootOperationId,rootId);
        wire.respond(queryIndex,malformed);
        assert.strictEqual(model.debugState().phase,'reconcile_required',corruption);
        assert.strictEqual(wire.calls.filter(call=>call.cmd==='claim').length,1,corruption);
    });
});

test('reward successor carries the exact terminal predecessor discovered at init', () => {
    const rewardIdentity=Object.assign({},identity,{source:'reward_inbox'});
    const wire=fakeTransport(),model=new LootState.Coordinator({
        identity:rewardIdentity,capacity:1,request:wire.request,
        recoverableRootOperationId:'reward.terminal.previous',
        recoverableRootStatus:'committed',recoveryRequired:false,recoveryOnly:false
    });
    model.open();wire.respond(0,active(1,[slot(0,'后继奖励','lease.successor')]));
    assert(model.claim(model.projection().loot.slots[0]));
    assert.strictEqual(wire.calls[1].fields.previousTerminalRootOperationId,
        'reward.terminal.previous');
    assert.strictEqual(wire.calls.filter(call=>call.cmd==='claim').length,1);
});

test('reward recovery-only discovery queries the exact root before any write', () => {
    const rewardIdentity=Object.assign({},identity,{source:'reward_inbox'});
    const wire=fakeTransport(),model=new LootState.Coordinator({
        identity:rewardIdentity,capacity:1,request:wire.request,
        recoverableRootOperationId:'reward.recovery.pending',
        recoverableRootStatus:'pending',recoveryRequired:true,recoveryOnly:true
    });
    model.open();wire.respond(0,active(1,[slot(0)]));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert(model.query());
    assert.strictEqual(wire.calls[1].fields.rootOperationId,'reward.recovery.pending');
    assert.strictEqual(wire.calls.filter(call=>call.cmd==='claim'||call.cmd==='claimBatch').length,0);
    wire.respond(1,rewardRoot(active(2,[slot(0)]),'reward.recovery.pending',
        'committed','all_applied'));
    assert.strictEqual(model.debugState().phase,'write_pending');
    assert.strictEqual(wire.calls[2].fields.acknowledgeTerminalRootOperationId,
        'reward.recovery.pending');
    wire.respond(2,rewardRoot(active(2,[slot(0)]),'reward.recovery.pending','committed','all_applied'));
    assert.strictEqual(model.debugState().phase,'active');
});

test('reward pending root never applies a mixed asset projection', () => {
    const rewardIdentity=Object.assign({},identity,{source:'reward_inbox'});
    const wire=fakeTransport(),model=new LootState.Coordinator({
        identity:rewardIdentity,capacity:1,request:wire.request,
        recoverableRootOperationId:'reward.mixed.pending',
        recoverableRootStatus:'pending',recoveryRequired:true,recoveryOnly:true
    });
    model.open();wire.respond(0,active(1,[slot(0)]));
    assert.strictEqual(model.projection().authorityRevision,1);
    assert(model.query());
    wire.respond(1,rewardRoot(active(2,[slot(0)]),'reward.mixed.pending',
        'pending','in_progress',{success:false,error:'commit_pending'}));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    assert.strictEqual(model.projection().authorityRevision,1);
    assert(model.query());
    wire.respond(2,rewardRoot(active(2,[slot(0)]),'reward.mixed.pending',
        'committed','all_applied'));
    assert.strictEqual(model.debugState().phase,'write_pending');
    assert.strictEqual(model.projection().authorityRevision,2);
    wire.respond(3,rewardRoot(active(2,[slot(0)]),'reward.mixed.pending','committed','all_applied'));
    assert.strictEqual(model.debugState().phase,'active');
});

test('runtime exact-key and command allowlists ignore prototype properties', () => {
    assert.strictEqual(LootRuntime.hasExactKeys(
        {type:'panel_resp',constructor:true},{type:true,success:true}),false);
    const runtime=new LootRuntime.RequestMux({
        identity,router:new PanelRuntime.PanelResponseRouter(),sessionNonce:'prototype-test',send:()=>true
    });
    runtime.openSession();
    assert.strictEqual(runtime.request('constructor',{},function(){}),null);
    runtime.destroy();
});

test('runtime uses one shared router and exact top-level envelope', () => {
    const sent=[], router=new PanelRuntime.PanelResponseRouter();
    const baseline=router.debugState().handlerCount;
    const runtime=new LootRuntime.RequestMux({identity,router,sessionNonce:'test',send:m=>{sent.push(m);return true;}});
    runtime.openSession(); let received=null;
    runtime.request('snapshot',{loot:{offset:0,limit:2},backpack:{offset:0,limit:50}},r=>{received=r});
    assert.strictEqual(router.debugState().handlerCount,baseline+1);
    assert.deepStrictEqual(Object.assign({},sent[0],{callId:'<id>'}),{
        type:'task',task:'loot_request',domain:'loot',panel:'loot',v:2,cmd:'snapshot',callId:'<id>',
        panelInstanceId:identity.panelInstanceId,
        chestSessionId:identity.chestSessionId,lootContainerId:identity.lootContainerId,
        containerEpoch:identity.containerEpoch,
        loot:{offset:0,limit:2},backpack:{offset:0,limit:50}
    });
    router.handleResponse(Object.assign({type:'panel_resp',task:'loot_response',domain:'loot',panel:'loot',cmd:'snapshot',
        callId:sent[0].callId,chestSessionId:identity.chestSessionId,
        panelInstanceId:identity.panelInstanceId,
        lootContainerId:identity.lootContainerId,containerEpoch:identity.containerEpoch},active(1,[slot(0),slot(1)])));
    assert(received && received.success === true);
    const source={containerId:identity.lootContainerId,slot:0,expectedLease:'lease.0',expectedContainerVersion:1};
    runtime.request('tooltip',{expectedAuthorityRevision:1,source},function(){});
    runtime.request('claim',{expectedAuthorityRevision:1,source,operationId:'op.strict.1',
        direction:'loot_to_player',targetContainerId:'自动'},
        {write:true,operationId:'op.strict.1'},function(){});
    runtime.request('close',{expectedAuthorityRevision:1,operationId:'op.strict.2',
        closeLease:'close.1',abandon:false},{write:true,operationId:'op.strict.2'},function(){});
    runtime.request('query',{},function(){});
    const common=['type','task','domain','panel','v','cmd','callId','panelInstanceId',
        'chestSessionId','lootContainerId','containerEpoch'];
    assert.deepStrictEqual(Object.keys(sent[1]).sort(),common.concat(['expectedAuthorityRevision','source']).sort());
    assert.deepStrictEqual(Object.keys(sent[2]).sort(),common.concat(['expectedAuthorityRevision','source','operationId','direction','targetContainerId']).sort());
    assert.deepStrictEqual(Object.keys(sent[3]).sort(),common.concat(['expectedAuthorityRevision','operationId','closeLease','abandon']).sort());
    assert.deepStrictEqual(Object.keys(sent[4]).sort(),common.sort());
    runtime.destroy();
    assert.strictEqual(router.debugState().handlerCount,baseline);
});

test('reward inbox runtime returns the exact source kind on every request', () => {
    const sent=[],rewardIdentity=Object.assign({},identity,{source:'reward_inbox'});
    assert(LootRuntime.normalizeIdentity(rewardIdentity));
    const runtime=new LootRuntime.RequestMux({
        identity:rewardIdentity,router:new PanelRuntime.PanelResponseRouter(),
        sessionNonce:'reward-inbox-source',send:message=>{sent.push(message);return true;}
    });
    runtime.openSession();
    ['snapshot','tooltip','claim','claimBatch','close','query','materials'].forEach(cmd => {
        assert(runtime.request(cmd,{sourceKind:'map_chest'},function(){}));
    });
    assert.strictEqual(sent.length,7);
    sent.forEach(message => {
        assert.strictEqual(message.sourceKind,'reward_inbox');
        assert.strictEqual(Object.keys(message).filter(key=>key==='sourceKind').length,1);
    });
    runtime.destroy();
});

test('reward runtime accepts only the exact root response set and preserves the root tuple', () => {
    const sent=[],protocolErrors=[],router=new PanelRuntime.PanelResponseRouter();
    const rewardIdentity=Object.assign({},identity,{source:'reward_inbox'});
    const runtime=new LootRuntime.RequestMux({
        identity:rewardIdentity,router,sessionNonce:'reward-root-runtime',
        send:message=>{sent.push(message);return true;},
        onProtocolError:message=>protocolErrors.push(message)
    });
    runtime.openSession();
    const source={containerId:identity.lootContainerId,slot:0,
        expectedLease:'lease.reward.runtime',expectedContainerVersion:1};
    let accepted=null;
    const firstId='reward.runtime.root.1';
    runtime.request('claim',{expectedAuthorityRevision:1,source,operationId:firstId,
        direction:'loot_to_player',targetContainerId:'自动',
        previousTerminalRootOperationId:''},
        {write:true,operationId:firstId},response=>{accepted=response;});
    assert.strictEqual(sent[0].sourceKind,'reward_inbox');
    assert.strictEqual(sent[0].previousTerminalRootOperationId,'');
    const envelopeBase=(cmd,callId)=>Object.assign({
        type:'panel_resp',task:'loot_response',domain:'loot',panel:'loot',cmd,callId,
        panelInstanceId:identity.panelInstanceId,
        chestSessionId:identity.chestSessionId,
        lootContainerId:identity.lootContainerId,containerEpoch:identity.containerEpoch
    },active(2,[slot(0)]));
    const exact=rewardRoot(envelopeBase('claim',sent[0].callId),firstId,
        'committed','all_applied');
    assert.strictEqual(router.handleResponse(exact),true);
    assert(accepted&&accepted.rootOperationId===firstId
        &&accepted.rootStatus==='committed'&&accepted.resultKind==='all_applied');

    let second=null;
    const secondId='reward.runtime.root.2';
    runtime.request('claim',{expectedAuthorityRevision:2,source,operationId:secondId,
        direction:'loot_to_player',targetContainerId:'自动',
        previousTerminalRootOperationId:firstId},
        {write:true,operationId:secondId},response=>{second=response;});
    const projectionOnly=envelopeBase('claim',sent[1].callId);
    assert.strictEqual(router.handleResponse(projectionOnly),false);
    assert.strictEqual(second,null);
    assert.strictEqual(runtime.debugState().pendingCount,1);
    assert.strictEqual(protocolErrors.length,1);
    const recoveredExact=rewardRoot(projectionOnly,secondId,
        'committed','all_applied');
    assert.strictEqual(router.handleResponse(recoveredExact),true);
    assert(second&&second.rootOperationId===secondId);
    assert.strictEqual(runtime.debugState().pendingCount,0);
    runtime.destroy();
});

test('organizer inventory mux binds an exact loot panel envelope and rejects stale responses', () => {
    const sent=[],router=new PanelRuntime.PanelResponseRouter();
    const runtime=new LootOrganizer.RequestMux({
        panelInstanceId:identity.panelInstanceId,
        router,sessionNonce:'organizer-test',send:message=>{sent.push(message);return true;},
        onProtocolError:function() {}
    });
    runtime.openSession();let received=null;
    const payload={v:1,requests:[{containerId:'背包',offset:0,limit:50,filterKey:'all'}]};
    const callId=runtime.request('snapshot',payload,response=>{received=response});
    assert.deepStrictEqual(sent[0],{
        type:'panel',domain:'inventory',panel:'loot',panelInstanceId:identity.panelInstanceId,
        cmd:'snapshot',callId,payload
    });
    assert.strictEqual(router.handleResponse({
        type:'panel_resp',domain:'inventory',cmd:'snapshot',callId,
        panelInstanceId:identity.panelInstanceId,success:true,snapshots:[]
    }),false);
    assert.strictEqual(router.handleResponse({
        type:'panel_resp',domain:'inventory',panel:'loot',cmd:'snapshot',callId,
        panelInstanceId:'panel.stale',success:true,snapshots:[]
    }),false);
    assert.strictEqual(received,null);
    assert.strictEqual(runtime.debugState().pendingCount,1);
    assert.strictEqual(router.handleResponse({
        type:'panel_resp',domain:'inventory',panel:'loot',cmd:'snapshot',callId,
        panelInstanceId:identity.panelInstanceId,success:true,snapshots:[]
    }),true);
    assert(received&&received.success===true);
    assert.strictEqual(runtime.debugState().pendingCount,0);
    assert.strictEqual(runtime.request('constructor',{},function(){}),null);
    runtime.destroy();
});

test('organizer inventory mux permits only snapshot, transfer, and discard commands', () => {
    const sent=[],runtime=new LootOrganizer.RequestMux({
        panelInstanceId:identity.panelInstanceId,
        router:new PanelRuntime.PanelResponseRouter(),sessionNonce:'organizer-commands',
        send:message=>{sent.push(message);return true;}
    });
    runtime.openSession();
    assert(runtime.request('snapshot',{v:1,requests:[]},function(){}));
    assert(runtime.request('autoTransfer',{v:1},function(){}));
    assert(runtime.request('discard',{v:1},function(){}));
    assert.strictEqual(runtime.request('move',{v:1},function(){}),null);
    assert.deepStrictEqual(sent.map(message=>message.cmd),['snapshot','autoTransfer','discard']);
    runtime.destroy();
});

test('organizer keeps blocked inventory inspectable with an exact authority reason', () => {
    assert.deepStrictEqual(LootOrganizer.interactionForState({ready:true}),
        {inspectable:true,actionable:true,reason:''});
    [
        [{ready:false},'库存正在同步，请稍候。'],
        [{ready:true,busyOwner:'inventory.autoTransfer'},'库存正在处理另一项操作。'],
        [{ready:true,refreshRequired:true},'库存同步失败，请先重试。'],
        [{ready:true,returning:true},'正在重新核对当前箱子。']
    ].forEach(([state,reason]) => {
        assert.deepStrictEqual(LootOrganizer.interactionForState(state),
            {inspectable:true,actionable:false,reason});
    });
});

test('organizer owned inspection binds pointer and keyboard tooltip without a new authority request', () => {
    let captured = null;
    const binding = {destroy:function() { return true; }};
    const returned = LootOrganizer.bindOwnedInspection({
        tooltip:{bindAsyncHover:function(node, options) { captured = {node, options}; return binding; }},
        node:{id:'owned-slot'},
        containerId:'背包',
        slot:{occupied:true, physicalSlot:3, slotLease:'lease.inspect.3',
            item:{name:'internal', displayName:'展示名', icon:'icon-name', majorType:'材料'}},
        workbench:{ItemCard:{balanceTooltipMetaHtml:function(item) {
            return '<meta>' + item.majorType + '</meta>';
        }}}
    });
    assert.strictEqual(returned, binding);
    assert.strictEqual(captured.node.id, 'owned-slot');
    assert.strictEqual(captured.options.key, 'loot-organizer:背包:lease.inspect.3');
    assert.strictEqual(typeof captured.options.fetch, 'undefined');
    assert(captured.options.renderBasic(captured.options.item).includes('展示名'));
    assert(captured.options.renderBasic(captured.options.item).includes('<meta>材料</meta>'));
});

test('organizer tooltip scope releases replaced trees and is disposed with the presenter', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'loot-organizer.js'), 'utf8');
    assert(source.includes('this._tooltip.releaseTree(grid);'));
    assert(source.includes('this._tooltip.dispose(); this._tooltip = null;'));
    assert(source.includes("options.tooltip.createScope('loot-organizer', {profile:'simple-tooltip'})"));
});

function slicedRewardFixture(command) {
    const wire=fakeTransport(), timers=new Map();
    let sequence=0, settled=[];
    const model=new LootState.Coordinator({
        identity:Object.assign({},identity,{source:'reward_inbox'}), capacity:2,
        request:wire.request,
        setTimer(fn,delay) { const id=++sequence; timers.set(id,{fn,delay}); return id; },
        clearTimer(id) { timers.delete(id); }
    });
    model.open(); wire.respond(0,active(1,[slot(0,'补给','lease.a'),slot(1,'材料','lease.b')]));
    const selected=model.projection().loot.slots;
    if(command==='claim') model.claim(selected[0],ok=>settled.push(ok));
    else model.claimBatch(selected,ok=>settled.push(ok));
    const rootId=wire.calls[1].fields.operationId;
    function pending(applied,error) {
        return rewardRoot({snapshots:[]},rootId,'pending','in_progress',{
            appliedEntryIds:applied?['a']:[],remainingEntryIds:applied?['b']:['a','b'],error:error||''
        });
    }
    function finish() {
        return rewardRoot(active(3,[slot(0),slot(1)]),rootId,'committed','all_applied',
            {appliedEntryIds:['a','b']});
    }
    function next() {
        const [id,timer]=timers.entries().next().value || [];
        assert(timer,'expected a queued continuation'); timers.delete(id); timer.fn();
    }
    return {wire,model,timers,settled,rootId,pending,finish,next};
}

['claim','claimBatch'].forEach(command=>test('healthy '+command+' prefix continues the exact root until one final callback',()=>{
    const f=slicedRewardFixture(command), before=f.model.projection();
    f.wire.respond(1,f.pending(1));
    assert.strictEqual(f.model.debugState().phase,'write_pending');
    assert.deepStrictEqual(f.model.projection(),before);
    assert.deepStrictEqual(f.settled,[]);
    assert.strictEqual(f.model.claimBatch(before.loot.slots),false);
    f.next();
    assert.strictEqual(f.wire.calls[2].cmd,'query');
    assert.deepStrictEqual(f.wire.calls[2].fields,{rootOperationId:f.rootId});
    f.wire.respond(2,f.finish());
    assert.deepStrictEqual(f.settled,[true]);
    assert.strictEqual(f.model.debugState().phase,'write_pending');
    assert.strictEqual(f.timers.size,0);
    assert.strictEqual(f.wire.calls.filter(c=>c.cmd===command).length,1);
    assert.strictEqual(f.wire.calls[3].fields.acknowledgeTerminalRootOperationId,f.rootId);
    f.wire.respond(3,f.finish());
    assert.strictEqual(f.model.debugState().phase,'active');
    assert.strictEqual(f.model.debugState().rewardRoot.recoveryRequired,false);
}));

test('healthy continuation has a bounded no-progress fallback',()=>{
    const f=slicedRewardFixture(); f.wire.respond(1,f.pending(1));
    for(let i=0;i<8;i++) { f.next(); f.wire.respond(2+i,f.pending(1)); }
    assert.strictEqual(f.model.debugState().phase,'reconcile_required');
    assert.strictEqual(f.timers.size,0);
    assert.deepStrictEqual(f.settled,[false]);
    assert.strictEqual(f.wire.calls.filter(c=>c.cmd==='claimBatch').length,1);
});

test('a real commit_pending never starts automatic continuation',()=>{
    const f=slicedRewardFixture(); f.wire.respond(1,f.pending(1,'commit_pending'));
    assert.strictEqual(f.model.debugState().phase,'reconcile_required');
    assert.strictEqual(f.timers.size,0);
    assert.deepStrictEqual(f.settled,[false]);
});

test('detach cancels a scheduled continuation and ignores an in-flight reply',()=>{
    [false,true].forEach(inFlight=>{
        const f=slicedRewardFixture(); f.wire.respond(1,f.pending(1));
        if(inFlight) f.next();
        f.model.forceDetach();
        if(inFlight) f.wire.respond(2,f.pending(1));
        assert.strictEqual(f.timers.size,0);
        assert.deepStrictEqual(f.settled,[]);
        assert.strictEqual(f.wire.calls.filter(c=>c.cmd==='claimBatch').length,1);
    });
});

test('manual recovery also continues healthy prefixes without a new write',()=>{
    const f=slicedRewardFixture();
    f.wire.respond(1,{clientSynthetic:true,error:'client_timeout'});
    const recovered=[];
    assert(f.model.query(ok=>recovered.push(ok)));
    f.wire.respond(2,f.pending(1)); f.next(); f.wire.respond(3,f.finish());
    assert.deepStrictEqual(recovered,[true]);
    assert.strictEqual(f.wire.calls.filter(c=>c.cmd==='claimBatch').length,1);
    assert(f.wire.calls.slice(2).every(c=>c.fields.rootOperationId===f.rootId));
});

test('continuation transport failure settles once and preserves reconciliation',()=>{
    [()=>null,()=>{throw Error('offline');}].forEach(fail=>{
        const f=slicedRewardFixture(); f.wire.respond(1,f.pending(1));
        f.model._request=fail; f.next();
        assert.deepStrictEqual(f.settled,[false]);
        assert.strictEqual(f.model.debugState().phase,'reconcile_required');
        assert.strictEqual(f.timers.size,0);
    });
});

test('regressing root progress stops continuation without publishing a projection',()=>{
    const f=slicedRewardFixture(), before=f.model.projection();
    f.wire.respond(1,f.pending(1)); f.next(); f.wire.respond(2,f.pending(0));
    assert.strictEqual(f.model.debugState().phase,'reconcile_required');
    assert.strictEqual(f.timers.size,0);
    assert.deepStrictEqual(f.model.projection(),before);
    assert.deepStrictEqual(f.settled,[false]);
});

test('terminal ACK only releases a matching receipt after its own asynchronous confirmation',()=>{
    const f=slicedRewardFixture();
    f.wire.respond(1,f.finish());
    assert.strictEqual(f.model.debugState().phase,'write_pending');
    f.wire.respond(2,Object.assign(f.pending(0),{success:true}));
    assert.strictEqual(f.model.debugState().rewardRoot.recoveryRequired,true);
    assert.strictEqual(f.model.claimBatch(f.model.projection().loot.slots),false);
    f.next();
    assert.deepStrictEqual(f.wire.calls[3].fields,
        {rootOperationId:f.rootId,acknowledgeTerminalRootOperationId:f.rootId});
    f.wire.respond(3,f.finish());
    assert.strictEqual(f.model.debugState().phase,'active');
    assert.strictEqual(f.model.debugState().rewardRoot.recoveryRequired,false);
    assert.deepStrictEqual(f.settled,[true]);
    assert.strictEqual(f.wire.calls.filter(c=>c.cmd==='claimBatch').length,1);
});

test('failed or foreign terminal ACK leaves recovery visible and never repeats the business write',()=>{
    ['rejected','foreign','lost','mismatched'].forEach(reason=>{
        const f=slicedRewardFixture();
        f.wire.respond(1,f.finish());
        const reply = reason==='rejected' ? Object.assign(f.pending(0,'commit_pending'),{success:true}) : f.finish();
        if (reason==='foreign') reply.rootOperationId='another.root';
        if (reason==='lost') reply.clientSynthetic=true;
        if (reason==='mismatched') reply.result.appliedEntryIds[0]='alien';
        f.wire.respond(2,reply);
        assert.strictEqual(f.model.debugState().phase,'reconcile_required');
        assert.strictEqual(f.timers.size,0);
        assert.deepStrictEqual(f.settled,[true]);
        assert(f.model.query());
        f.wire.respond(3,f.finish());
        f.wire.respond(4,f.finish());
        assert.strictEqual(f.model.debugState().phase,'active');
        assert.strictEqual(f.wire.calls.filter(c=>c.cmd==='claimBatch').length,1);
    });
});

test('detaching a reward ACK timer stops further requests',()=>{
    const f=slicedRewardFixture();
    f.wire.respond(1,f.finish()); f.wire.respond(2,Object.assign(f.pending(0),{success:true}));
    const late=[...f.timers.values()][0];
    f.model.forceDetach();
    assert.strictEqual(f.timers.size,0);
    late.fn();
    assert.strictEqual(f.wire.calls.length,3);
});

test('loot diagnostic envelope is a fixed bounded scalar shape', () => {
    const message=LootRuntime.createDiagnosticMessage({
        domain:'loot',event:'report_assets',outcome:'timeout',
        panelInstanceId:identity.panelInstanceId,
        chestSessionId:identity.chestSessionId,
        lootContainerId:identity.lootContainerId,
        containerEpoch:identity.containerEpoch,generation:3,
        source:'stage_settlement',report:'run.135462.1',error:'',
        requested:4,loaded:2,errors:1,timeouts:1,fallbacks:0,
        detail:'doll=1/2:1t,icon=2/2'});
    assert.deepStrictEqual(message,{
        type:'debug',scope:'loot',event:'report_assets',outcome:'timeout',
        cmd:'',callId:'',
        panelInstanceId:'panel.loot.test.1',chestSessionId:'chest.test.1',
        lootContainerId:'loot.test.1',containerEpoch:7,generation:3,
        source:'stage_settlement',report:'run.135462.1',error:'',
        kills:-1,flows:-1,requested:4,loaded:2,errors:1,timeouts:1,
        fallbacks:0,detail:'doll=1/2:1t,icon=2/2'});
});

test('loot diagnostic envelope rejects malformed identities and coerces unsafe fields', () => {
    const base={domain:'loot',event:'init_received',outcome:'received',generation:1,
        containerEpoch:7,panelInstanceId:'panel.loot.1'};
    assert.strictEqual(LootRuntime.createDiagnosticMessage(base).event,'init_received');
    [null,{},Object.assign({},base,{event:'not_an_event'}),
        Object.assign({},base,{cmd:'steal_items'}),
        Object.assign({},base,{callId:'loot call "injection"'}),
        Object.assign({},base,{generation:-1}),
        Object.assign({},base,{generation:1.5}),
        Object.assign({},base,{containerEpoch:-1}),
        Object.assign({},base,{containerEpoch:'7'})]
        .forEach(bad=>assert.strictEqual(LootRuntime.createDiagnosticMessage(bad),null));
    const coerced=LootRuntime.createDiagnosticMessage(Object.assign({},base,{
        panelInstanceId:'panel loot with spaces',error:'brand_new_error',
        source:'foreign_source',detail:'doll=2/2<script>注入</script>',
        requested:'many',report:'run with spaces'}));
    assert.strictEqual(coerced.panelInstanceId,'');
    assert.strictEqual(coerced.error,'other');
    assert.strictEqual(coerced.source,'');
    assert.strictEqual(coerced.requested,-1);
    assert.strictEqual(coerced.report,'');
    assert.strictEqual(coerced.detail,'doll=2/2script/script');
    const longDetail=LootRuntime.createDiagnosticMessage(Object.assign({},base,
        {detail:'x'.repeat(200)}));
    assert.strictEqual(longDetail.detail.length,96);
});

test('loot diagnostic outcomes derive from event and error when not explicit', () => {
    const base={domain:'loot',generation:0,containerEpoch:1,
        panelInstanceId:'panel.loot.1'};
    const outcomeOf=(event,error,outcome)=>LootRuntime.createDiagnosticMessage(
        Object.assign({},base,{event:event,cmd:'snapshot',
            callId:'loot.n.1.1',error:error||'',outcome:outcome||''})).outcome;
    assert.strictEqual(outcomeOf('request_issued'),'issued');
    assert.strictEqual(outcomeOf('response_accepted'),'accepted');
    assert.strictEqual(outcomeOf('response_accepted','target_full'),'host_error');
    assert.strictEqual(outcomeOf('client_timeout'),'client_timeout');
    assert.strictEqual(outcomeOf('response_shape_mismatch'),'shape_mismatch');
    assert.strictEqual(outcomeOf('report_adopted','','adopted'),'adopted');
    assert.strictEqual(outcomeOf('report_assets','','interrupted'),'interrupted');
});

test('loot diagnostic emitter bounds the wire and keeps local visibility', () => {
    const local=[],sent=[];
    const emit=LootRuntime.createDiagnosticEmitter({
        local:r=>local.push(r),send:m=>{sent.push(m);return true;},budget:4});
    const record=(event,cmd)=>({domain:'loot',event:event,cmd:cmd||'',
        callId:'loot.n.1.1',generation:1,containerEpoch:7,
        panelInstanceId:'panel.loot.1'});
    emit(record('request_issued','snapshot'));
    emit(record('request_issued','claim'));           // write noise stays local
    emit(record('response_accepted','snapshot'));
    emit(record('client_timeout','claim'));           // failures always forward
    emit(record('init_received'));
    emit(record('report_assets'));                    // budget exhausted -> drop
    emit({domain:'other',event:'init_received',generation:1,containerEpoch:1,
        panelInstanceId:'panel.loot.1'});
    assert.strictEqual(local.length,7);
    assert.strictEqual(sent.length,4);
    assert.deepStrictEqual(sent.map(m=>m.event),
        ['request_issued','response_accepted','client_timeout','init_received']);
    emit.reset();
    assert.strictEqual(emit.remaining(),4);
    emit(record('report_render'));
    assert.strictEqual(sent.length,5);
    const throwing=LootRuntime.createDiagnosticEmitter({
        send:()=>{throw new Error('offline');}});
    assert.strictEqual(throwing(record('init_received')),false);
});

test('loot request mux surfaces request lifecycle records for the snapshot', () => {
    const diagnostics=[],sent=[],router=new PanelRuntime.PanelResponseRouter();
    const runtime=new LootRuntime.RequestMux({identity,router,
        sessionNonce:'diag-test',send:m=>{sent.push(m);return true;},
        onDiagnostic:r=>diagnostics.push(r)});
    runtime.openSession();
    runtime.request('snapshot',{loot:{offset:0,limit:2}},function(){});
    runtime.request('claim',{operationId:'op.1'},{write:true},function(){});
    assert.deepStrictEqual(diagnostics.map(d=>d.event+':'+d.cmd),
        ['request_issued:snapshot','request_issued:claim']);
    router.handleResponse(Object.assign({
        type:'panel_resp',task:'loot_response',domain:'loot',panel:'loot',
        cmd:'snapshot',callId:sent[0].callId,
        panelInstanceId:identity.panelInstanceId,
        chestSessionId:identity.chestSessionId,
        lootContainerId:identity.lootContainerId,
        containerEpoch:identity.containerEpoch},active(1,[slot(0)])));
    const accepted=diagnostics.filter(d=>d.event==='response_accepted');
    assert.strictEqual(accepted.length,1);
    assert.strictEqual(accepted[0].cmd,'snapshot');
    assert.strictEqual(accepted[0].callId,sent[0].callId);
    runtime.destroy();
});

test('settlement report asset tracking summarizes outcomes and stays fail-soft', () => {
    const records=[];
    const view=new LootView.View({init:null,
        diagnostic:r=>records.push(r)});
    view._resetReportAssetTracking();
    const a=view._trackReportAsset('doll',null,'enemy.a');
    const b=view._trackReportAsset('portrait',null,'enemy.b');
    const c=view._trackReportAsset('icon',null,null);
    a('ok'); // pre-arm settle must not end the pass while siblings pend
    assert.strictEqual(records.length,0);
    view._armReportAssetDeadline();
    b('fallback'); c('timeout');
    assert.strictEqual(records.length,1);
    assert.strictEqual(records[0].event,'report_assets');
    assert.strictEqual(records[0].outcome,'timeout');
    assert.strictEqual(records[0].requested,3);
    assert.strictEqual(records[0].loaded,1);
    assert.strictEqual(records[0].fallbacks,1);
    assert.strictEqual(records[0].timeouts,1);
    assert.strictEqual(records[0].detail,'doll=1/1,portrait=0/1:1f,icon=0/1:1t');
    a('ok'); // idempotent: a second settle cannot recount
    assert.strictEqual(records.length,1);
    view.destroy();
});

test('report asset deadline counts pending ops as timeouts and superseded render emits interrupted', () => {
    const records=[];
    const view=new LootView.View({init:null,
        runtimeConfig:{reportAssetTimeoutMs:25},
        diagnostic:r=>records.push(r)});
    view._resetReportAssetTracking();
    view._trackReportAsset('doll',null,'enemy.a')('ok');
    view._trackReportAsset('portrait',null,'enemy.b');
    view._armReportAssetDeadline();
    assert.strictEqual(records.length,0);
    view._timeoutPendingReportAssets();
    assert.strictEqual(records.length,1);
    assert.strictEqual(records[0].outcome,'timeout');
    assert.strictEqual(records[0].loaded,1);
    assert.strictEqual(records[0].timeouts,1);

    // A second render pass superseding pending ops closes the old pass as interrupted.
    view._resetReportAssetTracking();
    view._trackReportAsset('doll',null,'enemy.a');
    view._resetReportAssetTracking();
    assert.strictEqual(records.length,2);
    assert.strictEqual(records[1].outcome,'interrupted');
    view.destroy();
});

test('report asset summary emits interrupted when the view dies mid-load', () => {
    const records=[];
    const view=new LootView.View({init:null,diagnostic:r=>records.push(r)});
    view._resetReportAssetTracking();
    view._trackReportAsset('icon',null,null);
    view.destroy();
    assert.strictEqual(records.length,1);
    assert.strictEqual(records[0].event,'report_assets');
    assert.strictEqual(records[0].outcome,'interrupted');
    assert.strictEqual(records[0].requested,1);
});


function battleTuple(keys) { return Object.fromEntries(keys.map(key=>[key,''])); }
function battleUnit(id) { return {key:'主角-男',displayName:'同名斗士',iconName:'',eliteLevel:0,count:1,
    doll:battleTuple(['face','hair','mask','head','body','leg','hand','foot','neck','gender']),
    individual:true,unitId:id,level:24,
    loadout:battleTuple(['head','body','leg','hand','foot','neck','primary','secondary1','secondary2','melee','grenade'])}; }
function battleReport() { return {v:2,runId:'run.battle.1',stageName:'人形战报',difficulty:'挑战',outcome:'victory',
    activeFrames:930,totalKills:2,omittedKillTypes:0,totalItemGains:0,totalItemLosses:0,
    omittedItemFlowTypes:0,rewardRollOmissions:0,kills:[battleUnit('unit.1'),battleUnit('unit.2')],itemFlows:[],
    omittedIndividualKills:0,totalAllyDowns:0,totalAllyLosses:0,heroDowns:0,omittedAllies:0,allies:[]}; }
test('confirmed report destination survives an overflow after all 96 visible flow types',()=>{
    const source=battleReport();
    source.rewardStashed=true;
    source.rewardDelivery={hasDirect:true,hasStash:true};
    source.itemFlows=Array.from({length:96},(_,i)=>({direction:'gain',kind:'item',
        itemKey:'物资'+i,displayName:'物资'+i,iconName:'',tier:'',source:'pickup',reason:'pickup',count:1}));
    source.totalItemGains=98;
    source.omittedItemFlowTypes=2;
    const report=LootView.normalizeSettlementReport(source);
    const view=new LootView.View({init:{sourceKind:'stage_settlement',report}});
    assert.strictEqual(view.rewardDelivery.label,'正常入账和暂存');
    assert.ok(view.rewardDelivery.organize.includes('暂存区'));
    source.rewardDelivery.hasStash=false;
    assert.strictEqual(report.rewardDelivery.hasStash,true);
    source.rewardDelivery.hasStash='false';
    assert.strictEqual(LootView.normalizeSettlementReport(source),null);
});

test('legacy reports require positive non-currency stash evidence and keep unknown destinations neutral',()=>{
    const source=battleReport();
    source.rewardStashed=true;
    source.itemFlows=[{direction:'gain',kind:'money',itemKey:'金币',displayName:'金币',
        iconName:'',tier:'',source:'stage_settlement',reason:'stage_reward_stashed',count:100}];
    source.totalItemGains=100;
    const destination=()=>new LootView.View({init:{sourceKind:'stage_settlement',
        report:LootView.normalizeSettlementReport(source)}}).rewardDelivery;
    assert.strictEqual(destination().label,'已入账');
    source.itemFlows[0].kind='material';
    assert.strictEqual(destination().label,'含暂存物资');
    source.rewardDelivery={hasDirect:false,hasStash:false};
    assert.strictEqual(destination().label,'无物品投送');
    source.rewardDelivery.hasStash=true;
    assert.strictEqual(destination().label,'暂存区');
    source.rewardDelivery={hasDirect:true,hasStash:false};
    assert.strictEqual(destination().label,'正常入账');
});

function battleAlly(id,status,hero) {const unit=battleUnit(id);delete unit.individual;delete unit.count;
    return Object.assign(unit,{status,downs:1,isHero:!!hero});}
function fixedBattleAlly(id,status) {return Object.assign(battleAlly(id,status||'dead'),{
    key:'enemy.tank',displayName:'支援坦克',iconName:'支援坦克',doll:null,loadout:null});}
test('fixed equipment templates keep fixed portraits and merge only allied display records',()=>{
    const keys=['敌人-终结者T800','敌人-二足型机器人','敌人-Codex黑仔'];
    const source=battleReport();
    source.kills=keys.map(key=>({key,displayName:key,iconName:key,eliteLevel:0,count:2,
        doll:null,individual:false,unitId:'',level:0,loadout:null}));
    source.totalKills=6;
    source.allies=keys.flatMap((key,index)=>[0,1].map(n=>Object.assign(
        fixedBattleAlly('fixed.'+index+'.'+n,'dead'),{key,iconName:key,displayName:'战宠'+n})));
    source.totalAllyDowns=6;source.totalAllyLosses=6;
    const report=LootView.normalizeSettlementReport(source);
    assert.ok(report);
    assert.deepStrictEqual(Array.from(report.kills,kill=>[kill.iconName,kill.doll,kill.individual,kill.count]),
        keys.map(key=>[key,null,false,2]));
    const records=LootView.projectAllyRecords(report.allies);
    assert.strictEqual(records.length,3);
    records.forEach((record,index)=>{
        assert.strictEqual(record.iconName,keys[index]);
        assert.strictEqual(record.doll,null);assert.strictEqual(record.individual,false);
        assert.strictEqual(record.count,2);assert.strictEqual(record.downs,2);
        assert.deepStrictEqual(Array.from(record.members,member=>member.displayName),['战宠0','战宠1']);
    });
    assert.strictEqual(report.allies.length,6);
    assert.strictEqual(report.totalAllyLosses,6);
});
test('v2 preserves same-name unit identities and deep frozen weapon summaries',()=>{
    const source=battleReport();source.kills[0].loadout.primary='旧枪';
    const result=LootView.normalizeSettlementReport(source);
    assert.ok(result);assert.strictEqual(result.kills.length,2);
    assert.notStrictEqual(result.kills[0].unitId,result.kills[1].unitId);
    source.kills[0].loadout.primary='新枪';assert.strictEqual(result.kills[0].loadout.primary,'旧枪');
});
test('v2 rejects duplicate identities and malformed equipment snapshots',()=>{
    const source=battleReport();source.kills[1].unitId='unit.1';
    assert.strictEqual(LootView.normalizeSettlementReport(source),null);
    source.kills[1].unitId='unit.2';delete source.kills[0].loadout.primary;
    assert.strictEqual(LootView.normalizeSettlementReport(source),null);
    source.kills[0].loadout.primary='x'.repeat(129);assert.strictEqual(LootView.normalizeSettlementReport(source),null);
});
test('v2 loss totals exclude revived friends and controlled hero',()=>{
    const source=battleReport();source.allies=[battleAlly('ally.1','dead'),battleAlly('ally.2','retreated'),
        battleAlly('ally.3','revived'),battleAlly('hero.1','dead',true)];
    source.totalAllyDowns=3;source.totalAllyLosses=2;source.heroDowns=1;
    const result=LootView.normalizeSettlementReport(source);assert.ok(result);
    assert.strictEqual(result.totalAllyLosses,2);assert.strictEqual(result.totalItemLosses,0);
    source.totalAllyLosses=3;assert.strictEqual(LootView.normalizeSettlementReport(source),null);
    source.totalAllyLosses=2;source.allies[1].status='dismissed';assert.strictEqual(LootView.normalizeSettlementReport(source),null);
});
test('v2 caps individual lists without synthesizing merged humanoids',()=>{
    const source=battleReport();source.kills=Array.from({length:128},(_,i)=>battleUnit('unit.'+i));
    source.totalKills=130;source.omittedIndividualKills=2;assert.ok(LootView.normalizeSettlementReport(source));
    source.kills.push(battleUnit('unit.128'));assert.strictEqual(LootView.normalizeSettlementReport(source),null);
});
test('old v1 reports keep their original shape and do not imply ally zero losses',()=>{
    const source=battleReport();source.v=1;
    ['omittedIndividualKills','totalAllyDowns','totalAllyLosses','heroDowns','omittedAllies','allies'].forEach(key=>delete source[key]);
    source.kills.forEach(unit=>['individual','unitId','level','loadout'].forEach(key=>delete unit[key]));
    const result=LootView.normalizeSettlementReport(source);assert.ok(result);
    assert.strictEqual(result.v,1);assert.strictEqual(result.allies,undefined);
    source.v=2;assert.strictEqual(LootView.normalizeSettlementReport(source),null);
});

test('ally projection combines fourteen fixed units and preserves two identical humanoids',()=>{
    const allies=Array.from({length:14},(_,i)=>fixedBattleAlly('tank.'+i));
    allies.push(battleAlly('human.1','dead'),battleAlly('human.2','dead'));
    const before=JSON.stringify(allies);
    allies.forEach(Object.freeze);Object.freeze(allies);
    const records=LootView.projectAllyRecords(allies);
    assert.strictEqual(records.length,3);
    assert.strictEqual(records[0].count,14);assert.strictEqual(records[0].downs,14);
    assert.strictEqual(records[0].individual,false);
    assert.strictEqual(records[1].individual,true);assert.strictEqual(records[2].individual,true);
    assert.notStrictEqual(records[1].unitId,records[2].unitId);
    assert.strictEqual(JSON.stringify(allies),before);
});

test('ally grouping separates final states and counts units independently of repeated downs',()=>{
    const allies=[fixedBattleAlly('dead.1'),fixedBattleAlly('revived.1','revived'),
        fixedBattleAlly('retreated.1','retreated'),fixedBattleAlly('dead.2')];
    allies[0].downs=3;allies[3].downs=2;
    const records=LootView.projectAllyRecords(allies);
    assert.strictEqual(JSON.stringify(records.map(r=>[r.status,r.count,r.downs])),
        JSON.stringify([['dead',2,5],['revived',1,1],['retreated',1,1]]));
    assert.strictEqual(records[0].members[1].unitId,'dead.2');
});

test('hero and every available dressup signal keep separate ally identities',()=>{
    const allies=[];
    for (const signal of ['isHero','doll','loadout','key']) {
        for (let i=0;i<2;i++) {
            const unit=fixedBattleAlly(signal+'.'+i);
            if (signal==='key') unit.key='主角-女';
            else if (signal==='isHero') unit.isHero=true;
            else unit[signal]=battleUnit('snapshot')[signal];
            allies.push(unit);
        }
    }
    const records=LootView.projectAllyRecords(allies);
    assert.strictEqual(records.length,8);
    assert.ok(records.every(r=>r.individual&&r.count===1));
});

test('different ally types portraits and elite marks cannot be combined',()=>{
    const allies=Array.from({length:5},(_,i)=>fixedBattleAlly('fixed.'+i));
    allies[1].key='enemy.other';allies[2].iconName='另一头像';allies[3].eliteLevel=1;
    const records=LootView.projectAllyRecords(allies);
    assert.strictEqual(records.length,4);assert.strictEqual(records[0].count,2);
});

test('fixed ally groups retain every original name level and down count for inspection',()=>{
    const first=fixedBattleAlly('named.1'),second=fixedBattleAlly('named.2');
    second.displayName='我的支援坦克';second.level=80;second.downs=3;
    const record=LootView.projectAllyRecords([first,second])[0];
    assert.strictEqual(record.count,2);assert.strictEqual(record.downs,4);
    assert.strictEqual(record.members[0],first);assert.strictEqual(record.members[1],second);
    assert.strictEqual(second.level,80);assert.strictEqual(second.downs,3);
});

test('display grouping does not count omitted ally records or rewrite frozen totals',()=>{
    const source=battleReport();source.allies=Array.from({length:64},(_,i)=>fixedBattleAlly('tank.'+i));
    source.totalAllyDowns=65;source.totalAllyLosses=65;source.omittedAllies=1;
    const report=LootView.normalizeSettlementReport(source);assert.ok(report);
    const before=JSON.stringify(report),records=LootView.projectAllyRecords(report.allies);
    assert.strictEqual(records.length,1);assert.strictEqual(records[0].count,64);
    assert.strictEqual(report.totalAllyLosses,65);assert.strictEqual(report.omittedAllies,1);
    assert.strictEqual(JSON.stringify(report),before);
    assert.strictEqual(LootView.projectAllyRecords([]).length,0);
});

test('report cash totals keep money K points and physical item kinds independent',()=>{
    const flows=[['gain','money','金币',1000],['loss','money','金币',200],['gain','kpoint','K点',30],
        ['loss','kpoint','K点',5],['gain','material','强化石',7],['gain','material','强化石',3],['loss','item','急救针',2]]
        .map(([direction,kind,itemKey,count])=>({direction,kind,itemKey,count}));
    const report={itemFlows:flows,omittedItemFlowTypes:0};const before=JSON.stringify(report);
    const summary=LootView.projectAssetSummary(report);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(summary)),{
        money:{gain:1000,loss:200},kpoint:{gain:30,loss:5},gainKinds:1,lossKinds:1,partial:false});
    assert.strictEqual(JSON.stringify(report),before);
});
test('omitted flows explicitly make cash and supply subtotals incomplete',()=>{
    const summary=LootView.projectAssetSummary({itemFlows:[],omittedItemFlowTypes:1});
    assert.strictEqual(summary.partial,true);assert.strictEqual(summary.money.gain,0);
});
test('report definition inspection is readonly revision-bound and disabled after detach',()=>{
    const wire=fakeTransport(),stageIdentity=Object.assign({},identity,{source:'stage_settlement'});
    const model=new LootState.Coordinator({identity:stageIdentity,capacity:2,request:wire.request});
    model.open();wire.respond(0,active(3,[slot(0),slot(1)]));
    const before=JSON.stringify(model.debugState());
    assert.strictEqual(model.reportTooltip({kind:'flow',index:0},()=>{}),true);
    assert.strictEqual(wire.calls[1].cmd,'reportTooltip');
    assert.strictEqual(wire.calls[1].fields.expectedAuthorityRevision,3);
    assert.notStrictEqual(wire.calls[1].options.write,true);
    assert.strictEqual(JSON.stringify(model.debugState()),before);
    model.forceDetach();assert.strictEqual(model.reportTooltip({kind:'flow',index:0},()=>{}),false);
});
test('map containers cannot request report definitions and losses tab restores without changing the report',()=>{
    const wire=fakeTransport(),model=new LootState.Coordinator({identity,capacity:2,request:wire.request});
    model.open();wire.respond(0,active(1,[slot(0),slot(1)]));
    assert.strictEqual(model.reportTooltip({kind:'material',name:'强化石'},()=>{}),false);
    assert.strictEqual(wire.calls.length,1);
    assert.ok(LootView.normalizeReportPresentation({scrollTop:0,density:'compact',rightTab:'losses',materialSearch:''}));
});

test('map chest nonempty normal close accepts user_stashed CONSUMED directly and via reconcile query', () => {
    const stashedTerminal = (revision, operationId) => ({
        success:true,error:'',authorityRevision:revision,lastAppliedOperationId:operationId,
        state:'CONSUMED',remainingCount:0,closeLease:'',snapshots:[],tooltip:null,materials:null,
        terminal:{kind:'CONSUMED',reason:'user_stashed',remainingCount:0}
    });
    let wire = fakeTransport(), model = new LootState.Coordinator({identity,capacity:1,request:wire.request});
    model.open(); wire.respond(0,active(1,[slot(0,'急救包','lease.med')]));
    assert(model.close(false));
    let op = wire.calls[1].fields.operationId;
    wire.respond(1,stashedTerminal(2,op));
    assert.strictEqual(model.debugState().phase,'terminal');
    assert.strictEqual(model.debugState().terminal.kind,'CONSUMED');
    assert.strictEqual(model.debugState().terminal.reason,'user_stashed');

    // Ack loss then reconcile query with user_stashed tombstone settles without replay
    wire = fakeTransport(); model = new LootState.Coordinator({identity,capacity:1,request:wire.request});
    model.open(); wire.respond(0,active(3,[slot(0,'急救包','lease.med')]));
    assert(model.close(false));
    op = wire.calls[1].fields.operationId;
    wire.respond(1,{success:false,error:'client_timeout',clientSynthetic:true,requiresReconcile:true});
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    model.query(); wire.respond(2,stashedTerminal(4,'other.op'));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
    model.query(); wire.respond(3,stashedTerminal(4,op));
    assert.strictEqual(model.debugState().phase,'terminal');
    assert.strictEqual(model.debugState().terminal.reason,'user_stashed');
    assert.strictEqual(wire.calls.filter(x=>x.cmd==='close').length,1);

    // Negative controls: stage_settlement rejects user_stashed; abandon=true rejects user_stashed
    const stageIdentity = Object.assign({},identity,{source:'stage_settlement'});
    wire = fakeTransport(); model = new LootState.Coordinator({identity:stageIdentity,capacity:1,request:wire.request});
    model.open(); wire.respond(0,active(1,[slot(0,'急救包','lease.med')]));
    assert(model.close(false));
    op = wire.calls[1].fields.operationId;
    wire.respond(1,stashedTerminal(2,op));
    assert.strictEqual(model.debugState().phase,'reconcile_required');

    wire = fakeTransport(); model = new LootState.Coordinator({identity,capacity:1,request:wire.request});
    model.open(); wire.respond(0,active(1,[slot(0,'急救包','lease.med')]));
    assert(model.close(true));
    op = wire.calls[1].fields.operationId;
    wire.respond(1,stashedTerminal(2,op));
    assert.strictEqual(model.debugState().phase,'reconcile_required');
});

test('settlementEnterAction restricts Enter to unambiguous single-path stage_settlement states', () => {
    assert.strictEqual(LootView.SETTLEMENT_ENTER_ARM_MS, 700);
    // Non-settlement panels (map_chest / reward_inbox) never opt into Enter shortcut
    assert.strictEqual(LootView.settlementEnterAction({
        isSettlement:false, isStashedReport:false, transitionPreview:false,
        state:{phase:'active', remainingCount:2}, claimAll:false, organizerActive:false, hasModal:false
    }), '');
    // Stashed report: preview and active both map to 'finish' unless hidden/pending/disconnected/modal
    assert.strictEqual(LootView.settlementEnterAction({
        isSettlement:true, isStashedReport:true, transitionPreview:true,
        previewState:{visible:true, pending:false, connected:true, rejected:false}
    }), 'finish');
    assert.strictEqual(LootView.settlementEnterAction({
        isSettlement:true, isStashedReport:true, transitionPreview:true,
        previewState:{visible:true, pending:false, connected:true, rejected:true}
    }), 'finish');
    assert.strictEqual(LootView.settlementEnterAction({
        isSettlement:true, isStashedReport:true, transitionPreview:true,
        previewState:{visible:false, pending:false, connected:true}
    }), '');
    assert.strictEqual(LootView.settlementEnterAction({
        isSettlement:true, isStashedReport:true, transitionPreview:true,
        previewState:{visible:true, pending:true, connected:true}
    }), '');
    assert.strictEqual(LootView.settlementEnterAction({
        isSettlement:true, isStashedReport:true, transitionPreview:true,
        previewState:{visible:true, pending:false, connected:false}
    }), '');
    assert.strictEqual(LootView.settlementEnterAction({
        isSettlement:true, isStashedReport:true, transitionPreview:false,
        state:{phase:'active', remainingCount:0}
    }), 'finish');
    // Unstashed settlement: normal pending rewards -> claim_all; zero remaining -> finish
    assert.strictEqual(LootView.settlementEnterAction({
        isSettlement:true, isStashedReport:false, transitionPreview:false,
        state:{phase:'active', remainingCount:3, blockReason:'', claimAllError:''}
    }), 'claim_all');
    assert.strictEqual(LootView.settlementEnterAction({
        isSettlement:true, isStashedReport:false, transitionPreview:false,
        state:{phase:'active', remainingCount:0, blockReason:'', claimAllError:''}
    }), 'finish');
    // Blocked / error states present multiple choices (organize / close-retain / abandon) -> Enter withdraws
    ['target_full','inventory_full','capacity_reached','cap_reached','stale_lease','stale_state'].forEach((reason) => {
        assert.strictEqual(LootView.settlementEnterAction({
            isSettlement:true, isStashedReport:false, transitionPreview:false,
            state:{phase:'active', remainingCount:2, blockReason:reason, claimAllError:''}
        }), '', 'blocked state ' + reason + ' must disable Enter');
    });
    assert.strictEqual(LootView.settlementEnterAction({
        isSettlement:true, isStashedReport:false, transitionPreview:false,
        state:{phase:'active', remainingCount:2, blockReason:'', claimAllError:'操作失败'}
    }), '');
    // reconcile_required blocks close/organizer/abandon -> reconcile is the sole safe readonly action
    assert.strictEqual(LootView.settlementEnterAction({
        isSettlement:true, isStashedReport:false, transitionPreview:false,
        state:{phase:'reconcile_required', remainingCount:2, pending:null}
    }), 'reconcile');
    assert.strictEqual(LootView.settlementEnterAction({
        isSettlement:true, isStashedReport:false, transitionPreview:false,
        state:{phase:'reconcile_required', remainingCount:2, pending:{kind:'query'}}
    }), '');
    // Busy, modal, organizer, claimAll, or non-active phases always suppress Enter
    ['opening','write_pending','terminal','suspended'].forEach((phase) => {
        assert.strictEqual(LootView.settlementEnterAction({
            isSettlement:true, isStashedReport:false, transitionPreview:false,
            state:{phase, remainingCount:1}
        }), '');
    });
    assert.strictEqual(LootView.settlementEnterAction({
        isSettlement:true, isStashedReport:false, transitionPreview:false,
        state:{phase:'active', remainingCount:2}, claimAll:true
    }), '');
    assert.strictEqual(LootView.settlementEnterAction({
        isSettlement:true, isStashedReport:false, transitionPreview:false,
        state:{phase:'active', remainingCount:2}, organizerActive:true
    }), '');
    assert.strictEqual(LootView.settlementEnterAction({
        isSettlement:true, isStashedReport:false, transitionPreview:false,
        state:{phase:'active', remainingCount:2}, hasModal:true
    }), '');
});

console.log('loot state ' + checks.length + '/' + checks.length + ' passed');
