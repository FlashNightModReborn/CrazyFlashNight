'use strict';

const assert = require('assert');
const Runtime = require('../launcher/web/modules/npcshop-runtime.js');

let passed = 0;
function test(name, fn) {
    fn();
    passed++;
    console.log('PASS ' + name);
}

function clone(value) {
    return JSON.parse(JSON.stringify(value));
}

function ordinaryInit() {
    return {mode:'runtime',source:'character_build',debug:false,shopId:'迷之盔甲君',
        panelInstanceId:'npcshop.test~ordinary'};
}

function materialInit() {
    return {mode:'runtime',source:'crafting_materials',debug:false,shopId:'迷之盔甲君',
        panelInstanceId:'npcshop.test~material',preferredItemName:'战术握把',
        preferredCatalogIndex:57,canReturnCraftingMaterials:true,
        navigationOrigin:'crafting_materials'};
}

test('NPCShop initData is an exact ordinary/material-origin strict union', () => {
    assert.strictEqual(Runtime.parseInitData(ordinaryInit()).kind,'ordinary');
    assert.strictEqual(Runtime.parseInitData(materialInit()).kind,'crafting_materials');
    for (const malformed of [
        Object.assign({},ordinaryInit(),{extra:true}),
        Object.assign({},ordinaryInit(),{source:'crafting_materials'}),
        Object.assign({},materialInit(),{source:'character_build'}),
        Object.assign({},materialInit(),{canReturnCraftingMaterials:false}),
        Object.assign({},materialInit(),{navigationOrigin:'map'}),
        Object.assign({},materialInit(),{preferredCatalogIndex:10001}),
        Object.assign({},materialInit(),{preferredItemName:''}),
        Object.assign({},materialInit(),{panelInstanceId:'bad instance'})
    ]) assert.strictEqual(Runtime.parseInitData(malformed),null);

    const partial = materialInit();
    delete partial.preferredCatalogIndex;
    assert.strictEqual(Runtime.parseInitData(partial),null);
});

test('NPCShop target catalog index accepts the exact closed interval only', () => {
    assert.strictEqual(Runtime.SHOP_CATALOG_INDEX_MAX,10000);
    assert.strictEqual(Runtime.isShopCatalogIndex(0),true);
    assert.strictEqual(Runtime.isShopCatalogIndex(10000),true);
    for (const value of [-1,10001,1.5,'57',NaN,Infinity]) {
        assert.strictEqual(Runtime.isShopCatalogIndex(value),false);
    }
});

test('NPCShop same-name sale projection accepts only plain equipment', () => {
    assert.strictEqual(Runtime.isPlainProjectedItem(null), true);
    assert.strictEqual(Runtime.isPlainProjectedItem({itemKind:'material'}), true);
    assert.strictEqual(Runtime.isPlainProjectedItem({itemKind:'equipment'}), true);
    assert.strictEqual(Runtime.isPlainProjectedItem({itemKind:'equipment', enhancementLevel:2}), false);
    assert.strictEqual(Runtime.isPlainProjectedItem({itemKind:'equipment', tierSlotUsed:true}), false);
    assert.strictEqual(Runtime.isPlainProjectedItem({itemKind:'equipment', modSlotUsed:1}), false);
});

test('NPCShop live buy quantity is bounded by the catalog and preserves settlement presets', () => {
    const line = {quantity:2, maxQuantity:8, purchaseLimit:6, maxPurchasable:9, item:{majorType:'收集品'}};
    assert(Runtime.canEditLiveQuantity('purchase', line));
    assert(Runtime.canEditLiveQuantity('purchase', {...line, item:{majorType:'武器', itemKind:'equipment'}}));
    assert(!Runtime.canEditLiveQuantity('purchase', {...line, maxQuantity:1, item:{majorType:'武器', itemKind:'equipment'}}));
    for (const value of ['', 'x', '3.5', '1e2']) assert(!Runtime.setDraftQuantity('purchase', line, value, 'live'));
    assert.strictEqual(line.quantity, 2);
    assert(Runtime.setDraftQuantity('purchase', line, '0', 'live'));
    assert.strictEqual(line.quantity, 1);
    assert(Runtime.setDraftQuantity('purchase', line, '1234567890', 'live'));
    assert.strictEqual(line.quantity, 8);
    assert.strictEqual(Runtime.tradeQuantityLimit('purchase', line, 'number'), 6);
    assert.strictEqual(Runtime.tradeQuantityLimit('purchase', line, 'maximum'), 9);
});

test('NPCShop live sale quantity requires one stack and respects currently held stock', () => {
    const line = {scope:'slot', quantity:2, maxQuantity:10, item:{itemKind:'stack', quantity:4}};
    assert(Runtime.canEditLiveQuantity('sale', line));
    assert(Runtime.setDraftQuantity('sale', line, '99', 'live'));
    assert.strictEqual(line.quantity, 4);
    assert(!Runtime.canEditLiveQuantity('sale', {...line, scope:'same_name'}));
    assert(!Runtime.canEditLiveQuantity('sale', {...line, item:{itemKind:'equipment', quantity:1}}));
    line.item.quantity = 0;
    assert(!Runtime.setDraftQuantity('sale', line, '1', 'live'));
});

test('NPCShop explicit material return emits the exact five-key envelope', () => {
    const input = {callId:'material-return.test-1',panelInstanceId:'npcshop.test~material'};
    assert.deepStrictEqual(Runtime.createReturnCraftingMaterialsMessage(input),{
        type:'panel',panel:'npcshop',cmd:'return_crafting_materials',
        callId:'material-return.test-1',panelInstanceId:'npcshop.test~material'
    });
    assert.strictEqual(Runtime.createReturnCraftingMaterialsMessage(
        Object.assign({},input,{callId:'bad call'})),null);
    assert.strictEqual(Runtime.createReturnCraftingMaterialsMessage(
        Object.assign({},input,{panelInstanceId:'bad instance'})),null);
    assert.strictEqual(Runtime.NAVIGATION_WATCHDOG_MS,6500);
});

test('NPCShop diagnostics normalize into a closed redacted envelope', () => {
    const input = {event:'snapshot_rejected',cmd:'snapshot',
        callId:'npc.diagnostic.1',panelInstanceId:'npcshop.test~diagnostic',
        generation:7,error:'malformed_response'};
    assert.deepStrictEqual(Runtime.createDiagnosticMessage(input),{
        type:'debug',scope:'npcshop',event:'snapshot_rejected',outcome:'host_error',
        cmd:'snapshot',webCallId:'npc.diagnostic.1',
        panelInstanceId:'npcshop.test~diagnostic',generation:7,
        error:'malformed_response'
    });
    assert.strictEqual(Runtime.createDiagnosticMessage(
        Object.assign({},input,{event:'unexpected'})),null);
    assert.strictEqual(Runtime.createDiagnosticMessage(
        Object.assign({},input,{cmd:'sell'})),null);
    assert.strictEqual(Runtime.createDiagnosticMessage(
        Object.assign({},input,{callId:'bad call'})),null);
    assert.strictEqual(Runtime.createDiagnosticMessage(
        Object.assign({},input,{panelInstanceId:'bad instance'})),null);
    assert.strictEqual(Runtime.createDiagnosticMessage(
        Object.assign({},input,{generation:1.5})),null);
    assert.strictEqual(Runtime.createDiagnosticMessage(
        Object.assign({},input,{error:'secret-material-name'})).error,'other');
});

test('NPCShop snapshot diagnostics retain correlation without business payloads', () => {
    const entry = {callId:'npc.diagnostic.2',generation:9,
        session:{panelInstanceId:'npcshop.test~entry'}};
    assert.deepStrictEqual(Runtime.createSnapshotDiagnostic(
        'snapshot_rejected',{success:false,error:'malformed_response'},entry,
        'npcshop.test~fallback'),{
        domain:'npcshop',event:'snapshot_rejected',cmd:'snapshot',
        callId:'npc.diagnostic.2',generation:9,
        panelInstanceId:'npcshop.test~entry',error:'malformed_response'
    });
    assert.strictEqual(Runtime.createSnapshotDiagnostic(
        'snapshot_adopted',{success:true},{callId:'npc.diagnostic.3',generation:10},
        'npcshop.test~fallback').panelInstanceId,'npcshop.test~fallback');
});

test('NPCShop diagnostic emitter mirrors locally and sends only bounded Host records', () => {
    const local = [], sent = [];
    const emit = Runtime.createDiagnosticEmitter({
        local:record => local.push(record), send:message => sent.push(message)});
    const snapshot = {domain:'npcshop',event:'snapshot_adopted',cmd:'snapshot',
        callId:'npc.diagnostic.4',panelInstanceId:'npcshop.test~emitter',
        generation:11,error:''};
    emit(snapshot);
    emit(Object.assign({},snapshot,{event:'request_issued',cmd:'tradePreview'}));
    emit({domain:'inventory',event:'request_issued',cmd:'snapshot'});
    assert.strictEqual(local.length,3);
    assert.strictEqual(sent.length,1);
    assert.deepStrictEqual(sent[0],Runtime.createDiagnosticMessage(snapshot));
});

test('NPCShop request mux forwards correlated issued and accepted diagnostics', () => {
    const diagnostics = [];
    const mux = new Runtime.RequestMux({domain:'npcshop',panel:'npcshop',
        sessionNonce:'diagnostic',send:() => true,
        diagnostic:record => diagnostics.push(record)});
    const panelInstanceId = 'npcshop.test~mux-diagnostic';
    assert.strictEqual(mux.openSession({ownerPanel:'npcshop',panelInstanceId}),true);
    let adopted = null;
    const callId = mux.request('snapshot',{shopId:'迷之盔甲君'},
        response => { adopted = response; });
    assert.strictEqual(mux.handleResponse({
        type:'panel_resp',domain:'npcshop',panel:'npcshop',panelInstanceId,
        callId,cmd:'snapshot',success:true,shopId:'迷之盔甲君',catalog:[],
        views:{material:{slots:[]},intelligence:{slots:[]}}
    }),true);
    assert.strictEqual(adopted.success,true);
    assert.deepStrictEqual(diagnostics.map(value => value.event),
        ['request_issued','response_accepted']);
    for (const record of diagnostics) {
        assert.strictEqual(record.domain,'npcshop');
        assert.strictEqual(record.callId,callId);
        assert.strictEqual(record.panelInstanceId,panelInstanceId);
        assert.strictEqual(record.generation,1);
        assert.ok(Runtime.createDiagnosticMessage(record));
    }
});

test('NPCShop return public failure is exact, enumerated and correlated', () => {
    const expected = {callId:'material-return.test-1',panelInstanceId:'npcshop.test~material'};
    const failure = {type:'panel_resp',panel:'npcshop',cmd:'return_crafting_materials',
        callId:expected.callId,panelInstanceId:expected.panelInstanceId,
        success:false,error:'return_unavailable'};
    assert.strictEqual(Runtime.validateReturnCraftingMaterialsFailure(failure,expected),true);
    for (const mutate of [
        value => { value.extra = true; },
        value => { value.success = true; },
        value => { value.error = 'catalog_not_current'; },
        value => { value.callId = 'material-return.foreign'; },
        value => { value.panelInstanceId = 'npcshop.foreign'; },
        value => { value.panel = 'crafting'; }
    ]) {
        const malformed = clone(failure);
        mutate(malformed);
        assert.strictEqual(Runtime.validateReturnCraftingMaterialsFailure(malformed,expected),false);
    }
});

test('NPCShop Host close requests admit only the four frozen outer reasons', () => {
    const lifecycle = new Runtime.OwnerLifecycle({panel:'npcshop',muxes:[]});
    assert.strictEqual(lifecycle.open('npcshop.test~close'),true);
    for (const reason of ['button','escape','backdrop','toggle']) {
        assert.strictEqual(Runtime.isCloseReason(reason),true);
        assert.deepStrictEqual(lifecycle.closeMessage(reason),{
            type:'panel',cmd:'close',panel:'npcshop',
            panelInstanceId:'npcshop.test~close',reason
        });
    }
    for (const reason of ['', 'space', 'settlement', 'disconnected']) {
        assert.strictEqual(Runtime.isCloseReason(reason),false);
        assert.strictEqual(lifecycle.closeMessage(reason),null);
    }
    lifecycle.close();
    assert.strictEqual(lifecycle.closeMessage('button'),null);
});

test('trade bounds count distinct purchases and sale intents independently', () => {
    assert.strictEqual(Runtime.MAX_PURCHASE_LINES, 40);
    assert.strictEqual(Runtime.MAX_SALE_INTENTS, 50);
    for (const count of [39,40]) assert.strictEqual(Runtime.tradeSizeError(count, 50), '');
    assert(Runtime.tradeSizeError(41, 0).includes('移除 1 种'));
    assert(Runtime.tradeSizeError(52, 0).includes('移除 12 种'));
    assert(Runtime.tradeSizeError(0, 51).includes('移除 1 组'));
    const purchase = quantity => Runtime.tradeRequestError({purchases:[{catalogIndex:3,quantity}],sales:[]});
    const sale = quantity => Runtime.tradeRequestError({purchases:[],sales:[{scope:'slot',quantity}]});
    assert.strictEqual(purchase(999999), '');
    assert.strictEqual(sale(2147483647), '');
    for (const value of [0,-1,1.5,NaN,Infinity,2**53]) assert(purchase(value) && sale(value));
    assert(purchase(1000000));
    assert(sale(2147483648));
});

test('a 41-row draft is rejected locally and an earlier in-flight rejection preserves all rows', () => {
    const panelInstanceId = 'npcshop.test~legacy-host';
    const sent = [];
    const mux = new Runtime.RequestMux({domain:'npcshop',panel:'npcshop',
        sessionNonce:'legacy', send(message) { sent.push(message); return true; }});
    assert(mux.openSession({ownerPanel:'npcshop',panelInstanceId}));
    const rows = Array.from({length:41}, (_, catalogIndex) => ({catalogIndex, quantity:1}));
    const draft = {shopId:'厨师', v:1, purchases:rows, sales:[]};
    assert(Runtime.tradeRequestError(draft).includes('移除 1 种'));
    assert.strictEqual(sent.length,0);
    // Replay a larger client's already-issued read through the existing response owner.
    let response;
    const callId = mux.request('tradePreview', draft, value => { response = value; });
    assert(mux.handleResponse({type:'panel_resp',domain:'npcshop',panel:'npcshop',panelInstanceId,
        cmd:'tradePreview',callId,success:false,error:'invalid_payload'}));
    assert.strictEqual(response.error,'invalid_payload');
    assert.strictEqual(response.tradeToken,undefined);
    assert.strictEqual(draft.purchases.length,41);
    assert.strictEqual(sent.length,1);
    assert.strictEqual(sent[0].cmd,'tradePreview');
    mux.closeSession();
});

test('bulk sale keeps explicit protected equipment and never adopts a stale exact lease', () => {
    function slot(i, extra) {
        return {occupied:true, physicalSlot:i, slotLease:'lease.' + i,
            item:Object.assign({name:'测试枪', itemKind:'equipment', quantity:1}, extra)};
    }
    const slots = [slot(0), slot(1), slot(2,{enhancementLevel:3}),
        slot(3,{tierSlotUsed:true}), slot(4,{modSlotUsed:1})];
    const sales = {};
    for (const s of slots) sales['bag:' + s.physicalSlot] = {
        scope:'slot', item:s.item, source:{containerId:'背包', slot:s.physicalSlot, expectedLease:s.slotLease}
    };
    sales.spare = {scope:'slot', item:{name:'测试枪'}, source:{viewId:'material'}};
    const updated = Runtime.withBulkSale(sales, slots[2], slots.slice().reverse()).sales;
    assert.deepStrictEqual(Object.keys(updated).sort(), ['bag:0','bag:2','bag:3','bag:4','spare']);
    assert.strictEqual(updated['bag:0'].scope, 'same_name');
    assert.strictEqual(updated['bag:2'], sales['bag:2']);
    assert(Runtime.includedInBulkSale(updated, slots[1]));
    assert(!Runtime.includedInBulkSale(updated, slots[3]));
    assert.deepStrictEqual(Runtime.withBulkSale(updated, slots[1], slots).sales, updated);
    assert(Runtime.withBulkSale(sales, slots[2], slots.slice(2)).error);
    assert.strictEqual(sales['bag:0'].scope, 'slot');
});

test('using the second plain slot as the bulk origin preserves the exact slot and lease on return', () => {
    const slots = [0, 5].map(i => ({occupied:true, physicalSlot:i, slotLease:'r1.' + i,
        item:{name:'MP7', itemKind:'equipment', quantity:1, enhancementLevel:1}}));
    const line = {identity:'bag:5', scope:'slot', quantity:1, maxQuantity:1, item:slots[1].item,
        source:{containerId:'背包', slot:5, expectedLease:'r1.5'}};
    for (const target of [slots[1], line]) {
        const next = Runtime.withBulkSale({'bag:5':line}, target, slots).sales;
        assert.deepStrictEqual(Object.keys(next), ['bag:5']);
        assert.strictEqual(next['bag:5'].scope, 'same_name');
        assert(Runtime.selectSingleSale(next['bag:5']));
        assert.deepStrictEqual(next['bag:5'], line);
        assert(Runtime.withBulkSale({}, target, [slots[0], {...slots[1], slotLease:'new'}]).error);
        assert(Runtime.withBulkSale({}, target, [slots[0]]).error);
    }
});

test('only ordinary bag equipment can switch sale scope', () => {
    const sale = {scope:'slot', source:{containerId:'背包'}, item:{name:'砍刀', itemKind:'equipment'}};
    assert(Runtime.canChangeSaleScope(sale));
    assert(!Runtime.canChangeSaleScope({...sale,source:{viewId:'material'}}));
    for (const change of [{itemKind:'stack'}, {modSlotUsed:1}, {enhancementLevel:2}, {tierSlotUsed:true}]) {
        assert(!Runtime.canChangeSaleScope({...sale,item:{...sale.item,...change}}));
    }
});

console.log('NPCShop navigation runtime boundary ' + passed + '/' + passed + ' passed');
