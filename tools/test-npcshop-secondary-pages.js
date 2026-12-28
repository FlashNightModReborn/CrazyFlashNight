'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Pages = require('../launcher/web/modules/npcshop-secondary-pages.js');
const Runtime = require('../launcher/web/modules/npcshop-runtime.js');

let passed = 0;
function test(name, fn) {
    fn(); passed++; process.stdout.write('ok ' + passed + ' - ' + name + '\n');
}

test('catalog search matches only displayName or the title fallback', () => {
    const item = {displayName:'测试 Mk II', title:'备用名', name:'internal-name', itemName:'internal-entry'};
    assert(Pages.matchesSearch(item, '  MK ii '));
    for (const query of ['internal', '备用名']) assert(!Pages.matchesSearch(item, query));
    assert(Pages.matchesSearch({title:'备用名', name:'secret'}, '备用'));
    assert(!Pages.matchesSearch({name:'secret', itemName:'secret'}, 'secret'));
    assert(Pages.matchesSearch(item, '  '));
});

test('settlement view model exposes ready commit without inventing authority state', () => {
    const model = Pages.settlementViewModel({canCommit:true, saleLines:[]}, {}, error => 'E:' + error);
    assert.deepStrictEqual(model, {
        status:'整单可提交',
        context:'待购和待售都只是清单；点击“确认交易”后整单才会一次生效。',
        organizeVisible:false, organizeDisabled:false, commitBusy:false,
        canCommit:true, commitState:'ready'
    });
});

test('inventory-full presentation blocks commit and offers organizer', () => {
    const model = Pages.settlementViewModel({blockingError:'inventory_full', canCommit:false},
        {busy:true}, error => error === 'inventory_full' ? '背包空间不足。' : error);
    assert.strictEqual(model.status, '背包空间不足。');
    assert.strictEqual(model.organizeVisible, true);
    assert.strictEqual(model.organizeDisabled, true);
    assert.strictEqual(model.commitState, 'blocked');
    assert(model.context.includes('重新核算'));
});

test('over-limit settlement keeps every unsent row and exposes no quote or invented total', () => {
    const draft = {purchases:{}, sales:{}};
    for (let i = 0; i < 41; i++) {
        draft.purchases[i] = {catalogIndex:i, item:{itemName:'item-' + i}, quantity:1};
    }
    for (let i = 0; i < 51; i++) {
        draft.sales['material:' + i] = {scope:'slot', quantity:2, item:{name:'mat-' + i}};
    }
    const rendered = {};
    const fields = {};
    const presenter = {
        _purchaseSection:{}, _saleSection:{}, _organizeButton:{}, _columns:{classList:{toggle(){}}},
        _renderLines(kind, lines, intents, state) { rendered[kind] = {lines, intents, state}; },
        renderDraft:Pages.SettlementPresenter.prototype.renderDraft,
        root:{querySelector(key){return fields[key] || (fields[key] = {});}},
        commitBar:{update(value){rendered.commit = value;}}
    };
    Pages.SettlementPresenter.prototype.renderFailure.call(presenter, 'invalid_payload', draft,
        Runtime.tradeSizeError(41, 51), {busy:false});
    assert.strictEqual(rendered.purchase.lines.length, 41);
    assert.strictEqual(rendered.sale.lines.length, 51);
    assert.strictEqual(rendered.sale.intents, draft.sales);
    assert(rendered.purchase.state.unquoted && !rendered.purchase.state.busy);
    assert(!rendered.commit.canCommit && rendered.commit.status.includes('移除 1 种'));
    assert(rendered.purchase.lines.every(line => line.total === undefined && line.unitPrice === undefined));
});

test('material cart keeps its key across a refreshed lease only while the same item and quantity exist', () => {
    const intent = {identity:'material:石', source:{viewId:'material',key:'石',expectedLease:'old'},
        quantity:3, maxQuantity:5, item:{name:'石'}, scope:'slot'};
    const cart = {[intent.identity]:intent};
    const material = {slots:[{collectionKey:'石',occupied:true,slotLease:'fresh',item:{name:'石',quantity:4}}]};
    const rebound = Pages.rebindSaleIntents(cart, {material}, Runtime.isPlainProjectedItem);
    assert.strictEqual(rebound.changed, true);
    assert.strictEqual(rebound.next[intent.identity].source.expectedLease, 'fresh');
    assert.strictEqual(rebound.next[intent.identity].maxQuantity, 4);
    assert.strictEqual(Pages.rebindSaleIntents(cart, {bag:{slots:[]}}, Runtime.isPlainProjectedItem).changed, false);
    material.slots[0].item.quantity = 2;
    assert.strictEqual(Pages.rebindSaleIntents(cart, {material}, Runtime.isPlainProjectedItem).dropped, 1);
    material.slots[0].item = {name:'替换物',quantity:8};
    assert.strictEqual(Pages.rebindSaleIntents(cart, {material}, Runtime.isPlainProjectedItem).dropped, 1);
});

test('a refreshed bulk group never falls back to selling a different slot as an exact sale', () => {
    const slots = [0,1].map(i => ({occupied:true, physicalSlot:i, slotLease:'r1.' + i,
        item:{name:'砍刀', itemKind:'equipment', quantity:1}}));
    for (const fresh of [[slots[0]], [slots[0], {...slots[1], slotLease:'other'}]]) {
        const sales = Runtime.withBulkSale({}, slots[1], slots).sales;
        const result = Pages.rebindSaleIntents(sales, {bag:{slots:fresh}}, Runtime.isPlainProjectedItem);
        assert.strictEqual(result.dropped, 0);
        const [group] = Object.values(result.next);
        assert.strictEqual(Runtime.selectSingleSale(group), false);
        assert.strictEqual(group.scope, 'same_name');
        assert.deepStrictEqual(Pages.selectionPayload('前治安官', {purchases:{}, sales:result.next}).sales,
            [{source:group.source, scope:'same_name', policy:'plain_only'}]);
    }
});

test('retired settlement review classifier retains its historical boundaries', () => {
    const sc = {kind:'sale',intent:{item:{name:'石',itemKind:'stack'}}};
    const payload = {sales:[{scope:'slot',quantity:1}]};
    for (const [total, review] of [[49999,false],[50000,true],[60000,true]]) {
        assert.strictEqual(Pages.requiresTradeReview(payload, {sellTotal:total}, sc, {}, Runtime.isPlainProjectedItem), review);
    }
    payload.sales[0].quantity = 2;
    assert(Pages.requiresTradeReview(payload, {sellTotal:8}, sc, {}, Runtime.isPlainProjectedItem));
    const unrelated = {equipped:{item:{itemKind:'equipment',enhancementLevel:4}}};
    assert.strictEqual(Pages.requiresTradeReview({sales:[]}, {sellTotal:0}, {kind:'purchase'}, unrelated, Runtime.isPlainProjectedItem), false);
});

test('bulk-sale protection copy wins over generic settlement copy', () => {
    const model = Pages.settlementViewModel({saleLines:[{scope:'same_name'}]}, {}, String);
    assert(model.context.includes('自动保护'));
});

test('space status is a deterministic projection of inventory authority state', () => {
    assert.strictEqual(Pages.spaceStatus({returning:true, ready:true}), '重新核对中…');
    assert.strictEqual(Pages.spaceStatus({spaceBusy:true, ready:true}), '准备整理空间…');
    assert.strictEqual(Pages.spaceStatus({refreshRequired:true, ready:true}), '同步失败');
    assert.strictEqual(Pages.spaceStatus({busyOwner:'inventory.autoTransfer', ready:true}), '转移中…');
    assert.strictEqual(Pages.spaceStatus({ready:true}), '点击快速转移');
    assert.strictEqual(Pages.spaceStatus({ready:false}), '同步中…');
});

test('owned panes expose exact inspectable lock reasons for every NPC authority state', () => {
    assert.deepStrictEqual(Pages.ownedInteraction({ready:true}),
        {inspectable:true, actionable:true, reason:''});
    [
        [{ready:false}, '库存正在同步，请稍候。'],
        [{ready:true, busyOwner:'inventory.autoTransfer'}, '库存正在处理另一项操作。'],
        [{ready:true, refreshRequired:true}, '库存同步失败，请先重试。'],
        [{ready:true, transactionBusy:true}, '交易正在由游戏确认。'],
        [{ready:true, reconcileRequired:true}, '商店状态需要重新同步。'],
        [{ready:true, spaceBusy:true}, '正在载入或核对整理空间。'],
        [{ready:true, returning:true}, '正在重新核对商店与库存。'],
        [{ready:true, readOnly:true}, '此栏仅供查看，不能加入待售。']
    ].forEach(([state, reason]) => {
        assert.deepStrictEqual(Pages.ownedInteraction(state),
            {inspectable:true, actionable:false, reason});
    });
});

test('owned tooltip binding returns its lifecycle handle and keeps the exact NPC source', () => {
    let bindingOptions = null, requested = null;
    const binding = {destroy:function() { return true; }};
    const returned = Pages.bindOwnedTooltip({
        node:{id:'bag-slot'}, viewId:'bag',
        slot:{occupied:true, physicalSlot:7, slotLease:'lease.bag.7',
            item:{name:'内部名', displayName:'展示名', icon:'图标名'}},
        tooltip:{bindAsyncHover:function(node, options) {
            assert.strictEqual(node.id, 'bag-slot'); bindingOptions = options; return binding;
        }},
        cache:{}, renderBasic:function() {}, renderRich:function() {},
        request:function(cmd, payload) { requested = {cmd, payload}; }
    });
    assert.strictEqual(returned, binding);
    assert.strictEqual(bindingOptions.key, 'bag:lease.bag.7');
    bindingOptions.fetch(bindingOptions.item, function() {});
    assert.deepStrictEqual(requested, {cmd:'tooltip', payload:{source:{
        containerId:'背包', slot:7, expectedLease:'lease.bag.7'
    }}});
});

test('settlement inspection reuses line identity and exact bag lease without changing the protocol', () => {
    const purchase = Pages.settlementInspection('purchase', {
        catalogIndex:4, itemName:'purchase.internal', displayName:'购入展示名',
        icon:'purchase.icon', itemKind:'equipment'
    }, {item:{majorType:'武器', use:'长枪'}});
    assert.strictEqual(purchase.viewId, 'catalog');
    assert.deepStrictEqual({
        name:purchase.slot.item.name,
        displayName:purchase.slot.item.displayName,
        icon:purchase.slot.item.icon,
        majorType:purchase.slot.item.majorType
    }, {name:'purchase.internal', displayName:'购入展示名', icon:'purchase.icon', majorType:'武器'});
    assert.strictEqual(purchase.slot.collectionKey, 'purchase.internal');

    const sale = Pages.settlementInspection('sale', {
        sourceIdentity:'bag:9', itemName:'sale.internal', displayName:'售出展示名',
        icon:'sale.icon', itemKind:'stack'
    }, {item:{quantity:3}, source:{containerId:'背包', slot:9, expectedLease:'lease.sale.9'}});
    assert.strictEqual(sale.viewId, 'bag');
    assert.strictEqual(sale.slot.physicalSlot, 9);
    assert.strictEqual(sale.slot.slotLease, 'lease.sale.9');
    assert.strictEqual(sale.slot.item.quantity, 3);

    const material = Pages.settlementInspection('sale', {
        sourceIdentity:'material:铁矿', itemName:'material.internal', displayName:'铁矿',
        icon:'material.icon', itemKind:'stack'
    }, {item:{quantity:8}, source:{viewId:'material', key:'铁矿', expectedLease:'lease.material.1'}});
    assert.strictEqual(material.viewId, 'material');
    assert.strictEqual(material.slot.collectionKey, '铁矿');
    assert.strictEqual(material.slot.slotLease, 'lease.material.1');
});

test('presenters reject missing explicit ports before touching authority', () => {
    assert.throws(() => new Pages.SettlementPresenter({}), /document, components, and host/);
    assert.throws(() => new Pages.HelpPresenter({}), /document, components, and host/);
    assert.throws(() => new Pages.SpaceOrganizerPresenter({}), /presentation adapters and host/);
});

test('physical Inventory adapter owns initial windows while preserving the current request', () => {
    let coordinator = null, applied = 0, callbackResult = null, physicalOptions = null;
    function FakeCoordinator(options) {
        this.options = options; this.resets = []; this.closed = 0; this.opened = 0;
        coordinator = this;
    }
    FakeCoordinator.prototype.close = function() { this.closed++; };
    FakeCoordinator.prototype.resetWindow = function(containerId, offset, limit, filterKey) {
        this.resets.push({containerId, offset, limit, filterKey}); return true;
    };
    const sourceSurface = {capacity:290, slots:[{physicalSlot:0}]};
    FakeCoordinator.prototype.open = function(callback) {
        this.opened++; callback({success:true, surface:sourceSurface});
    };
    const request = function() {};
    const adapter = Runtime.createPhysicalInventoryAdapter({
        inventoryRuntime:{InventoryCoordinator:FakeCoordinator,
            readPhysicalInventorySurface:function(actualRequest, options) {
                assert.strictEqual(actualRequest, request); physicalOptions = options; return 'call.1';
            }},
        request, owner:{panelInstanceId:'panel.npc.current'},
        onStateChange:function() {}, onApplied:function(result) {
            applied++; assert.strictEqual(result.success, true);
        }
    });
    assert.strictEqual(adapter.refresh(result => { callbackResult = result; }), true);
    assert.deepStrictEqual(coordinator.options.requests, [
        {containerId:'背包', offset:0, limit:50, filterKey:'all'},
        {containerId:'战备箱', offset:0, limit:40, filterKey:'all'}
    ]);
    assert.deepStrictEqual(coordinator.resets, []);
    assert.strictEqual(coordinator.closed, 0);
    assert.strictEqual(coordinator.opened, 1);
    assert.strictEqual(applied, 1);
    assert.strictEqual(callbackResult.success, true);
    coordinator.options.readPhysicalSurface(function() { return true; }, function() {});
    assert.strictEqual(physicalOptions.expectedPanel, 'npcshop');
    assert.strictEqual(physicalOptions.expectedPanelInstanceId, 'panel.npc.current');
    const receipt = adapter.getReceipt();
    sourceSurface.slots[0].physicalSlot = 9; receipt.slots[0].physicalSlot = 7;
    assert.strictEqual(adapter.getReceipt().slots[0].physicalSlot, 0);
    adapter.close();
    assert.strictEqual(coordinator.closed, 1);
    assert.strictEqual(adapter.getReceipt(), null);
});

test('physical Inventory adapter resets a new session atomically without changing remembered pages', () => {
    let coordinator = null;
    function FakeCoordinator(options) {
        this.requests = JSON.parse(JSON.stringify(options.requests));
        this.opened = false;
        this.configurations = [];
        coordinator = this;
    }
    FakeCoordinator.prototype.debugState = function() { return {opened:this.opened}; };
    FakeCoordinator.prototype.getRequest = function(containerId) {
        return this.requests.filter(request => request.containerId === containerId)[0] || null;
    };
    FakeCoordinator.prototype.configureRequests = function(requests) {
        if (this.opened) return false;
        this.configurations.push(JSON.parse(JSON.stringify(requests)));
        this.requests = JSON.parse(JSON.stringify(requests));
        return true;
    };
    FakeCoordinator.prototype.close = function() { this.opened = false; };
    FakeCoordinator.prototype.open = function() { this.opened = true; };
    const adapter = Runtime.createPhysicalInventoryAdapter({
        inventoryRuntime:{InventoryCoordinator:FakeCoordinator,
            readPhysicalInventorySurface:function() {}},
        request:function() {}, owner:{panelInstanceId:'panel.npc.reset'}
    });
    coordinator.requests[0] = {containerId:'背包', offset:0, limit:30, filterKey:'consumable',
        filterSpec:{branch:'category', major:'consumable'}};
    coordinator.requests[1] = {containerId:'战备箱', offset:40, limit:20, filterKey:'weapon',
        filterSpec:{branch:'category', major:'weapon'}};
    assert.strictEqual(adapter.resetSession(), true);
    assert.deepStrictEqual(coordinator.configurations, [[
        {containerId:'背包', offset:0, limit:50, filterKey:'all'},
        {containerId:'战备箱', offset:40, limit:40, filterKey:'all'}
    ]]);
    coordinator.open();
    assert.strictEqual(adapter.resetSession(), false);
    assert.strictEqual(coordinator.configurations.length, 1);
});

test('physical Inventory adapter exposes one factory and rejects incomplete dependencies', () => {
    assert.strictEqual(Runtime.PhysicalInventoryAdapter, undefined);
    assert.throws(() => Runtime.createPhysicalInventoryAdapter({}),
        /physical Inventory dependencies are required/);
});

test('NPC facade delegates active secondary pages and uses direct trade without settlement overlay', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'launcher', 'web', 'modules', 'npcshop.js'), 'utf8');
    const presenterSource = fs.readFileSync(path.join(__dirname, '..', 'launcher', 'web', 'modules', 'npcshop-secondary-pages.js'), 'utf8');
    assert(!source.includes('NpcShopSecondaryPages.SettlementPresenter'));
    assert(!source.includes('openSettlement'));
    assert(source.includes('NpcShopSecondaryPages.HelpPresenter'));
    assert(source.includes('NpcShopSecondaryPages.SpaceOrganizerPresenter'));
    const facadeLines = source.split(/\r?\n/).length;
    assert(facadeLines <= 1040, 'npcshop.js exceeds the current WB112 budget: ' + facadeLines + '/1040');
    assert(!source.includes('function renderSettlementLines'));
    assert(!source.includes('function renderSpaceGrid'));
    assert(!/Bridge\.send|RequestMux|InventoryCoordinator/.test(presenterSource), 'presenters must not own transport or authority');
});

test('mounted quantity actions use the live draft controller', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'launcher', 'web', 'modules', 'npcshop.js'), 'utf8');
    const presenterSource = fs.readFileSync(path.join(__dirname, '..', 'launcher', 'web', 'modules', 'npcshop-secondary-pages.js'), 'utf8');
    assert(presenterSource.includes("self._ports.onPurchaseMaximum(st.key)"));
    assert(presenterSource.includes("self._ports.onSetQuantity(st.kind, st.key, val)"));
    assert(presenterSource.includes("onSetQuantity:requirePort(options, 'onSetQuantity')"));
    assert(source.includes("setIntentQuantity(kind, id, qty, 'live')"));
    assert(source.includes("NpcShopRuntime.setDraftQuantity(kind, line, quantity, reason || 'live')"));
    assert(presenterSource.includes('data-live-qty-max'));
    assert(source.includes('onPurchaseMaximum:usePurchaseMaximum'));
    assert(!presenterSource.includes('onAdjust'));
});

test('pending quotes reuse interactive rows and an authoritative rollback restores an edited control', () => {
    const presenter = Pages.SettlementPresenter.prototype;
    let painted = 0, value = 6;
    const record = {remove:{}, control:{
        setDisabled(disabled) { this.disabled = disabled; },
        setPresetMax(maximum) { this.preset = maximum; return true; },
        getValue() { return value; },
        update(state) { painted++; value = state.value; this.disabled = state.disabled; }
    }};
    const view = {_lineRecords:{purchase:{0:record}, sale:{}}, _organizeButton:{}, _lockLine:presenter._lockLine};
    presenter._setLineQuantity(record, 30, 24, 6, false);
    assert(presenter.lockExistingDraft.call(view, {purchases:{0:{}}, sales:{}}));
    assert(record.control.disabled && record.remove.disabled && view._organizeButton.disabled);
    presenter._setLineQuantity(record, 30, 24, 6, false);
    presenter._lockLine(record, false);
    assert.strictEqual(painted, 1);
    assert.strictEqual(record.control.disabled, false);
    assert(!presenter.lockExistingDraft.call(view, {purchases:{1:{}},sales:{}}));
    value = 5;
    presenter._setLineQuantity(record, 30, 24, 6, false);
    presenter._setLineQuantity(record, 30, 23, 6, false);
    assert.strictEqual(painted, 2);
    assert.strictEqual(record.control.preset, 23);
    assert.strictEqual(value, 6);
});

test('NPC secondary inspection survives write locks and releases every removed binding', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'launcher', 'web', 'modules', 'npcshop.js'), 'utf8');
    const presenterSource = fs.readFileSync(path.join(__dirname, '..', 'launcher', 'web', 'modules', 'npcshop-secondary-pages.js'), 'utf8');
    assert(presenterSource.includes('record.row.tabIndex = 0'));
    assert(presenterSource.includes('record.tooltipBinding = bindOwnedTooltip'));
    assert(presenterSource.includes('if (record.tooltipBinding) record.tooltipBinding.destroy();'));
    assert(presenterSource.includes('this._tooltip.releaseTree(grid)'));
    assert(presenterSource.includes('this._tooltip.releaseTree(this.root)'));
    assert(source.includes('requestTooltip:request'));
    assert(source.includes('tooltip:_tooltipScope || PanelTooltip'));
});

test('purchase line total matches AS2 permille rounding and drift guard detects price changes', () => {
    assert.strictEqual(Pages.computePurchaseLineTotal({basePrice:101, unitPrice:85}, 2, 850), 171);
    assert.strictEqual(Pages.computePurchaseLineTotal({basePrice:101, unitPrice:85}, 1, 850), 85);
    assert.strictEqual(Pages.computePurchaseLineTotal({unitPrice:120}, 3, null), 360);
    const expected = Pages.captureDirectQuote(
        {purchases:[{catalogIndex:1, quantity:1}], sales:[]},
        {'1':{item:{catalogIndex:1, basePrice:100, unitPrice:100}, quantity:1}},
        {},
        null,
        {buyRatePermille:1000, catalog:[{catalogIndex:1, basePrice:100, unitPrice:100}]}
    );
    assert.strictEqual(expected.buyTotal, 100);
    assert.strictEqual(Pages.describeQuoteDrift(expected, {
        buyTotal:100,
        purchaseLines:[{catalogIndex:1, quantity:1, total:100}],
        saleLines:[]
    }), '');
    const drift = Pages.describeQuoteDrift(expected, {
        buyTotal:200,
        purchaseLines:[{catalogIndex:1, quantity:1, total:200}],
        saleLines:[]
    });
    assert(drift.includes('100') && drift.includes('200'), 'expected drift message to name both totals: ' + drift);
    const driftedModel = Pages.settlementViewModel(
        {canCommit:true, saleLines:[]},
        {driftNotice:drift},
        String
    );
    assert.strictEqual(driftedModel.status, '报价已更新 · 请确认');
    assert.strictEqual(driftedModel.context, drift);

    const unknownSale = Pages.captureDirectQuote(
        {purchases:[], sales:[{source:{containerId:'背包', slot:3}, scope:'slot', quantity:1}]},
        {}, {'bag:3':{item:{name:'药剂'}, quantity:1}}, null, {}
    );
    const quotedSale = {buyTotal:0, sellTotal:25, purchaseLines:[],
        saleLines:[{sourceIdentity:'bag:3', itemName:'药剂', scope:'slot', quantity:1, total:25}]};
    assert(Pages.describeQuoteDrift(unknownSale, quotedSale).includes('出售价格已核定'));
    assert.strictEqual(Pages.describeQuoteDrift(unknownSale, quotedSale, {allowUnknownSalePrice:true}), '');
    unknownSale.saleLines['bag:3'].knownTotal = 20;
    assert(Pages.describeQuoteDrift(unknownSale, quotedSale, {allowUnknownSalePrice:true}).includes('出售报价已变化'));
});

test('same-name expansion exempts only its own quantity, never another slot or material', () => {
    const payload = {sales:[
        {source:{containerId:'背包', slot:0}, scope:'same_name', policy:'plain_only'},
        {source:{containerId:'背包', slot:3}, scope:'slot', quantity:5},
        {source:{viewId:'material', key:'石'}, scope:'slot', quantity:2}
    ]};
    const intents = {'bag:0':{item:{name:'枪'}}, 'bag:3':{item:{name:'药剂', sellPrice:50}},
        'material:石':{item:{name:'石', sellPrice:10}}};
    const bulk = {sourceIdentity:'bag:0', scope:'same_name', itemName:'枪', quantity:2, total:500};
    const slot = {sourceIdentity:'bag:3', scope:'slot', itemName:'药剂', quantity:5, total:250};
    const material = {sourceIdentity:'material:石', scope:'slot', itemName:'石', quantity:2, total:20};
    const drift = (lines, quick=false, total=lines.reduce((sum,x)=>sum+x.total,0)) => Pages.describeQuoteDrift(
        Pages.captureDirectQuote(payload, {}, intents), {saleLines:lines,sellTotal:total},
        {allowUnknownSalePrice:quick});
    const valid = [material,bulk,slot];
    assert.strictEqual(drift(valid), '');
    for (const quick of [false,true]) {
        assert(drift([bulk,{...slot,total:175},material],quick).includes('出售报价已变化'));
        for (const change of [{sourceIdentity:'bag:9'},{scope:'same_name'},{quantity:1},{itemName:'其他'}]) {
            assert(drift([bulk,material,{...slot,...change}],quick),JSON.stringify(change));
        }
        assert(drift([bulk,slot],quick));
        assert(drift([bulk,slot,slot],quick));
        assert(drift([bulk,material,slot,{...slot,sourceIdentity:'bag:8'}],quick));
        assert(drift([{...bulk,sourceIdentity:'bag:1'},slot,material],quick));
        assert(drift(valid,quick,771));
    }
    delete intents['bag:3'].item.sellPrice;
    assert(drift(valid).includes('出售价格已核定'));
    assert.strictEqual(drift(valid,true), '');
    assert(drift([bulk,slot,{...material,total:10}],true).includes('出售报价已变化'));
});

test('live trade bar focuses selected item with slider, removes adjust-draft and detail buttons, and computes slider max', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'launcher', 'web', 'modules', 'npcshop.js'), 'utf8');
    const presenterSource = fs.readFileSync(path.join(__dirname, '..', 'launcher', 'web', 'modules', 'npcshop-secondary-pages.js'), 'utf8');
    assert(presenterSource.includes('data-live-qty-slider'));
    assert(presenterSource.includes('data-live-qty-input'));
    assert(presenterSource.includes('npcshop-intent-qty'));
    assert(!presenterSource.includes('npcshop-live-draft'));
    assert(!presenterSource.includes('data-live-detail'));
    assert(!presenterSource.includes('明细核对'));
    assert(!presenterSource.includes('<summary>调整数量</summary>'));
    assert(source.includes('focusIntent('));
    assert(source.includes('ensureValidFocus('));
    assert(source.includes('NpcShopRuntime.setDraftQuantity(kind, line, quantity, reason || \'live\')'));
    assert.strictEqual(Pages.intentQuantityBadgeText('purchase', {quantity:7}), '×7');
    assert.strictEqual(Pages.intentQuantityBadgeText('purchase', {quantity:24}), '×24');
    assert.strictEqual(Pages.intentQuantityBadgeText('purchase', {quantity:999}), '×999');
    assert.strictEqual(Pages.intentQuantityBadgeText('purchase', {quantity:1000}), '1k');
    assert.strictEqual(Pages.intentQuantityBadgeText('purchase', {quantity:1500}), '1.5k');
    assert.strictEqual(Pages.intentQuantityBadgeText('purchase', {quantity:12500}), '1.2万');
    assert.strictEqual(Pages.intentQuantityBadgeText('purchase', {quantity:999999}), '99万');
    assert.strictEqual(Pages.intentQuantityBadgeText('sale', {scope:'same_name', quantity:1}), '全售');
    // Slider max uses item authority cap independently so dragging one item never locks another item's slider.
    assert(presenterSource.includes('is-insufficient'));
    assert(presenterSource.includes('over-budget'));
    assert.strictEqual(Pages.computeLiveSliderMax('purchase', '1',
        {quantity:1, maxQuantity:50, item:{basePrice:101, unitPrice:85}},
        {'1':{quantity:1, maxQuantity:50, item:{basePrice:101, unitPrice:85}}},
        {}, 0, 850), 50);
    assert.strictEqual(Pages.computeLiveSliderMax('purchase', '1',
        {quantity:1, maxQuantity:999999, item:{basePrice:8000, unitPrice:8000}},
        {'0':{quantity:1501, maxQuantity:999999, item:{basePrice:1000, unitPrice:1000}}, '1':{quantity:1, maxQuantity:999999, item:{basePrice:8000, unitPrice:8000}}},
        {}, 1501095, 1000), 999999);
});

test('budget estimates use the whole discounted line, including zero, free and capped items', () => {
    const mp = {basePrice:50, unitPrice:48};
    assert.strictEqual(Pages.budgetHint(mp, 970, 96, 999999), 1);
    assert.strictEqual(Pages.budgetHint(mp, 970, 97, 999999), 2);
    assert.strictEqual(Pages.budgetHint(mp, 970, 47, 999999), 0);
    assert.strictEqual(Pages.budgetHint(mp, 970, 5000, 4), 4);
    assert.strictEqual(Pages.budgetHint(mp, 0, 0, 999999), 999999);
    assert.strictEqual(Pages.budgetHint({basePrice:0}, 970, -1, 500), 0);
    assert.strictEqual(Pages.budgetHint({}, 970, 200, 50), null);
    assert.strictEqual(Pages.budgetHint(mp, null, 200, 50), null);
    for (const price of [0, 1, 50, 101, 5000]) {
        for (const rate of [0, 700, 970, 1000]) {
            for (let budget = 0; budget < 1000; budget += 13) {
                let last = 0;
                while (last < 37 && Math.floor(price * (last + 1) * rate / 1000) <= budget) last++;
                assert.strictEqual(Pages.budgetHint({basePrice:price}, rate, budget, 37), last);
            }
        }
    }
});

test('only complete cart bounds can fill a quantity, even when the original draft cannot commit', () => {
    const purchases = {3:{catalogIndex:3, item:{itemName:'药剂'}, quantity:3, maxQuantity:999999}};
    const sales = {'bag:2':{item:{name:'短刀'}, scope:'same_name'}};
    const row = {catalogIndex:3, quantity:3, itemName:'药剂', purchaseLimit:999999,
        maxAffordable:8, maxByCapacity:2, maxPurchasable:2, limitingReason:'inventory_full'};
    const quote = {success:true, tradeToken:'opaque', canCommit:false, purchaseLines:[row],
        saleLines:[{sourceIdentity:'bag:2', scope:'same_name', itemName:'短刀', quantity:4}]};
    const read = q => Runtime.purchaseBounds(q, purchases, sales);
    assert.deepStrictEqual(read(quote)[3], {quantity:2, reason:'inventory_full'});
    assert.strictEqual(read(quote).tradeToken, undefined);
    for (const bad of [{catalogIndex:4},{itemName:'短刀'},{quantity:1},{maxPurchasable:0},
        {maxPurchasable:-1,maxByCapacity:-1},{maxPurchasable:1.5,maxByCapacity:1.5},
        {purchaseLimit:100},{maxAffordable:1000000},{maxByCapacity:null}]) {
        assert.strictEqual(read({...quote, purchaseLines:[{...row,...bad}]}), null);
    }
    for (const bad of [{tradeToken:''},{saleLines:[]},{purchaseLines:[row,row]},{canCommit:true},
        {saleLines:[{...quote.saleLines[0],scope:'slot'}]}]) assert.strictEqual(read({...quote,...bad}), null);
});

test('unchanged settlement rows refresh their quotes without reading layout; a reorder preserves scroll', () => {
    const a = {row:{}, position:0, variant:'purchase'}, b = {row:{}, position:1, variant:'purchase'};
    const list = {children:[a.row,b.row], querySelector:() => null, scrollLeft:7,
        insertBefore(row, next) {
            this.children.splice(this.children.indexOf(row),1);
            this.children.splice(next ? this.children.indexOf(next) : this.children.length,0,row);
        }};
    let top = 42, scrollReads = 0;
    Object.defineProperty(list,'scrollTop',{get() { scrollReads++; return top; }, set(value) { top=value; }});
    const presenter = Pages.SettlementPresenter.prototype;
    const view = {_lineRecords:{purchase:{1:a,2:b}}, root:{querySelector:() => list},
        _lineVariant:presenter._lineVariant, _updateLineRecord(record, kind, line) { record.total=line.total; }};
    const intents = {1:{}, 2:{}};
    presenter._renderLines.call(view,'purchase',[{catalogIndex:1,total:10},{catalogIndex:2,total:20}],intents,{});
    assert.deepStrictEqual([a.total,b.total,scrollReads],[10,20,0]);
    presenter._renderLines.call(view,'purchase',[{catalogIndex:2,total:21},{catalogIndex:1,total:11}],intents,{});
    assert.deepStrictEqual(list.children,[b.row,a.row]);
    assert.deepStrictEqual([a.total,b.total,a.position,b.position,scrollReads,top,list.scrollLeft],[11,21,1,0,1,42,7]);
});

test('a quoted account credit displays its exact destination; an unquoted draft carries no promised credit', () => {
    const p=Pages.SettlementPresenter.prototype;
    const view={_ports:{iconHtml:()=>'',onPurchaseBounds(){}},_setLineQuantity(){},_lockLine(){},_bindLineInspection(){}};
    const record={row:{setAttribute(){}},name:{},icon:{},total:{},bound:{}};
    const intent={quantity:1,maxQuantity:10};
    const line={itemName:'K点',displayName:'K点',quantity:1,total:50,unitPrice:50,purchaseLimit:10,maxPurchasable:10,destinationView:'scalar'};
    p._updateLineRecord.call(view,record,'purchase',line,intent,{});
    assert(record.total.textContent.includes('直接计入K点'));
    p._updateLineRecord.call(view,record,'purchase',{...line,itemName:'技能点'},intent,{});
    assert(record.total.textContent.includes('直接计入技能点'));
    p._updateLineRecord.call(view,record,'purchase',line,intent,{unquoted:true});
    assert.strictEqual(record.total.textContent,'待核算');
});

process.stdout.write('NPC secondary pages: ' + passed + '/' + passed + ' passed\n');
