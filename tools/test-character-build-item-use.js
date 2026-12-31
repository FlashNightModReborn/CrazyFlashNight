'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const PanelRuntime = require(
    '../launcher/web/modules/panel-runtime.js');
const ItemUse = require(
    '../launcher/web/modules/character-build/character-build-item-use.js');
const ItemUseChannel = require(
    '../launcher/web/modules/character-build/character-build-item-use-channel.js');
const CandidateChannel = require(
    '../launcher/web/modules/character-build/character-build-candidate-channel.js');
const CharacterBuildView = require(
    '../launcher/web/modules/character-build-view.js').CharacterBuildView;

let passed = 0;
function check(name, callback) {
    callback();
    passed++;
    process.stdout.write('PASS ' + name + '\n');
}

function candidate(command) {
    return {
        name:command === 'open' ? '福袋' : '加强抗生素药剂',
        useAction:{command:command,label:command === 'open' ? '打开' : '服用'},
        raw:{
            physicalSlot:4,
            item:{name:command === 'open' ? '福袋' : '加强抗生素药剂'},
            // Existing loadout source remains untouched and must not authorize use.
            source:{containerId:'背包',slot:4,expectedLease:'equip.lease'},
            useAction:{
                command:command,
                label:command === 'open' ? '打开' : '服用',
                source:{
                    physicalSlot:4,
                    slotLease:'use.lease.4',
                    itemName:command === 'open' ? '福袋' : '加强抗生素药剂',
                    backpackVersion:9
                }
            }
        }
    };
}

function harness() {
    const sent = [];
    const router = new PanelRuntime.PanelResponseRouter();
    const settled = [];
    const inbox = [];
    const cooldowns = [];
    const controller = new ItemUse.Controller({
        send:message => { sent.push(message); return true; },
        router:router,
        operationNonce:'test',
        setTimer:() => ({timer:true}),
        clearTimer:() => {},
        onSettled:(response, committed, pending) => settled.push({response,committed,pending}),
        onInbox:value => inbox.push(value),
        onCooldown:value => cooldowns.push(value)
    });
    assert.strictEqual(controller.bind('panel.workbench.1', 7), true);
    return {controller,router,sent,settled,inbox,cooldowns};
}

function cooldownLanes(activeLane) {
    return [0,1,2,3].map(lane => {
        const ready = lane !== activeLane;
        return {
            lane:lane,ready:ready,totalSteps:ready?0:90,
            currentStep:ready?0:30,progressPercent:ready?0:33,
            animationFrame:ready?1:34,remainingMs:ready?0:2000
        };
    });
}

function allCoolingLanes(readyLane) {
    return [0,1,2,3].map(lane => {
        const ready = lane === readyLane;
        return {
            lane:lane,ready:ready,totalSteps:ready?0:90,
            currentStep:ready?0:30,progressPercent:ready?0:33,
            animationFrame:ready?1:34,remainingMs:ready?0:2000
        };
    });
}

function respond(run, request, fields) {
    const response = Object.assign({
        type:'panel_resp', panel:'workbench', domain:'item_use',
        cmd:request.cmd, callId:request.callId,
        operationId:request.payload.operationId,sessionGeneration:request.payload.sessionGeneration,
        panelInstanceId:'panel.workbench.1'
    }, fields);
    assert.strictEqual(run.router.handleResponse(response), true);
}

function button() {
    return {
        hidden:false,
        disabled:false,
        textContent:'',
        attributes:{},
        setAttribute:function(name, value) { this.attributes[name] = String(value); },
        removeAttribute:function(name) { delete this.attributes[name]; }
    };
}

check('exact source comes only from the dedicated item-use capability', function() {
    assert.deepStrictEqual(ItemUse.exactSource(candidate('open')), {
        physicalSlot:4,
        slotLease:'use.lease.4',
        itemName:'福袋',
        backpackVersion:9
    });
    const invalid = candidate('open');
    delete invalid.raw.useAction.source;
    assert.strictEqual(ItemUse.exactSource(invalid), null);
});

check('open sends the exact workbench item_use envelope and settles once', function() {
    const run = harness();
    run.controller._acceptInbox({success:true,rewardReady:false,rewardAuthority:null,
        inboxSummary:{v:2,storeId:'stash.test',authorityRevision:4,remainingCount:0}});
    assert(run.controller.invoke(candidate('open')));
    assert.strictEqual(run.sent.length, 1);
    const request = run.sent[0];
    assert.deepStrictEqual({
        type:request.type,panel:request.panel,domain:request.domain,cmd:request.cmd,
        panelInstanceId:request.panelInstanceId
    }, {
        type:'panel',panel:'workbench',domain:'item_use',cmd:'stashOpen',
        panelInstanceId:'panel.workbench.1'
    });
    assert.deepStrictEqual(request.payload.source, {
        physicalSlot:4,slotLease:'use.lease.4',itemName:'福袋',backpackVersion:9
    });
    assert.strictEqual(request.payload.sessionGeneration, 7);
    assert.strictEqual(request.payload.v, 2);
    assert.strictEqual(request.payload.expectedRevision, 4);
    respond(run, request, {
        success:true, command:'stashOpen', operationId:request.payload.operationId,
        data:{success:true,kind:'open',rewardReady:true,consumed:1,remaining:0}
    });
    assert.strictEqual(run.settled.length, 1);
    assert.strictEqual(run.settled[0].committed, true);
    assert.strictEqual(run.controller.debugState().state, 'idle');
});

check('unknown write issues only a same-operation query and never replays consume', function() {
    const run = harness();
    run.controller.invoke(candidate('consume'));
    const write = run.sent[0];
    respond(run, write, {
        success:false,error:'reconcile_required',requiresReconcile:true,
        command:'consume',operationId:write.payload.operationId
    });
    assert.strictEqual(run.sent.length, 2);
    const query = run.sent[1];
    assert.strictEqual(query.cmd, 'query');
    assert.strictEqual(query.payload.operationId, write.payload.operationId);
    assert.strictEqual(run.sent.filter(message => message.cmd === 'consume').length, 1);
    respond(run, query, {
        success:true,found:true,command:'query',operationId:write.payload.operationId,
        receipt:{kind:'consume',status:'committed',consumed:1,remaining:2,selectedLane:3},
        inboxSummary:{v:1,batchCount:0,remainingCount:0,capacity:64,authorityRevision:0}
    });
    assert.strictEqual(run.settled.length, 1);
    assert.strictEqual(run.settled[0].committed, true);
    assert.strictEqual(run.settled[0].pending.command, 'consume');
});

check('definitive query not-found returns idle without replay', function() {
    const run = harness();
    run.controller._acceptInbox({success:true,rewardReady:false,rewardAuthority:null,
        inboxSummary:{v:2,storeId:'stash.test',authorityRevision:4,remainingCount:0}});
    run.controller.invoke(candidate('open'));
    const write = run.sent[0];
    respond(run, write, {
        success:false,error:'client_timeout',requiresReconcile:true,
        command:'open',operationId:write.payload.operationId
    });
    const query = run.sent[1];
    respond(run, query, {
        success:true,command:'stashQuery',operationId:write.payload.operationId,
        data:{success:true,state:'not_committed'}
    });
    assert.strictEqual(run.settled[0].committed, false);
    assert.strictEqual(run.settled[0].response.error, 'not_committed');
    assert.strictEqual(run.sent.filter(message => message.cmd === 'stashOpen').length, 1);
    assert.strictEqual(run.controller.debugState().state, 'idle');
});

check('stash uncertainty keeps one write and stock identity until a definitive query', function() {
    const run = harness();
    const results = [];
    const fields = {storeId:'stash.saved', expectedRevision:12,
        entries:[{entryId:'stash.saved.e1', revision:3, quantity:2}]};
    run.controller.invokeStash('stashTake', fields, (value, committed) => results.push({value, committed}));
    const write = run.sent[0];
    respond(run, write, {success:false,error:'client_timeout',requiresReconcile:true});
    const query = run.sent[1];
    assert.strictEqual(query.cmd, 'stashQuery');
    assert.strictEqual(query.payload.v, 2);
    assert.strictEqual(query.payload.operationId, write.payload.operationId);
    assert.strictEqual(query.payload.storeId, fields.storeId);
    assert.strictEqual(query.payload.expectedRevision, fields.expectedRevision);
    respond(run, query, {success:true,data:{state:'pending'}});
    assert.strictEqual(run.controller.debugState().state, 'needs_reconcile');
    assert.strictEqual(run.controller.invokeStash('stashTake', fields), null);
    let page;
    run.controller.requestStashPage(32, value => { page = value; });
    respond(run, run.sent[2], {success:true,data:{offset:32,entries:[]}});
    assert.strictEqual(page.offset, 32);
    assert.strictEqual(run.controller.debugState().state, 'needs_reconcile');
    run.controller.reconcile();
    const retry = run.sent[3];
    assert.strictEqual(retry.payload.operationId, write.payload.operationId);
    respond(run, retry, {success:true,data:{success:true,state:'committed',result:{success:true,taken:2}}});
    assert.deepStrictEqual(results, [{value:{success:true,taken:2},committed:true}]);
    assert.strictEqual(run.sent.filter(message => message.cmd === 'stashTake').length, 1);
    assert.strictEqual(run.settled.length, 0);
    assert.strictEqual(run.controller.debugState().state, 'idle');
});

check('pending stash polls query by tuple and ignores stale, mismatched or malformed proof', function() {
    const run = harness();
    const timers = [];
    run.controller._setTimer = fn => { timers.push(fn); return timers.length; };
    const fields = {storeId:'stash.saved',expectedRevision:7,entries:[{entryId:'stash.saved.e1',revision:1,quantity:1}]};
    run.controller.invokeStash('stashTake',fields);
    const write = run.sent[0];
    respond(run, write, {success:false,error:'commit_pending',requiresReconcile:true});
    const pending = run.sent[1];
    respond(run, pending, {success:false,error:'commit_pending',requiresReconcile:true});
    assert.strictEqual(timers.length, 1);
    timers.shift()();
    let query = run.sent.at(-1);
    assert.deepStrictEqual(query.payload, pending.payload);
    respond(run, query, {success:true,operationId:'other',data:{success:true,state:'not_committed'}});
    assert.strictEqual(run.controller.invokeStash('stashTake',fields), null);
    timers.shift()();
    query = run.sent.at(-1);
    respond(run, query, {success:true,data:{success:true,state:'committed'}});
    timers.shift()();
    query = run.sent.at(-1);
    respond(run, query, {success:true,data:{success:true,state:'stale'}});
    assert.strictEqual(run.controller.debugState().state, 'needs_reconcile');
    assert.strictEqual(run.settled.length, 0);
    assert.strictEqual(timers.length, 0);
    run.controller.reconcile();
    respond(run,run.sent.at(-1),{success:true,data:{success:true,state:'committed',result:{success:true,taken:1}}});
    assert.strictEqual(run.settled.length, 1);
    assert.strictEqual(run.sent.filter(m=>m.cmd==='stashTake').length, 1);
    assert.strictEqual(run.controller.debugState().state, 'idle');
});

check('close cancels the old query timer and a new binding reads only the Host recovery tuple', function() {
    const run = harness(), cancelled = [];
    let late;
    run.controller._setTimer = fn => { late = fn; return 7001; };
    run.controller._clearTimer = id => cancelled.push(id);
    run.controller.invokeStash('stashChoose', {storeId:'stash.saved',expectedRevision:7,offerId:'offer.1',optionId:'abc'});
    const write = run.sent[0];
    respond(run, write, {success:false,error:'commit_pending',requiresReconcile:true});
    respond(run,run.sent[1],{success:false,error:'disconnected'});
    run.controller.close();
    assert.deepStrictEqual(cancelled,[7001]);
    run.controller.bind('panel.workbench.1',8);
    late();
    assert.strictEqual(run.sent.length, 2);
    run.controller.refreshInbox();
    const recovery = {command:'stashChoose',operationId:write.payload.operationId,storeId:'stash.saved',expectedRevision:7};
    respond(run,run.sent[2],{success:true,rewardReady:false,rewardAuthority:null,recovery,
        inboxSummary:{v:2,storeId:'stash.saved',authorityRevision:7,remainingCount:2}});
    const query = run.sent[3];
    assert.strictEqual(query.cmd,'stashQuery');
    assert.strictEqual(query.payload.operationId,write.payload.operationId);
    assert.strictEqual(query.payload.sessionGeneration,8);
    assert.strictEqual(query.payload.expectedRevision,7);
    assert.strictEqual(query.payload.offerId,undefined);
    assert.strictEqual(run.controller.debugState().state, 'query_pending');
    respond(run,query,{success:true,data:{success:true,state:'not_committed'}});
    assert.strictEqual(run.settled.length,1);
    assert.strictEqual(run.settled[0].pending.recovered,true);
    assert.strictEqual(run.settled[0].committed,false);
    assert.strictEqual(run.sent.filter(m=>m.cmd==='stashChoose').length,1);
});

check('pending stash query budget leaves the original operation manually recoverable', function() {
    const run = harness(), timers = [];
    run.controller._setTimer = fn => { timers.push(fn); return fn; };
    run.controller.invokeStash('stashMigrate', {storeId:'', expectedRevision:0});
    const write = run.sent[0];
    respond(run, write, {success:false,error:'commit_pending'});
    for (let i = 0; i < 9; i++) {
        const current = run.sent.at(-1);
        assert.strictEqual(current.cmd,'stashQuery');
        assert.strictEqual(current.payload.operationId,write.payload.operationId);
        respond(run,current,{success:false,error:'commit_pending'});
        if (timers.length) timers.shift()();
    }
    assert.strictEqual(timers.length,0);
    assert.strictEqual(run.controller.debugState().state,'needs_reconcile');
    assert.strictEqual(run.settled.length,0);
    run.controller.reconcile();
    respond(run,run.sent.at(-1),{success:true,data:{success:true,state:'not_committed'}});
    assert.strictEqual(run.controller.debugState().state,'idle');
    assert.strictEqual(run.sent.filter(m=>m.cmd==='stashMigrate').length,1);
});


check('inboxSnapshot caches a summary without taking reward authority', function() {
    const run = harness();
    run.controller.refreshInbox();
    const request = run.sent[0];
    assert.strictEqual(request.cmd, 'inboxSnapshot');
    respond(run, request, {
        success:true,command:'inboxSnapshot',
        rewardReady:true,
        inboxSummary:{v:1,batchCount:2,remainingCount:5,capacity:64,authorityRevision:4},
        rewardAuthority:null
    });
    assert.strictEqual(run.inbox.length, 1);
    assert.strictEqual(run.inbox[0].authority, null);
    assert.strictEqual(run.controller.debugState().inboxRemaining, 5);
});

check('empty or temporarily unavailable inbox keeps its summary without authority', function() {
    const run = harness();
    run.controller.refreshInbox();
    let request = run.sent[0];
    respond(run, request, {
        success:true,command:'inboxSnapshot',rewardReady:false,
        inboxSummary:{v:1,batchCount:0,remainingCount:0,capacity:64,authorityRevision:0},
        rewardAuthority:null
    });
    assert.strictEqual(run.inbox.length, 1);
    assert.strictEqual(run.inbox[0].authority, null);
    assert.strictEqual(run.controller.debugState().inboxRemaining, 0);

    run.controller.refreshInbox();
    request = run.sent[1];
    respond(run, request, {
        success:true,command:'inboxSnapshot',rewardReady:true,
        inboxSummary:{v:1,batchCount:1,remainingCount:3,capacity:64,authorityRevision:2},
        rewardAuthority:null
    });
    assert.strictEqual(run.inbox.length, 2);
    assert.strictEqual(run.inbox[1].authority, null);
    assert.strictEqual(run.controller.debugState().inboxRemaining, 3);
});

check('cooldownSnapshot accepts exactly four ordered read-only lanes', function() {
    const run = harness();
    run.controller.refreshCooldowns();
    const request = run.sent[0];
    assert.strictEqual(request.cmd, 'cooldownSnapshot');
    respond(run, request, {
        success:true,command:'cooldownSnapshot',cooldownLanes:cooldownLanes(2)
    });
    assert.strictEqual(run.cooldowns.length, 1);
    assert.strictEqual(run.cooldowns[0][2].remainingMs, 2000);
    assert.strictEqual(run.controller.debugState().cooldownActive, true);

    const malformed = cooldownLanes(1);
    malformed[3].lane = 2;
    assert.strictEqual(ItemUse.normalizeCooldownLanes(malformed), null);
    malformed[3].lane = 3;
    malformed[1].animationFrame = 99;
    assert.strictEqual(ItemUse.normalizeCooldownLanes(malformed), null);
});

check('cooldown shade overlays both physical slots of the selected shared lane', function() {
    function slotNode(lane) {
        return {
            attributes:{
                'data-drug-lane':String(lane),
                'aria-label':'药剂槽，冷却就绪'
            },
            style:{values:{},setProperty:function(key,value) {
                this.values[key]=String(value);
            }},
            setAttribute:function(key,value){this.attributes[key]=String(value);},
            getAttribute:function(key){return this.attributes[key] || null;}
        };
    }
    const nodes=[0,1,2,3,0,1,2,3].map(slotNode);
    function Controller() {}
    ItemUseChannel.install(Controller.prototype);
    const controller=new Controller();
    controller._view={root:{querySelectorAll:function(){return nodes;}}};
    const rows=cooldownLanes(2);
    rows.forEach(row=>{row.keyLabel=String(7+row.lane);});
    controller._itemUseCooldownChanged(rows);
    assert.strictEqual(controller._noteItemUseCooldownLane(2),true);
    controller._itemUseCooldownChanged(rows);
    assert.strictEqual(nodes[2].attributes['data-drug-state'],'cooling');
    assert.strictEqual(nodes[6].attributes['data-drug-state'],'cooling');
    assert.strictEqual(nodes[2].attributes['data-recent'],'true');
    assert.strictEqual(nodes[6].attributes['data-recent'],'true');
    assert.strictEqual(nodes[2].style.values['--drug-cooldown-progress'],'33%');
    assert.strictEqual(nodes[6].style.values['--drug-cooldown-progress'],'33%');
    assert.match(nodes[2].attributes['aria-label'],/冷却中，已完成 33%$/);
    assert.strictEqual(nodes[0].attributes['data-drug-ready'],'true');
});

check('cooldown feedback stays inside drug tiles without adding a layout row', function() {
    const root = path.resolve(__dirname, '..');
    const template = fs.readFileSync(path.join(root,
        'launcher/web/modules/character-build/character-build-template.js'), 'utf8');
    const css = fs.readFileSync(path.join(root,
        'launcher/web/css/workbench/loadout-picker.css'), 'utf8');
    assert.doesNotMatch(template, /character-build-cooldown-strip/);
    assert.doesNotMatch(css, /character-build-cooldown-strip/);
});

check('first ready lane refreshes a cooldown-blocked overview exactly once', function() {
    function Controller() {}
    ItemUseChannel.install(Controller.prototype);
    const controller = new Controller();
    const blocked = candidate('consume');
    blocked.raw.useBlockedReason = 'no_available_lane';
    blocked.useBlockedReason = '四条药剂通道当前都不能承接。';
    let refreshes = 0;
    controller._session = {getState:function() { return 'idle'; }};
    controller._itemUse = {debugState:function() { return {state:'idle'}; }};
    controller._selectedCandidate = blocked;
    controller._candidateCache = {stale:true};
    controller._view = {
        root:{querySelectorAll:function() { return []; }},
        debugState:function() {
            return {candidateScope:'backpack',selectedSlotKey:''};
        },
        getCandidates:function() { return [blocked]; },
        captureItemUseFocus:function() { return 'action'; },
        showBackpackOverview:function() { refreshes++; return true; }
    };
    assert.strictEqual(controller._itemUseCooldownChanged(
        allCoolingLanes(-1)), true);
    assert.strictEqual(refreshes, 0);
    assert.strictEqual(controller._itemUseCooldownChanged(
        allCoolingLanes(1)), true);
    assert.strictEqual(refreshes, 1);
    assert.strictEqual(controller._candidateCache, null);
    assert.strictEqual(controller._itemUseResumeSelection.physicalSlot, 4);
    assert.strictEqual(controller._itemUseResumeSelection.itemName,
        '加强抗生素药剂');
    assert.strictEqual(controller._itemUseResumeSelection.focusMode, 'action');
    controller._itemUseCooldownChanged(allCoolingLanes(2));
    assert.strictEqual(refreshes, 1);
});

check('busy user slot clicks are ignored without wrapping programmatic slot selection', function() {
    const selections = [];
    const view = {
        _interactionState:'write_pending',
        _selectSlot:function(key, reason) {
            selections.push({key:key,reason:reason});
            return true;
        }
    };
    assert.strictEqual(
        CharacterBuildView.prototype._selectUserSlot.call(view, 'drug:drug1', 'click'),
        false);
    assert.deepStrictEqual(selections, []);
    // Session restore and other programmatic callers continue to use _selectSlot directly.
    assert.strictEqual(view._selectSlot('drug:drug1', 'restore'), true);
    assert.strictEqual(selections.length, 1);
    view._interactionState = 'idle';
    assert.strictEqual(
        CharacterBuildView.prototype._selectUserSlot.call(view, 'drug:drug2', 'click'),
        true);
    assert.deepStrictEqual(selections[1], {key:'drug:drug2',reason:'click'});
});

check('item-use button names write and query progress for the selected action', function() {
    const use = button();
    const inbox = button();
    const view = {
        _useButton:use,
        _inboxButton:inbox,
        _selectedUseCandidate:{
            name:'加强抗生素药剂',
            useAction:{command:'consume',label:'服用'}
        },
        _itemUseState:'write_pending',
        _interactionState:'write_pending',
        _inboxSummary:null,
        root:{querySelector:function() { return null; }}
    };
    CharacterBuildView.prototype._syncItemUseActions.call(view);
    assert.strictEqual(use.textContent, '正在服用…');
    assert.strictEqual(use.disabled, true);
    assert.match(use.attributes['aria-label'], /^正在服用/);
    view._itemUseState = 'query_pending';
    CharacterBuildView.prototype._syncItemUseActions.call(view);
    assert.strictEqual(use.textContent, '正在确认服用…');
    view._selectedUseCandidate = {
        name:'福袋',
        useAction:{command:'open',label:'打开'}
    };
    view._itemUseState = 'write_pending';
    CharacterBuildView.prototype._syncItemUseActions.call(view);
    assert.strictEqual(use.textContent, '正在打开…');
});

check('inline success survives the automatic candidate refresh until the next user slot action', function() {
    const notice = {
        textContent:'',
        attributes:{},
        setAttribute:function(name, value) { this.attributes[name] = String(value); }
    };
    const selections = [];
    const view = Object.assign(Object.create(CharacterBuildView.prototype), {
        _destroyed:false,
        _notice:notice,
        _itemUseResultNotice:'',
        _interactionState:'idle',
        _confirmTimer:null,
        _selectSlot:function(key) { selections.push(key); return true; }
    });
    assert.strictEqual(CharacterBuildView.prototype.showItemUseResult.call(
        view, '已服用「加强抗生素药剂」。'), true);
    CharacterBuildView.prototype._showBrowsingNotice.call(view, '候选与数量已同步。');
    assert.strictEqual(notice.textContent, '已服用「加强抗生素药剂」。');
    assert.strictEqual(notice.attributes['data-notice-kind'], 'success');
    assert.strictEqual(CharacterBuildView.prototype._selectUserSlot.call(
        view, 'drug:drug1', 'click'), true);
    CharacterBuildView.prototype._showBrowsingNotice.call(view, '正在读取槽位。');
    assert.strictEqual(notice.textContent, '正在读取槽位。');
    assert.strictEqual(notice.attributes['data-notice-kind'], 'browsing');
    assert.deepStrictEqual(selections, ['drug:drug1']);
});

check('committed consume publishes an inline result after refreshed snapshot', function() {
    const order = [];
    const toasts = [];
    const controller = {
        _ports:{toast:function(message) { toasts.push(message); }},
        _session:{refreshSnapshot:function(callback) {
            order.push('refresh');
            callback({payload:{version:10}}, true);
            return 'snapshot.1';
        }},
        _view:{
            setInboxSummary:function() { return true; },
            showItemUseResult:function(message) {
                order.push('notice:' + message);
                return true;
            }
        },
        _applySnapshot:function() { order.push('snapshot'); },
        _candidateCache:{old:true},
        _rewardAuthority:null,
        _itemUseInboxChanged:function() {}
    };
    ItemUseChannel.install(controller);
    controller._itemUseSettled({
        success:true,selectedLane:2,remaining:4
    }, true, {
        command:'consume',candidate:{name:'加强抗生素药剂'}
    });
    assert.deepStrictEqual(order, [
        'refresh',
        'snapshot',
        'notice:已服用「加强抗生素药剂」；通道 3 进入冷却（背包剩余 4）。'
    ]);
    assert.deepStrictEqual(toasts, [
        '已服用「加强抗生素药剂」；通道 3 进入冷却（背包剩余 4）。'
    ]);
    assert.strictEqual(controller._candidateCache, null);
});

check('committed open reports the saved rewards and stays on the current page', function() {
    const order = [];
    const controller = {
        _ports:{},
        _session:{refreshSnapshot:function(callback) {
            callback({payload:{}}, true);
            return 'snapshot.2';
        }},
        _view:{
            setInboxSummary:function() { return true; },
            showItemUseResult:function(message) {
                order.push('notice:' + message);
                return true;
            }
        },
        _applySnapshot:function() { order.push('snapshot'); },
        _candidateCache:null,
        _rewardAuthority:null,
        _itemUseInboxChanged:function() {}
    };
    ItemUseChannel.install(controller);
    controller._openRewardInbox = function() { order.push('inbox'); return true; };
    controller._itemUseSettled({
        success:true,rewardReady:true,
        inboxSummary:{remainingCount:3}
    }, true, {
        command:'open',candidate:{name:'福袋'}
    });
    assert.deepStrictEqual(order, [
        'snapshot',
        'notice:已打开「福袋」；物资优先入包，溢出部分留在暂存（当前 3 件）。'
    ]);
});

check('post-consume reselection adopts only the fresh same-slot lease', function() {
    function Controller() {}
    CandidateChannel.install(Controller.prototype);
    const controller = new Controller();
    const restored = [];
    controller._itemUseResumeSelection = {
        physicalSlot:4,
        itemName:'加强抗生素药剂',
        focusMode:'action',
        requestKey:'overview.2'
    };
    controller._view = {
        restoreItemUseCandidate:function(value, focusMode) {
            restored.push({value:value,focusMode:focusMode});
            return true;
        }
    };
    const fresh = candidate('consume');
    fresh.key = 'backpack:4:fresh.lease.4';
    fresh.physicalSlot = 4;
    fresh.raw.source.expectedLease = 'fresh.lease.4';
    fresh.raw.useAction.source.slotLease = 'fresh.use.lease.4';
    assert.strictEqual(controller._restoreItemUseCandidate(
        [fresh], 'overview.2'), true);
    assert.strictEqual(restored.length, 1);
    assert.strictEqual(restored[0].value.raw.useAction.source.slotLease,
        'fresh.use.lease.4');
    assert.strictEqual(restored[0].focusMode, 'action');
    assert.strictEqual(controller._itemUseResumeSelection, null);

    controller._itemUseResumeSelection = {
        physicalSlot:4,itemName:'加强抗生素药剂',
        focusMode:'candidate',requestKey:'overview.3'
    };
    const replaced = candidate('consume');
    replaced.raw.item.name = '另一种药剂';
    assert.strictEqual(controller._restoreItemUseCandidate(
        [replaced], 'overview.3'), false);
    assert.strictEqual(restored.length, 1);
    assert.strictEqual(controller._itemUseResumeSelection, null);
});

check('stash page preserves old payload and adds only an optional filter object', function() {
    const run = harness();
    run.controller.requestStashPage(32, () => {});
    const legacy = run.sent[0];
    assert.deepStrictEqual(Object.keys(legacy.payload).sort(), [
        'offset', 'panelInstanceId', 'sessionGeneration', 'v'
    ]);
    assert.strictEqual(legacy.payload.v, 2);
    respond(run, legacy, {success:true,
        data:{storeId:'stash.saved', revision:7, offset:32, total:40, entries:[]}});
    let page;
    run.controller.requestStashPage(0, value => { page = value; }, {major:'weapon'});
    const filtered = run.sent[1];
    assert.deepStrictEqual(filtered.payload.filterSpec, {major:'weapon'});
    assert.strictEqual('limit' in filtered.payload, false);
    respond(run, filtered, {success:true,
        data:{storeId:'stash.saved', revision:8, offset:0, total:3, entries:[]}});
    assert.strictEqual(page.revision, 8);
    for (const invalid of [null, 'weapon', []]) {
        assert.strictEqual(run.controller.requestStashPage(0, () => {}, invalid), null);
    }
    assert.strictEqual(run.sent.length, 2);
    run.controller.destroy();
});

check('targeted stash intent uses explicit page authority and reconciles the same operation', function() {
    const run = harness();
    const settled = [];
    run.controller.invokeStash('stashTake', {
        storeId:'stash.saved', expectedRevision:9,
        entries:[{entryId:'stash.saved.e1', revision:2, quantity:1}],
        target:{containerId:'背包', slot:4, expectedLease:'lease.4'}
    }, (value, committed) => settled.push({value, committed}));
    const write = run.sent[0];
    assert.strictEqual(write.cmd, 'stashTake');
    assert.deepStrictEqual(write.payload.target,
        {containerId:'背包', slot:4, expectedLease:'lease.4'});
    assert.strictEqual(write.payload.storeId, 'stash.saved');
    assert.strictEqual(write.payload.expectedRevision, 9);
    respond(run, write, {success:false,error:'client_timeout',requiresReconcile:true});
    const query = run.sent.find(message => message.cmd === 'stashQuery');
    assert.strictEqual(query.payload.operationId, write.payload.operationId);
    assert.strictEqual(query.payload.expectedRevision, 9);
    respond(run, query, {success:true,data:{success:true,state:'committed',result:{success:true,accepted:[],blocked:[]}}});
    assert.strictEqual(settled.length, 1);
    assert.strictEqual(settled[0].committed, true);
    assert.strictEqual(run.sent.filter(message => message.cmd === 'stashTake').length, 1);
    run.controller.destroy();
});

check('stash tooltip unwraps the production envelope for the shared rich renderer', function() {
    const run = harness(), Owned = require('../launcher/web/modules/inventory-workbench-owned-view.js');
    const info = {itemName:'普通hp药剂',displayname:'普通hp药剂',iconName:'hp',itemType:'药剂',
        introHTML:'普通hp药剂<br>HP+150',descHTML:'恢复体力，加速伤口愈合',document:{version:1}};
    const source = require('../launcher/web/modules/inventory-workbench-stash-source.js').create({itemUse:run.controller});
    source.refresh();
    respond(run, run.sent.at(-1), {success:true,data:{success:true,storeId:'stash.saved',revision:2,
        offset:0,total:1,entries:[{entryId:'stash.saved.e1',revision:2,quantity:12,
            item:{name:'普通hp药剂',displayName:'普通hp药剂',itemKind:'stack',quantity:12}}]}});
    let rich;
    source.tooltip(source.getSnapshot().slots[0], value => {
        assert.strictEqual(value.success, true);
        rich = Owned.richTooltip({}, value, {dynamicIconHtml:() => '',staticIconUrl:() => '',
            inferLayoutType:() => 'item',buildItemRichHtml:options => options});
    });
    const request = run.sent.at(-1);
    assert.strictEqual(request.cmd, 'stashTooltip');
    respond(run, request, {success:true,data:{success:true,tooltip:info}});
    assert.strictEqual(rich.introHTML, info.introHTML);
    assert.strictEqual(rich.descHTML, info.descHTML);
    assert.deepStrictEqual(rich.document, info.document);
    source.destroy();
    run.controller.destroy();
});

check('a closed item-use channel refuses stash reads and writes', function() {
    const run = harness();
    run.controller.close();
    assert.strictEqual(run.controller.requestStashPage(0, () => {}), null);
    assert.strictEqual(run.controller.invokeStash('stashTake', {
        storeId:'stash.saved', expectedRevision:9,
        entries:[{entryId:'stash.saved.e1', revision:2, quantity:1}]
    }, () => {}), null);
    assert.strictEqual(run.sent.length, 0);
    run.controller.destroy();
});

check('reward inbox now delegates to the facade storage-source port', function() {
    const opened = [];
    function Controller() {}
    ItemUseChannel.install(Controller.prototype);
    const controller = new Controller();
    controller._itemUse = {
        inbox:function() { return {summary:{recoveryRequired:false}, authority:null}; }
    };
    controller._ports = {
        openStorageSource:function(sourceId) { opened.push(sourceId); return true; }
    };
    assert.strictEqual(controller._openRewardInbox(), true);
    assert.deepStrictEqual(opened, ['stash']);
    const toasts = [];
    controller._ports = {toast:function(message) { toasts.push(message); }};
    assert.strictEqual(controller._openRewardInbox(), false);
    assert.deepStrictEqual(toasts, ['暂存入口尚未就绪，请重试。']);
});

check('player choice survives backpack projection and cannot bulk-open', function() {
    const Projection = require('../launcher/web/modules/character-build/character-build-projection.js');
    const Many = require('../launcher/web/modules/character-build/character-build-item-use-openmany-view.js');
    const row = candidate('openChoice').raw;
    row.quantity = 12;
    const projected = Projection.viewCandidates({target:{kind:'backpack'},candidates:[row]})[0];
    assert.strictEqual(projected.useAction.command, 'openChoice');
    assert.strictEqual(Many.quantity(projected, projected.useAction), 0);
    assert(projected.summary.includes('随机候选'));
});

check('player choice opening reuses the durable single-pack transaction', function() {
    const run = harness();
    run.controller._acceptInbox({success:true,rewardReady:false,rewardAuthority:null,
        inboxSummary:{v:2,storeId:'stash.test',authorityRevision:4,remainingCount:0}});
    assert(run.controller.invoke(candidate('openChoice')));
    const request = run.sent[0];
    assert.strictEqual(request.cmd, 'stashOpen');
    assert.strictEqual(request.payload.count, undefined);
    assert.strictEqual(run.controller.debugState().pending.choice, true);
    respond(run, request, {success:true,operationId:request.payload.operationId,
        data:{success:true,kind:'choiceOpen',offerId:'stash.test.choice.1',consumed:1,remaining:11}});
    assert.strictEqual(run.settled[0].response.offerId, 'stash.test.choice.1');
    assert.strictEqual(run.settled[0].committed, true);
});

check('reading choices is read-only and cannot unlock an unknown selection', function() {
    const run = harness();
    run.controller.invokeStash('stashChoose', {storeId:'stash.test',expectedRevision:4,
        offerId:'stash.test.choice.1',optionId:'campus.initial.1'});
    const write = run.sent[0];
    assert.deepStrictEqual(Object.keys(write.payload).sort(),
        ['v','panelInstanceId','sessionGeneration','operationId','storeId','expectedRevision','offerId','optionId'].sort());
    respond(run, write, {success:false,error:'reconcile_required',requiresReconcile:true,
        operationId:write.payload.operationId});
    const query = run.sent[1];
    assert.strictEqual(query.cmd, 'stashQuery');
    assert.strictEqual(query.payload.operationId, write.payload.operationId);
    let snapshot;
    run.controller.requestChoices(data => { snapshot = data; });
    const read = run.sent[2];
    assert.deepStrictEqual(read.payload, {v:2,panelInstanceId:'panel.workbench.1',sessionGeneration:7});
    respond(run, read, {success:true,data:{storeId:'stash.test',revision:4,offers:[],pendingOperationId:write.payload.operationId}});
    assert(snapshot);
    assert.strictEqual(run.controller.debugState().state, 'query_pending');
    assert.strictEqual(run.controller.invokeStash('stashChoose', {}), null);
    respond(run, query, {success:true,operationId:write.payload.operationId,data:{success:true,state:'committed',
        result:{success:true,kind:'choiceSelect',offerId:'stash.test.choice.1',optionId:'campus.initial.1',rewardReady:true}}});
    assert.strictEqual(run.controller.debugState().state, 'idle');
    assert.strictEqual(run.sent.filter(r => r.cmd === 'stashChoose').length, 1);
});

check('reveal summarize aggregates quantities and groups by grade', function() {
    const Reveal = require('../launcher/web/modules/character-build/character-build-item-use-reveal.js');
    const groups = Reveal.summarize([
        {itemName:'UZI', displayName:'UZI', quantity:1, level:7},
        {itemName:'UZI', displayName:'UZI', quantity:1, level:7},
        {itemName:'复活币', displayName:'复活币', quantity:1, level:0, grade:'medium'},
        {itemName:'普通手雷', displayName:'普通手雷', quantity:3, level:0}
    ], 'low');
    assert.deepStrictEqual(groups.map(g => g.grade), ['medium', 'low']);
    assert.strictEqual(groups[1].rows.length, 2);
    assert.strictEqual(groups[1].rows[0].quantity, 2);
    assert.strictEqual(groups[1].rows[1].quantity, 3);
    assert.strictEqual(groups[1].label, '低级');
    const unfallbacked = Reveal.summarize([{itemName:'普通手雷', quantity:3, level:0}]);
    assert.strictEqual(unfallbacked[0].grade, 'unknown');
    assert.strictEqual(unfallbacked[0].label, '');
});

check('reveal payload derivation honors the frozen protocol surfaces', function() {
    const Reveal = require('../launcher/web/modules/character-build/character-build-item-use-reveal.js');
    const snapshot = {offers:[{offerId:'o1', options:[
        {optionId:'p1', title:'闪现特训', grade:'high', kCost:300, items:[], skills:[]}]}]};
    const chosen = Reveal.fromSettlement(snapshot,
        {kind:'choiceSelect', offerId:'o1', optionId:'p1'}, {command:'stashChoose'}, null);
    assert.strictEqual(chosen.grade, 'high');
    assert.strictEqual(chosen.kCost, 300);
    const pack = Reveal.fromSettlement(null,
        {kind:'openMany', consumed:8, packages:[{entryCount:2},{entryCount:3}]},
        {command:'openMany', candidate:{name:'福袋'}}, {remainingCount:5});
    assert.strictEqual(pack.count, 8);
    assert.strictEqual(pack.packages.length, 2);
    assert.strictEqual(pack.inboxRemaining, 5);
    assert.strictEqual(pack.packMode, '');
    const fixedPack = Reveal.fromSettlement(null,
        {kind:'open', consumed:1, packages:[{entryCount:3}]},
        {command:'open', candidate:{name:'书中弹药补给包',
            useAction:{command:'open', label:'打开', packMode:'fixed'}}}, null);
    assert.strictEqual(fixedPack.packMode, 'fixed');
    assert.strictEqual(Reveal.fromSettlement(null, {kind:'consume'}, {command:'consume'}, null), null);
    // 自选配给包开包（pending.command 规范化为 open 但回执是 choiceOpen）走候选页，不出揭晓层。
    assert.strictEqual(Reveal.fromSettlement(null, {kind:'choiceOpen', offerId:'o1'}, {command:'open'}, null), null);
    assert.strictEqual(Reveal.fromSettlement(snapshot,
        {kind:'choiceSelect', offerId:'o1', optionId:'missing'}, {command:'stashChoose'}, null), null);
});

check('choice reads reject superseded and retired callbacks and settle an unissued read', function() {
    const Choice = require('../launcher/web/modules/character-build/character-build-choice-rewards.js');
    const callbacks = [], applied = [];
    const view = {state:'idle', destroyed:false, document:{activeElement:null}, updateState:function() {},
        setSnapshot:function(data) { applied.push(data); }};
    const controller = {_choiceRewards:view, _itemUse:{requestChoices:function(callback) {
        callbacks.push(callback); return 'read.' + callbacks.length;
    }}};
    Choice.install(controller);
    controller._refreshChoiceRewards(null, false, true);
    controller._refreshChoiceRewards();
    callbacks[0]({offers:[], revision:1});
    assert.strictEqual(view.readPending, true);
    assert.deepStrictEqual(applied, []);
    const latest = {offers:[], revision:2};
    callbacks[1](latest);
    assert.deepStrictEqual(applied, [latest]);
    assert.strictEqual(view.readPending, false);
    assert.strictEqual(view.readFeedback, '');
    controller._refreshChoiceRewards(null, false, true);
    view.destroyed = true;
    callbacks[2]({offers:[], revision:3});
    assert.deepStrictEqual(applied, [latest]);
    view.destroyed = false;
    controller._itemUse.requestChoices = function() { return null; };
    controller._refreshChoiceRewards();
    assert.strictEqual(view.readPending, false);
    assert.deepStrictEqual(applied, [latest, null]);
});

check('committed settlements stay inline; the reveal layer is dormant pending the protocol extension', function() {
    const reveals = [];
    const controller = {
        _ports:{},
        _session:{refreshSnapshot:function(callback) {
            callback({payload:{}}, true);
            return 'snapshot.reveal';
        }},
        _view:{
            setInboxSummary:function() { return true; },
            showItemUseResult:function() { return true; }
        },
        _applySnapshot:function() {},
        _candidateCache:null,
        _rewardAuthority:null,
        _itemUseInboxChanged:function() {},
        _itemUse:{
            requestChoices:function() { return null; },
            debugState:function() { return {state:'idle', pending:null}; }
        },
        _choiceRewards:{snapshot:{offers:[{offerId:'o1', options:[
            {optionId:'p1', title:'初阶·冲锋穿透', grade:'low', kCost:0,
                items:[{itemName:'UZI', displayName:'UZI', quantity:2, level:7, icon:'UZI'},
                    {itemName:'普通手雷', displayName:'普通手雷', quantity:4, level:0}],
                skills:[]}
        ]}], kpoints:0}, updateState:function() {}, setSnapshot:function(data) { this.snapshot = data; }}
    };
    ItemUseChannel.install(controller);
    controller._showItemUseReveal = function(result) { reveals.push(result); return true; };
    controller._itemUseSettled({
        success:true, kind:'open', rewardReady:true, consumed:1, remaining:0,
        packages:[{ordinal:0, batchId:'op.p0', entryCount:2}],
        inboxSummary:{remainingCount:3}
    }, true, {
        command:'open', candidate:{name:'福袋'}
    });
    controller._itemUseSettled({
        success:true, kind:'openMany', rewardReady:true, consumed:4, requestedCount:4, remaining:0,
        packages:[{ordinal:0, batchId:'op2.p0', entryCount:2},{ordinal:1, batchId:'op2.p1', entryCount:2}]
    }, true, {
        command:'openMany', candidate:{name:'福袋'}
    });
    controller._itemUseSettled({
        success:true, kind:'choiceSelect', offerId:'o1', optionId:'p1', rewardReady:true
    }, true, {command:'stashChoose'});
    assert.strictEqual(reveals.length, 0);
    assert.strictEqual(controller._choiceRewards.grantedNote,
        '已领取「初阶·冲锋穿透」：UZI ×2、普通手雷 ×4。物品优先进入背包，装不下的进入暂存。');
});

check('inline result messages carry the granted content list', function() {
    const Reveal = require('../launcher/web/modules/character-build/character-build-item-use-reveal.js');
    // 内容物揭晓受协议冻结面阻塞：渲染器休眠待协议扩展，期间一切结算内联。
    assert.strictEqual(typeof Reveal.fromSettlement, 'function');
    assert.strictEqual(typeof Reveal.summarize, 'function');
    assert.strictEqual(typeof Reveal.formatGrantMessage, 'function');
    assert.strictEqual(Reveal.shouldReveal, undefined);
    assert.strictEqual(Reveal.formatGrantMessage(null), null);
    assert.strictEqual(Reveal.formatGrantMessage({title:'霸体入门', skills:[{skillKey:'霸体', level:2}]}),
        '已领取「霸体入门」：霸体 · 2级。技能已直接授予，主动技能请在技能页装备。');
    assert.strictEqual(Reveal.formatGrantMessage({title:'再战一次',
        items:[{itemName:'复活币', displayName:'复活币', quantity:1}]}),
        '已领取「再战一次」：复活币 ×1。物品优先进入背包，装不下的进入暂存。');

    const reveals = [];
    const controller = {
        _ports:{},
        _session:{refreshSnapshot:function(callback) { callback({payload:{}}, true); return 'snapshot.inline'; }},
        _view:{setInboxSummary:function() { return true; }, showItemUseResult:function() { return true; }},
        _applySnapshot:function() {},
        _candidateCache:null,
        _rewardAuthority:null,
        _itemUseInboxChanged:function() {},
        _itemUse:{requestChoices:function() { return null; },
            debugState:function() { return {state:'idle', pending:null}; }},
        _choiceRewards:{snapshot:{offers:[{offerId:'o2', options:[
            {optionId:'s1', title:'霸体入门', grade:'low', kCost:0, items:[],
                skills:[{skillKey:'霸体', level:2, currentLevel:0, description:'获得霸体。'}]}
        ]}], kpoints:0}, updateState:function() {}, setSnapshot:function(data) { this.snapshot = data; }}
    };
    ItemUseChannel.install(controller);
    controller._showItemUseReveal = function(result) { reveals.push(result); return true; };
    controller._itemUseSettled({
        success:true, kind:'choiceSelect', offerId:'o2', optionId:'s1', rewardReady:true
    }, true, {command:'stashChoose'});
    assert.strictEqual(reveals.length, 0);
    assert.strictEqual(controller._choiceRewards.grantedNote,
        '已领取「霸体入门」：霸体 · 2级。技能已直接授予，主动技能请在技能页装备。');
});

check('definitively rejected Type61 mod box refreshes authority before another close', function() {
    const toasts = [];
    let refreshes = 0, applied = 0, finishRefresh;
    const controller = {_ports:{toast:message=>toasts.push(message)},
        _candidateCache:{oldLease:true},
        _view:{},
        _applySnapshot:payload=>{assert.strictEqual(payload.revision,2);applied++;},
        _session:{refreshSnapshot:callback=>{refreshes++;finishRefresh=callback;return 'read.snapshot';}}};
    ItemUseChannel.install(controller);
    controller._itemUseSettled({success:false,error:'no_eligible_choices'},false,{command:'stashOpen'});
    assert.strictEqual(refreshes,1);
    assert.strictEqual(controller._candidateCache,null);
    assert.strictEqual(applied,0);
    finishRefresh({payload:{revision:2}},true);
    assert.strictEqual(applied,1);
    assert.strictEqual(toasts.length,1);
    assert(toasts[0].includes('箱子尚未消耗'));
});

process.stdout.write(
    'Character Build item use: ' + passed + '/' + passed + ' passed\n');
