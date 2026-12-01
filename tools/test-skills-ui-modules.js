#!/usr/bin/env node
'use strict';

const assert = require('assert');
const Library = require('../launcher/web/modules/skills-library.js');
const Trainer = require('../launcher/web/modules/skills-trainer.js');
const Loadout = require('../launcher/web/modules/skills-loadout.js');
const Interactions = require('../launcher/web/modules/skills-interactions.js');
const Presenter = require('../launcher/web/modules/skills-render.js');
const Diagnostics = require('../launcher/web/modules/skills-diagnostics.js');
const Runtime = require('../launcher/web/modules/skills-runtime.js');

let checks = 0;
function equal(actual, expected, message) {
    assert.deepStrictEqual(actual, expected, message);
    checks += 1;
}

const learned = [
    {skillKey:'旋风斩', type:'剑术主动', level:2, maxLevel:8, stateHealth:'ok', equippable:true,
        equippedSlots:[2], orderIndex:20},
    {skillKey:'铁布衫', type:'内功被动', level:1, maxLevel:5, stateHealth:'ok', passive:true,
        equippable:false, enabled:true, equippedSlots:[], orderIndex:10},
    {skillKey:'坏数据', type:'科技', level:1, maxLevel:1, stateHealth:'duplicate', writeBlocked:true,
        equippable:false, equippedSlots:[], orderIndex:30}
];
const trainerEntries = [
    {skillKey:'闪现', type:'超能力', currentLevel:0, maxLevel:10, stateHealth:'ok', equippable:true},
    {skillKey:'剑气', type:'剑术', currentLevel:10, maxLevel:10, stateHealth:'ok', equippable:true}
];
const snapshot = {
    learned,
    trainer:{entries:trainerEntries},
    loadout:[
        {slot:1, skillKey:'旋风斩', stateHealth:'ok', writeBlocked:false},
        {slot:2, skillKey:'', stateHealth:'ok', writeBlocked:false},
        {slot:3, skillKey:'遗留', stateHealth:'unknown', writeBlocked:false}
    ]
};

equal(Library.sourceEntries(snapshot, 'manage'), learned, 'manage source');
equal(Library.sourceEntries(snapshot, 'trainer'), trainerEntries, 'trainer source');
equal(Library.entryByKey(snapshot, 'manage', '铁布衫'), learned[1], 'lookup by opaque skill key');
equal(Library.visibleEntries(snapshot, 'manage', '', Library.emptyFilterPaths()).map(x => x.skillKey),
    ['铁布衫','旋风斩','坏数据'], 'authoritative order index');
equal(Library.visibleEntries(snapshot, 'manage', '剑术', Library.emptyFilterPaths()).map(x => x.skillKey),
    ['旋风斩'], 'query covers type');
equal(Library.visibleEntries(snapshot, 'manage', '', {form:['passive'],status:[],school:[]}).map(x => x.skillKey),
    ['铁布衫'], 'composable form facet');
equal(Library.visibleEntries(snapshot, 'trainer', '', {form:[],status:['unlearned'],school:[]}).map(x => x.skillKey),
    ['闪现'], 'trainer status facet');
equal(Library.filterDefinitions('trainer').map(x => x.label), ['形态','学习','流派'], 'view-specific labels');
const teacherPlayer = {level:20,skillPoints:10};
const teacherRows = [
    {...trainerEntries[0],skillKey:'解锁踩线',unlockLevel:20,unlockSP:10},
    {...trainerEntries[0],skillKey:'等级不足',unlockLevel:21,unlockSP:0},
    {...trainerEntries[0],skillKey:'技能点不足',unlockLevel:20,unlockSP:11},
    {...trainerEntries[0],skillKey:'升级踩线',currentLevel:1,unlockLevel:20,upgradeSP:10},
    {...trainerEntries[0],skillKey:'升级差点',currentLevel:1,unlockLevel:20,upgradeSP:11},
    {...trainerEntries[0],skillKey:'升级等级不足',currentLevel:1,unlockLevel:21,upgradeSP:0},
    {...trainerEntries[0],skillKey:'零点升级',currentLevel:1,unlockLevel:20,upgradeSP:0},
    trainerEntries[1],
    {...trainerEntries[0],skillKey:'损坏',stateHealth:'duplicate',writeBlocked:true}
];
const teacherSnapshot = {trainer:{entries:teacherRows},player:teacherPlayer};
function teacherVisible(status, player = teacherPlayer, query = '') {
    return Library.visibleEntries(teacherSnapshot, 'trainer', query, {status:[status]}, player).map(x => x.skillKey);
}
equal(teacherVisible('learnable'), ['解锁踩线'], 'current learning requires both level and unlock SP');
equal(teacherVisible('upgradable'), ['升级踩线', '零点升级'], 'current upgrade excludes maxed, blocked and locked rows');
equal(teacherVisible('upgradable', {level:20,skillPoints:0}), ['零点升级'], 'zero-cost upgrade survives SP change');
equal(teacherVisible('learnable', null), [], 'missing player facts cannot mark a row learnable');
equal(teacherVisible('upgradable', teacherPlayer, '升级踩线'), ['升级踩线'], 'availability composes with catalog search');
equal(teacherVisible('unlearned'), ['解锁踩线','等级不足','技能点不足'], 'legacy progression facet includes eligible rows');
const teacherStatus = Library.filterDefinitions('trainer', teacherPlayer).find(x => x.id === 'status');
equal(teacherStatus.classifier(teacherRows[0])[0].id, 'learnable', 'facet state uses the same player projection');
equal(teacherStatus.buildTree(teacherRows).children.find(x => x.id === 'upgradable').count, 2, 'count matches exact upgrade filter');
equal(teacherStatus.buildTree([]).children.map(x => [x.id, x.count]), [['learnable',0],['upgradable',0]],
    'eligibility options remain available at zero count');
equal(Library.reorderBlockReason(learned[0], 'source', {writesDisabled:false,easyMode:false}),
    'equipped_skill_locked', 'normal-mode equipped source lock');
equal(Library.reorderBlockReason(learned[0], 'source', {writesDisabled:false,easyMode:true}),
    '', 'easy-mode source can reorder');
equal(Library.reorderBlockReason(learned[0], 'target', {writesDisabled:false,easyMode:true}),
    'equipped_skill_locked', 'equipped target remains locked');
equal(Library.healthLabel(learned[2], 'manage'), '重复', 'duplicate health label');
equal(Library.compactStateLabel(learned[1], 'manage'), 'ON', 'compact passive state');
equal(Library.trainerState({skillKey:'大招',currentLevel:0,maxLevel:10,unlockLevel:30,unlockSP:10,stateHealth:'ok'},
    {level:20,skillPoints:100}),
    {id:'level_locked',label:'需 Lv.30',compactLabel:'需 Lv.30'}, 'trainer level-locked state');
equal(Library.trainerState({skillKey:'大招',currentLevel:0,maxLevel:10,unlockLevel:30,unlockSP:10,stateHealth:'ok'},
    {level:30,skillPoints:9}),
    {id:'insufficient_sp',label:'SP不足',compactLabel:'SP不足'}, 'trainer insufficient-sp state');
equal(Library.trainerState({skillKey:'大招',currentLevel:0,maxLevel:10,unlockLevel:30,unlockSP:10,stateHealth:'ok'},
    {level:30,skillPoints:10}),
    {id:'learnable',label:'可学',compactLabel:'可学'}, 'trainer learnable state');
equal(Library.trainerState({skillKey:'大招',currentLevel:0,maxLevel:10,unlockLevel:30,unlockSP:10,stateHealth:'ok'}, null),
    {id:'unlearned',label:'未学',compactLabel:'未学'}, 'trainer unlearned fallback without player snapshot');
equal(Library.trainerState({skillKey:'闪现',currentLevel:2,maxLevel:10,unlockLevel:15,upgradeSP:20,stateHealth:'ok'},
    {level:35,skillPoints:20}),
    {id:'upgradable',label:'可升级',compactLabel:'可升级'}, 'trainer upgradable learned state');
equal(Library.trainerState({skillKey:'闪现',currentLevel:2,maxLevel:10,unlockLevel:15,upgradeSP:20,stateHealth:'ok'},
    {level:35,skillPoints:19}),
    {id:'learned',label:'已学',compactLabel:'已学'}, 'trainer learned non-upgradable state');
equal(Library.trainerState(trainerEntries[1], {level:1,skillPoints:0}),
    {id:'maxed',label:'已满级',compactLabel:'已满级'}, 'trainer maxed state');
equal(Library.healthLabel({skillKey:'大招',currentLevel:0,maxLevel:10,unlockLevel:30,unlockSP:10,stateHealth:'ok'},
    'trainer', {level:20,skillPoints:100}), '需 Lv.30', 'trainer badge uses unified level-locked label');
equal(Library.compactStateLabel({skillKey:'大招',currentLevel:0,maxLevel:10,unlockLevel:30,unlockSP:10,stateHealth:'ok'},
    'trainer', {level:30,skillPoints:5}), 'SP不足', 'trainer compact state uses unified SP label');
equal(Library.ariaLabel({skillKey:'大招',currentLevel:0,maxLevel:10,unlockLevel:30,unlockSP:10,stateHealth:'ok'},
    'trainer', {level:20,skillPoints:100}), '大招，等级 0/10，需 Lv.30；按 Enter 检视，聚焦或悬停查看技能说明', 'trainer aria label uses unified state');
equal(Library.compactStateLabel({skillKey:'坏数据',currentLevel:0,maxLevel:10,stateHealth:'invalid',writeBlocked:true},
    'trainer', {level:35,skillPoints:100}), '!', 'trainer compact blocked state keeps exclamation');

equal(Trainer.affordableMaxLevel({currentLevel:1,maxLevel:10,upgradeSP:30}, 160), 6,
    'available SP caps the target at the highest affordable level');
equal(Trainer.affordableMaxLevel({currentLevel:1,maxLevel:10,upgradeSP:30}, 20), 1,
    'insufficient SP leaves no learned-skill upgrade target');
equal(Trainer.affordableMaxLevel({currentLevel:2,maxLevel:10,upgradeSP:0}, 0), 10,
    'zero-cost upgrades keep the metadata maximum');
equal(Trainer.affordableMaxLevel({currentLevel:0,maxLevel:20,unlockSP:10,upgradeSP:30}, 100), 4,
    'initial learn computes affordable target level from unlockSP + (N-1)*upgradeSP');
equal(Trainer.affordableMaxLevel({currentLevel:0,maxLevel:20,unlockSP:10,upgradeSP:30}, 10), 1,
    'exact unlockSP affords level one');
equal(Trainer.affordableMaxLevel({currentLevel:0,maxLevel:20,unlockSP:10,upgradeSP:30}, 9), 0,
    'below unlockSP leaves no affordable initial-learn target');
equal(Trainer.affordableMaxLevel({currentLevel:0,maxLevel:10,unlockSP:5,upgradeSP:0}, 5), 10,
    'zero upgradeSP lets initial learn reach maxLevel once unlockSP is met');
equal(Trainer.initialDesiredLevel({currentLevel:0,maxLevel:20,unlockSP:10,upgradeSP:30}, 100), 1,
    'affordable initial learn starts at level one');
equal(Trainer.initialDesiredLevel({currentLevel:0,maxLevel:20,unlockSP:10,upgradeSP:30}, 0), 0,
    'unaffordable initial learn stays at non-target level zero');
equal(Trainer.normalizedDesiredLevel({currentLevel:0,maxLevel:20,unlockSP:10,upgradeSP:30}, 99, 100), 4,
    'initial learn upper clamp uses affordable max level');
equal(Trainer.normalizedDesiredLevel({currentLevel:0,maxLevel:20,unlockSP:10,upgradeSP:30}, 0, 100), 1,
    'initial learn lower clamp stays at level one');
equal(Trainer.initialDesiredLevel({currentLevel:4,maxLevel:5,upgradeSP:10}, 10), 5, 'next affordable learned level');
equal(Trainer.initialDesiredLevel({currentLevel:4,maxLevel:10,upgradeSP:10}, 0), 4,
    'no affordable upgrade keeps the current level as a non-target state');
equal(Trainer.normalizedDesiredLevel({currentLevel:4,maxLevel:10,upgradeSP:10}, 99, 30), 7,
    'desired level upper clamp uses the affordable maximum');
equal(Trainer.normalizedDesiredLevel({currentLevel:4,maxLevel:10,upgradeSP:10}, 2, 30), 5,
    'desired level lower clamp keeps the next affordable level');
equal(Trainer.targetMarkLevels(1, 6), [1,2,3,4,5,6], 'short range shows every mark');
equal(Trainer.targetMarkLevels(2, 20), [2,5,10,15,20], 'long range uses five-level landmarks');
const preview = {skillKey:'闪现', desiredLevel:1, canCommit:true, learnToken:'opaque'};
equal(Trainer.previewMatches(preview, trainerEntries[0], 1), true, 'preview intent matches');
equal(Trainer.hasFreshPreviewToken({preview,desiredLevel:1,receivedAt:1000,
    config:{previewTokenFreshMs:5000}}, trainerEntries[0], 5999), true, 'token inside freshness window');
equal(Trainer.hasFreshPreviewToken({preview,desiredLevel:1,receivedAt:1000,
    config:{previewTokenFreshMs:5000}}, trainerEntries[0], 6000), false, 'freshness boundary is strict');
equal(Trainer.previewDebounceMs({previewDebounceMs:0}), 0, 'zero debounce supported in harness');
equal(Trainer.previewTokenFreshMs({previewTokenFreshMs:40000}), 25000, 'unsafe token window rejected');

equal(Loadout.slotByNumber(snapshot, '2'), snapshot.loadout[1], 'numeric slot lookup');
equal(Loadout.moveBlockReason(snapshot.loadout[0], snapshot.loadout[1], false), '', 'valid slot move');
equal(Loadout.moveBlockReason(snapshot.loadout[0], snapshot.loadout[2], false), 'slot_locked',
    'unknown target blocks move');
const equipSource = {...learned[0],equippedSlots:[]};
equal(Loadout.equipPlan(equipSource, snapshot.loadout[1],
    {revision:7,writesDisabled:false}).direct, true, 'empty slot fills directly');
const occupiedTarget = {slot:4,skillKey:'闪现',stateHealth:'ok',writeBlocked:false};
const replacePlan = Loadout.equipPlan(equipSource, occupiedTarget, {revision:7,writesDisabled:false});
equal({direct:replacePlan.direct,replacing:replacePlan.replacingSkill,payload:replacePlan.payload},
    {direct:true,replacing:true,payload:{skillKey:'旋风斩',slot:4,expectedRevision:7}},
    'explicit replacement produces an atomic equip plan');
equal(Loadout.equipTargetLabel(equipSource, occupiedTarget), '旋风斩 → 槽 4（替换 闪现）', 'named replacement preview');
equal(Loadout.equipTargetLabel(equipSource, snapshot.loadout[1]), '旋风斩 → 槽 2', 'empty target preview');
equal(Loadout.equipPlan(equipSource, snapshot.loadout[2], {revision:7}).allowed, false, 'legacy slot cannot be replaced');
equal(Loadout.canArm(learned[0], {easyMode:false}), false, 'ordinary mode forbids a second slot copy');
equal(Loadout.canArm(learned[0], {easyMode:true}), true, 'easy mode permits another slot copy');
equal(Loadout.canArm(learned[1], {}), false, 'passive entries cannot be armed');
equal(Loadout.canArm(equipSource, {writesDisabled:true}), false, 'pending write guard blocks arm');
equal(Loadout.unequipPlan(snapshot.loadout[0], {revision:9,writeBlocked:false}),
    {allowed:true,direct:true,payload:{slot:1,expectedRevision:9}}, 'R1 direct unload plan');
equal(Interactions.probeUnequip(Interactions.quickSlotOffer(snapshot.loadout[0]), false),
    {accepted:true,operationId:'unequip_quick_slot',targetRef:{slot:1}}, 'drag-off unequip intent');

equal(Interactions.skillOffer(learned[0], false),
    {subjectKind:'skill',sourceRef:{skillKey:'旋风斩',equippable:true}}, 'skill drag offer');
equal(Interactions.quickSlotOffer(snapshot.loadout[0]),
    {subjectKind:'quick_slot',sourceRef:{slot:1,skillKey:'旋风斩'}}, 'quick-slot drag offer');
equal(Interactions.probeEquip(Interactions.skillOffer(learned[0], false), snapshot.loadout[1], false),
    {accepted:true,operationId:'equip_skill',targetRef:{slot:2}}, 'equip drop intent');
equal(Interactions.probeMove(Interactions.quickSlotOffer(snapshot.loadout[0]), snapshot.loadout[1],
    number => Loadout.slotByNumber(snapshot, number), false),
    {accepted:true,operationId:'move_quick_slot',targetRef:{sourceSlot:1,targetSlot:2}}, 'slot move intent');
equal(Interactions.probeReorder(Interactions.skillOffer(learned[1], false), learned[0],
    key => Library.entryByKey(snapshot, 'manage', key), () => ''),
    {accepted:true,operationId:'reorder_skill',targetRef:{skillKey:'旋风斩',targetIndex:20}},
    'library reorder intent');
equal(Interactions.rejectMessage('equipped_skill_locked'), '已装备技能需先卸载，才能交换列表顺序。',
    'shared rejection language');
equal(Interactions.canReturnCharacterBuild('manage',
    {canReturnCharacterBuild:true,canReturnTrainer:false}), true,
    'character return requires the exact manage capability');
equal(Interactions.canReturnCharacterBuild('manage',
    {canReturnCharacterBuild:true,canReturnTrainer:true}), false,
    'trainer return capability takes precedence over character return');
let returnEnvelope = null;
let returnSent = 0;
equal(Interactions.requestCharacterBuild({
    view:'manage',initData:{canReturnCharacterBuild:true},switchPending:false,state:'idle',
    panelInstanceId:'panel.skills.exact',send(message){returnEnvelope=message;return true;},
    onSent(){returnSent += 1;}
}), true, 'character return dispatches from an idle exact capability');
equal(returnEnvelope, {
    type:'panel',panel:'skills',cmd:'close',panelInstanceId:'panel.skills.exact',
    reason:'navigate_character_build'
}, 'character return uses the strict navigation close envelope');
equal(returnSent, 1, 'accepted character return enters pending once');
let returnUnavailable = 0;
equal(Interactions.requestCharacterBuild({
    view:'manage',initData:{canReturnCharacterBuild:true},state:'idle',
    panelInstanceId:'panel.skills.exact',send(){return false;},
    onUnavailable(){returnUnavailable += 1;}
}), false, 'failed character return transport remains retryable');
equal(returnUnavailable, 1, 'failed character return reports unavailability once');
let viewEnvelope = null;
let viewWait = null;
equal(Interactions.requestSkillView({
    target:'manage',view:'trainer',initData:{panelInstanceId:'panel.skills.trainer'},
    trainerExpired:false,state:'idle',focusSkillKey:'闪现',
    send(message){viewEnvelope=message;return true;},
    onSent(wait){viewWait=wait;}
}), true, 'trainer can request the exact manage rebind');
equal(viewEnvelope, {
    type:'panel',panel:'skills',cmd:'switch_manage',
    panelInstanceId:'panel.skills.trainer',
    payload:{v:1,focusSkillKey:'闪现'}
}, 'skill-view navigation owns one strict envelope');
equal(viewWait.statusText, '正在切换到技能管理',
    'skill-view navigation returns presentation copy without owning the timer');
equal(Interactions.requestNavigation({
    target:'trainer',view:'manage',
    initData:{canReturnTrainer:false,panelInstanceId:'panel.skills.manage'},
    state:'idle',send(){return true;}
}), false, 'ungranted trainer return is rejected by the shared navigation policy');
let closedModal = '';
equal(Interactions.consumeClose({
    reason:'header',shell:{hasModal(){return true;},closeModal(reason){closedModal=reason;}}
}), false, 'header close bypasses local transient layers');
equal(closedModal, '', 'header does not dismiss just the modal');
const escLayers = [];
const closeContext = {
    reason:'escape', shell:{hasModal:() => !escLayers.length,closeModal:() => escLayers.push('modal')},
    cancelArmedSkill:() => escLayers.length === 1 && escLayers.push('equip'),
    closeSecondary:() => escLayers.length === 2 && escLayers.push('secondary'),
    returnToTrainer:() => escLayers.length === 3 && escLayers.push('trainer')
};
equal(Array.from({length:5}, () => Interactions.consumeClose(closeContext)), [true,true,true,true,false],
    'one Escape is consumed by each layer before ordinary close');
equal(escLayers, ['modal','equip','secondary','trainer'], 'transient layers precede navigation');
equal(Interactions.consumeClose({
    reason:'backdrop',shell:{hasModal(){return false;}},searchExpanded:true
}), false, 'backdrop bypasses local search/filter history and closes the panel');
let searchCollapsed = 0;
let searchFocused = 0;
equal(Interactions.consumeClose({
    reason:'escape',shell:{hasModal(){return false;}},searchExpanded:true,
    collapseSearch(expanded){if (expanded === false) searchCollapsed += 1;},
    searchToggle:{focus(){searchFocused += 1;}}
}), true, 'Escape consumes expanded search before panel close');
equal({searchCollapsed,searchFocused}, {searchCollapsed:1,searchFocused:1},
    'Escape collapse restores the search-toggle focus');
let poppedPath = null;
equal(Interactions.consumeClose({
    reason:'escape',shell:{hasModal(){return false;}},searchExpanded:false,
    paths:{school:['武术']},definitions:[{id:'school'}],
    navigators:{school:{setPath(path){poppedPath=path;},root:{querySelector(){return null;}}}}
}), true, 'Escape consumes one active filter path before panel close');
equal(poppedPath, [], 'filter escape pops exactly one path segment');

equal(Diagnostics.redact({
    trainerSession:'secret',
    nested:{learnToken:'opaque', keep:'visible'},
    rows:[{sessionNonce:'hidden', reason:'ok'}]
}), {nested:{keep:'visible'},rows:[{reason:'ok'}]}, 'diagnostics recursively remove capabilities');
const record = Diagnostics.buildRecord({
    reason:'malformed', view:'trainer', selectedKey:'闪现', trainerExpired:true,
    coordinator:{panelInstanceId:'panel.1',state:'needs_reconcile',lastAppliedWriteEpoch:3,
        mux:{pendingCount:2},activeWrite:{callId:'write.1'}},
    snapshot:{revision:8,diagnostics:[{learnToken:'secret',code:'bad_row'}]}
});
equal({
    reason:record.reason,view:record.view,selectedSkill:record.selectedSkill,
    trainerExpired:record.trainerExpired,pendingCount:record.pendingCount,
    diagnostics:record.snapshotDiagnostics
}, {
    reason:'malformed',view:'trainer',selectedSkill:'闪现',
    trainerExpired:true,pendingCount:2,diagnostics:[{code:'bad_row'}]
}, 'diagnostic record is stable and capability-free');
// Exercise the production coordinator's synchronous presenter callback, including
// malformed and late snapshots that must never unlock a write.
const requests = [], observedStates = [];
const coordinator = new Runtime.SkillCoordinator({
    send(message) { requests.push(message); return true; },
    validateSnapshot(value) { return value.valid !== false; },
    onResponseReceived() { throw new Error('diagnostic unavailable'); },
    onSnapshot(value, source) {
        observedStates.push(coordinator.getState());
        if (source === 'write') coordinator.requestPreview({skillKey:'next'}, () => {});
    }
});
coordinator.open({panelInstanceId:'panel.trace',view:'trainer',trainerSession:'secret'});
function reply(request, extra) {
    return Object.assign({type:'panel_resp',panel:'skills',domain:'skills',cmd:request.cmd,
        callId:request.callId,panelInstanceId:'panel.trace',writeEpoch:1}, extra);
}
coordinator.write('learnCommit', {expectedLearnToken:'secret'});
coordinator.handleResponse(reply(requests[0], {success:true,snapshot:{revision:2}}));
equal(observedStates, ['idle'], 'validated write snapshot renders only after the gate settles');
equal(requests.map(x => x.cmd), ['learnCommit','learnPreview'], 'presenter may issue the next preview without a new gesture');
coordinator.close();
coordinator.open({panelInstanceId:'panel.trace',view:'trainer',trainerSession:'secret'});
requests.length = 0; observedStates.length = 0;
coordinator.write('learnCommit', {expectedLearnToken:'secret'});
coordinator.handleResponse(reply(requests[0], {success:true,snapshot:{revision:3,valid:false}}));
equal({state:coordinator.getState(),renders:observedStates.length}, {state:'needs_reconcile',renders:0},
    'malformed success keeps the unknown-write gate and never renders an unlocked snapshot');
coordinator.close();
coordinator.open({panelInstanceId:'panel.trace',view:'trainer',trainerSession:'secret',writeEpoch:4});
requests.length = 0;
coordinator.write('learnCommit', {expectedLearnToken:'secret'});
coordinator.handleResponse(reply(requests[0], {success:true,snapshot:{revision:1}}));
equal(coordinator.getState(), 'needs_reconcile', 'an older write epoch cannot settle the gate');
coordinator.close();
coordinator.open({panelInstanceId:'panel.trace',view:'trainer',trainerSession:'secret',writeState:'needs_reconcile',
    reconcileAfterCallId:'old.write'});
requests.length = 0; observedStates.length = 0;
coordinator.retryReconcile();
coordinator.handleResponse(reply(requests[0], {success:true,revision:5,reconciled:true,
    view:'trainer',reconcileId:requests[0].payload.reconcileId}));
equal(observedStates, ['idle'], 'a matching reconcile also presents an already settled gate');
coordinator.close();

for (const source of ['write','reconcile']) {
    const sent = [];
    const current = new Runtime.SkillCoordinator({send(message) { sent.push(message); return true; },
        onSnapshot(value, appliedSource) { if (appliedSource === source) current.write('equip', {slot:1}); }});
    current.open({panelInstanceId:'panel.trace',view:'trainer',trainerSession:'secret',
        writeState:source === 'reconcile' ? 'needs_reconcile' : 'idle',reconcileAfterCallId:'old.write'});
    if (source === 'write') current.write('learnCommit', {expectedLearnToken:'secret'});
    else current.retryReconcile();
    current.handleResponse(reply(sent[0], source === 'write'
        ? {success:true,snapshot:{revision:6}}
        : {success:true,view:'trainer',revision:6,reconciled:true,reconcileId:sent[0].payload.reconcileId}));
    equal({state:current.getState(),activeCall:current.debugState().activeWrite.callId,
        reconcile:current.debugState().activeReconcile},
        {state:'write_pending',activeCall:sent[1].callId,reconcile:null},
        source + ' presentation cannot overwrite the gate of a reentrant new write');
    current.close();
}

{
    const sent = [], applied = [];
    const current = new Runtime.SkillCoordinator({send(message) { sent.push(message); return true; },
        validateSnapshot(value, view) { return value.view === view && value.valid !== false; },
        onSnapshot(value) { applied.push(value); }});
    current.open({panelInstanceId:'panel.trace',view:'trainer',trainerSession:'secret',writeEpoch:4,
        writeState:'needs_reconcile',reconcileAfterCallId:'original.learn'});
    current.retryReconcile();
    current.handleResponse(reply(sent[0], {success:false,error:'trainer_session_expired',writeEpoch:4}));
    equal(sent.map(x => ({cmd:x.cmd,view:x.payload.view,trainer:x.payload.trainerSession})),
        [{cmd:'snapshot',view:'trainer',trainer:'secret'},{cmd:'snapshot',view:'manage',trainer:undefined}],
        'expired teacher recovery performs one permission-free read, never a learning replay');
    equal(sent[1].payload.reconcileAfterCallId, 'original.learn', 'management recovery retains original write identity');
    current.handleResponse(reply(sent[1], {success:true,view:'manage',revision:8,writeEpoch:3,reconciled:true,
        reconcileId:sent[1].payload.reconcileId}));
    equal(current.getState(), 'needs_reconcile', 'stale management proof cannot unlock recovery');
    current.retryReconcile();
    equal(sent[2].payload.view, 'manage', 'manual retry keeps the recovery domain after teacher expiry');
    current.handleResponse(reply(sent[2], {success:true,view:'manage',revision:8,writeEpoch:4,reconciled:true,
        reconcileId:sent[2].payload.reconcileId,valid:false}));
    equal({state:current.getState(),renders:applied.length}, {state:'needs_reconcile',renders:0},
        'malformed management proof neither switches the view nor unlocks writing');
    current.retryReconcile();
    current.handleResponse(reply(sent[3], {success:true,view:'manage',revision:8,writeEpoch:4,reconciled:true,
        reconcileId:sent[3].payload.reconcileId}));
    equal({state:current.getState(),renders:applied.length}, {state:'idle',renders:1},
        'validated management recovery settles the original unknown write');
    equal(current.requestPreview({skillKey:'forbidden'}), null, 'recovery never restores teacher preview permission');
    current.requestSnapshot();
    equal(sent[4].payload.view, 'manage', 'future reads use management without a trainer session');
    current.close();
}

const reports = [], callbacks = [], cancelled = [];
let now = 10;
const trace = Diagnostics.createResponseTrace({send(value) { reports.push(value); },now:() => now,
    requestFrame(callback) { callbacks.push(callback); return callbacks.length; },cancelFrame(handle) { cancelled.push(handle); }});
trace.open('panel.trace');
const response = {type:'panel_resp',panel:'skills',domain:'skills',panelInstanceId:'panel.trace',
    callId:'write.1',cmd:'learnCommit',writeEpoch:1,snapshot:{trainerSession:'secret',learnToken:'secret'}};
trace.received(response);
trace.refresh(response, () => { now += 4; }); callbacks[0]();
equal(reports.map(x => x.stage), ['web_received','dom_refresh_begin','dom_refresh_end','frame_callback'],
    'response trace separates reception, synchronous DOM work and the later frame callback');
equal(reports[2].durationMs, 4, 'Web duration uses its own monotonic interval');
equal(Object.keys(reports[0]).sort(), ['callId','cmd','durationMs','panel','panelInstanceId','stage','type','writeEpoch'].sort(),
    'diagnostics copy only correlation metadata and never snapshot capabilities');
const beforeForeign = reports.length;
trace.received(Object.assign({}, response, {panelInstanceId:'foreign'}));
equal(reports.length, beforeForeign, 'foreign instances are not reported');
for (let i=0;i<10;i++) trace.refresh(response, () => {});
equal(cancelled.length, 2, 'pending diagnostic frame callbacks have a fixed capacity');
trace.close(); const beforeLate = reports.length; callbacks.slice(1).forEach(callback => callback());
equal(reports.length, beforeLate, 'closed instances cannot report late frame callbacks');
let rendered = 0;
const brokenTrace = Diagnostics.createResponseTrace({send() { throw new Error('offline'); },now:() => 0});
brokenTrace.open('panel.trace'); brokenTrace.refresh(response, () => { rendered++; });
equal(rendered, 1, 'logging failures do not prevent a successful render');
trace.open('panel.trace');
assert.throws(() => trace.refresh(response, () => { throw new Error('renderer failed'); }), /renderer failed/);
equal(reports.at(-1).stage, 'dom_refresh_failed', 'render failures are observed without converting them to success');
trace.close();
assert.throws(() => Presenter.create(null), /explicit state and intent ports/);
checks += 1;

console.log('Skills UI modules ' + checks + '/' + checks + ' passed');
