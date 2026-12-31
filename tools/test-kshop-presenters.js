#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ItemFilter = require('../launcher/web/modules/item-filter.js');
const Catalog = require('../launcher/web/modules/kshop-catalog-presenter.js');
const Cart = require('../launcher/web/modules/kshop-cart-controller.js');
const Tooltip = require('../launcher/web/modules/kshop-tooltip-presenter.js');
const Owned = require('../launcher/web/modules/kshop-owned-inventory-presenter.js');
const Runtime = require('../launcher/web/modules/kshop-runtime.js');
const ProcurementNavigation = require('../launcher/web/modules/kshop-procurement-navigation.js');

let passed = 0;
function test(name, fn) {
    fn();
    passed++;
    process.stdout.write(`ok ${passed} - ${name}\n`);
}

const catalog = [
    {idx:1, item:'knife', displayname:'短刀', majorType:'武器', subType:'刀', type:'常规', level:5, price:20},
    {idx:2, item:'potion', displayname:'药剂', majorType:'消耗品', subType:'药剂', type:'补给', level:1, price:3},
    {idx:3, item:'badge', displayname:'徽章', majorType:'收集品', subType:'套装', type:'专柜', level:1, price:8,
        setId:'vanguard', setName:'先遣队'}
];

test('catalog stackability is domain-specific', () => {
    assert.strictEqual(Catalog.isStackable(catalog[0]), false);
    assert.strictEqual(Catalog.isStackable(catalog[1]), true);
    assert.strictEqual(Catalog.isStackable(catalog[2]), true);
});

test('catalog lock combines forward and reverse levels', () => {
    assert.strictEqual(Catalog.isLocked(catalog[0], 3, 1), true);
    assert.strictEqual(Catalog.isLocked(catalog[0], 3, 2), false);
});

test('catalog lookup accepts numeric wire ids without owning the array', () => {
    assert.strictEqual(Catalog.findCatalogItem(catalog, '2'), catalog[1]);
    assert.strictEqual(Catalog.findCatalogItem(catalog, 99), null);
});

test('catalog tree exposes category, set and curated branches', () => {
    const tree = Catalog.buildCategoryTree(catalog, ItemFilter);
    assert.deepStrictEqual(tree.children.map(node => node.id), ['category', 'set', 'curated']);
    assert.strictEqual(tree.count, 3);
});

test('catalog matcher handles root, category, set and curated paths', () => {
    assert.strictEqual(Catalog.matchesCategory(catalog[0], [], ItemFilter), true);
    assert.strictEqual(Catalog.matchesCategory(catalog[0], ['category', 'weapon'], ItemFilter), true);
    assert.strictEqual(Catalog.matchesCategory(catalog[2], ['set'], ItemFilter), true);
    assert.strictEqual(Catalog.matchesCategory(catalog[1], ['curated', '补给'], ItemFilter), true);
    assert.strictEqual(Catalog.matchesCategory(catalog[0], ['curated', '补给'], ItemFilter), false);
});

test('catalog search only matches the player-facing name with lowercase field priority', () => {
    const item = {displayname:'测试 Mk II', displayName:'备用名', item:'private-item', id:'entry-c1'};
    assert(Catalog.matchesSearch(item, '  MK ii '));
    for (const query of ['private', 'entry-c1', '备用名']) assert(!Catalog.matchesSearch(item, query));
    assert(Catalog.matchesSearch({displayName:'备用名', item:'secret'}, '备用'));
    assert(!Catalog.matchesSearch({item:'secret', name:'secret'}, 'secret'));
    assert(Catalog.matchesSearch(item, '  '));
});

test('catalog activation is single-click add while drag remains an independent offer path', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'launcher', 'web', 'modules', 'kshop-catalog-presenter.js'), 'utf8');
    assert.match(source, /dispatchAdd\(item, 'single_click'\)/);
    assert.doesNotMatch(source, /addEventListener\('dblclick'/);
    assert.match(source, /addEventListener\('contextmenu'/);
    assert.match(source, /consumeDragClick/);
});

test('settlement edit gate does not overwrite QuantityControl bounds', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'launcher', 'web', 'modules', 'kshop-views.js'), 'utf8');
    assert.match(source, /remove\.disabled = !editable/);
    assert.doesNotMatch(source, /querySelectorAll\('button'\)[\s\S]{0,160}disabled = !editable/);
});

test('cart payload is normalized and detached from authority state', () => {
    const source = [{idx:'2', qty:'4'}];
    const payload = Cart.buildPayload(source);
    assert.deepStrictEqual(payload, [{idx:2, qty:4}]);
    payload[0].qty = 9;
    assert.strictEqual(source[0].qty, '4');
});

test('cart add merges stackables and rejects duplicate singles', () => {
    assert.deepStrictEqual(Cart.addItem([{idx:2, qty:2}], 2, 3, true).cart, [{idx:2, qty:5}]);
    const duplicate = Cart.addItem([{idx:1, qty:1}], 1, 1, false);
    assert.strictEqual(duplicate.changed, false);
    assert.strictEqual(duplicate.error, 'duplicate_single');
});

test('cart quantity changes are immutable and remove at zero', () => {
    const source = [{idx:2, qty:2}];
    const adjusted = Cart.adjustItem(source, 2, -2, false);
    assert.deepStrictEqual(adjusted.cart, []);
    assert.deepStrictEqual(source, [{idx:2, qty:2}]);
    assert.deepStrictEqual(Cart.setItemQuantity(source, 2, 7).cart, [{idx:2, qty:7}]);
});

test('typed cart quantity clamps explicit zero to one and restores invalid drafts', () => {
    for (const value of ['', '  ', 'abc', '1.5', '2e3']) assert.strictEqual(Cart.parseQuantityInput(value, 5), null);
    assert.strictEqual(Cart.parseQuantityInput('0', 5), 1);
    assert.strictEqual(Cart.parseQuantityInput('-3', 5), 1);
    assert.strictEqual(Cart.parseQuantityInput('003', 5), 3);
    assert.strictEqual(Cart.parseQuantityInput('9999999999999', 5), 5);
    assert.strictEqual(Cart.parseQuantityInput('2', 0), null);
});

test('cart totals ignore catalog entries that disappeared', () => {
    assert.strictEqual(Cart.quantity([{idx:1, qty:2}, {idx:2, qty:4}]), 6);
    assert.strictEqual(Cart.total([{idx:2, qty:4}, {idx:99, qty:8}], id => Catalog.findCatalogItem(catalog, id)), 12);
});

test('checkout preview requires the complete v1 authority envelope', () => {
    const valid = {success:true, v:1, checkoutToken:'token', purchaseLines:[], canCommit:true,
        total:3, balance:10, projectedBalance:7, blockingError:''};
    assert.strictEqual(Cart.validPreview(valid), true);
    assert.strictEqual(Cart.validPreview({...valid, checkoutToken:''}), false);
    assert.strictEqual(Cart.validPreview({...valid, projectedBalance:'bad'}), false);
});

test('cart controller emits replacement intent and never owns authority', () => {
    let authority = [];
    let dirty = 0;
    const controller = new Cart.CartController({
        state:{
            getCart:() => authority,
            findCatalogItem:id => Catalog.findCatalogItem(catalog, id),
            isStackable:Catalog.isStackable,
            isLocked:() => false,
            canEdit:() => true,
            canStartWrite:() => true
        },
        intent:{
            replaceCart:next => { authority = next; },
            markDirty:() => { dirty++; },
            refreshControls:() => {},
            toast:() => {}, playCue:() => {}
        }
    });
    assert.strictEqual(controller.addCatalogIntent(2, 3), true);
    assert.deepStrictEqual(authority, [{idx:2, qty:3}]);
    assert.strictEqual(dirty, 1);
    controller.adjust(2, -1, false);
    assert.deepStrictEqual(authority, [{idx:2, qty:2}]);
    assert.strictEqual(dirty, 2);
});

test('owned slot refs preserve lease and physical identity', () => {
    assert.deepStrictEqual(Owned.ownedSlotRef('背包', {
        physicalSlot:'4', slotLease:'lease-4', occupied:true, item:{name:'药剂'}
    }), {containerId:'背包', slot:4, expectedLease:'lease-4', occupied:true, item:{name:'药剂'}});
});

test('owned snapshot presentation distinguishes lock, filter and capacity', () => {
    assert.deepStrictEqual(Owned.presentationForSnapshot('战备箱', {
        accessibleCapacity:0, filterKey:'all', slots:[], capacity:0
    }), {emptyText:'战备箱尚未解锁', meta:'未解锁'});
    assert.deepStrictEqual(Owned.presentationForSnapshot('背包', {
        accessibleCapacity:3, filterKey:'weapon', slots:[{occupied:true}, {occupied:false}], capacity:20
    }), {emptyText:'当前分类暂无物品', meta:'1 / 20'});
});

test('tooltip keys naturally invalidate on lease changes', () => {
    const slot = {physicalSlot:7, slotLease:'a'};
    assert.strictEqual(Tooltip.ownedTooltipKey('背包', slot), '背包:7:a');
    slot.slotLease = 'b';
    assert.strictEqual(Tooltip.ownedTooltipKey('背包', slot), '背包:7:b');
});

test('tooltip fact models use canonical presentation fields only', () => {
    assert.deepStrictEqual(Tooltip.catalogBasicFacts({displayname:'短刀', level:0}, true), {
        name:'短刀', type:'', subtype:'', level:'0', price:'0', locked:true
    });
    assert.deepStrictEqual(Tooltip.ownedBasicFacts({
        name:'rule.potion', displayName:'药剂', icon:'icon.potion',
        quantity:'3', enhancementLevel:'0'
    }), {
        name:'药剂', type:'物品', quantity:3, enhancementLevel:0
    });
    assert.strictEqual(Tooltip.ownedBasicFacts({
        name:'rule.potion', icon:'icon.potion'
    }).name, '未知物品');
    assert.strictEqual(Tooltip.ownedRichIconKey(
        {name:'rule.potion',icon:'icon.snapshot'}, {}), 'icon.snapshot');
    assert.strictEqual(Tooltip.ownedRichIconKey(
        {name:'rule.potion',icon:'icon.snapshot'}, {iconName:'icon.tooltip'}), 'icon.tooltip');
    assert.strictEqual(Tooltip.ownedRichIconKey(
        {name:'rule.potion'}, {}), '');
});

test('owned presenters never alias internal name into display or icon identity', () => {
    const sources = [
        'kshop-tooltip-presenter.js',
        'kshop-owned-inventory-presenter.js'
    ].map(name => fs.readFileSync(path.join(
        __dirname, '..', 'launcher', 'web', 'modules', name), 'utf8')).join('\n');
    assert.doesNotMatch(sources, /displayName\s*\|\|\s*(?:slot\.)?item\.name/);
    assert.doesNotMatch(sources, /item\.icon\s*\|\|\s*item\.name/);
    assert.doesNotMatch(sources, /iconName\s*\|\|[^\n]*item\.name/);
});

test('tooltip balance metadata is confirmed-only and player-facing', () => {
    const html = Tooltip.balanceMetaHtml({balanceSummary:{
        state:'confirmed', weightLayers:2, formula:1, level:20
    }});
    assert.match(html, /同级加权/);
    assert.match(html, /◆\+2/);
    assert.doesNotMatch(html, /DPS|合成强化|balance-tooltip-(?:label|dps|tags)/);
    assert.strictEqual(Tooltip.balanceMetaHtml({balanceSummary:{state:'review', weightLayers:8, formula:1, level:20}}), '');
    assert.strictEqual(Tooltip.balanceMetaHtml({balanceSummary:{state:'confirmed', weightLayers:'unknown', formula:1, level:20}}), '');
    assert.strictEqual(Tooltip.balanceMetaHtml({balanceSummary:{state:'confirmed', weightLayers:2, formula:2, level:20}}), '');
    assert.strictEqual(Tooltip.balanceMetaHtml({balanceSummary:{state:'confirmed', weightLayers:2, formula:1, level:20, averageDPS:88.04}}), '');
});

const protocolCatalog = [{
    idx:0,id:'catalog.alpha',item:'rule.alpha',type:'测试专柜',price:10,
    displayname:'展示 Beta',majorType:'消耗品',subType:'药剂',actionType:'',
    weaponType:'',setId:'',setName:'',setOrder:0,level:1,
    icon:'icon.gamma',maxQuantity:999999
}];
const FP_A = 'kpr1.0123456789abcdef.0';
const FP_B = 'kpr1.2222222222222222.0';
const protocolPurchased = [{
    purchasedIdx:0,item:'rule.alpha',displayname:'展示 Beta',
    icon:'icon.gamma',quantity:2,rowFingerprint:FP_A
}];
const protocolCart = [{idx:0,qty:1}];
const protocolLine = {
    catalogIndex:0,itemName:'rule.alpha',displayName:'展示 Beta',icon:'icon.gamma',
    quantity:1,unitPrice:10,total:10,maxQuantity:999999,maxAffordable:10,
    maxByCapacity:999999,maxPurchasable:10,itemKind:'stack'
};
const protocolBulk = {
    success:true,catalog:protocolCatalog,playerLevel:20,reverseLevel:0,kpoints:100,
    cart:[],cartAdjusted:false,purchased:protocolPurchased,purchasedToken:'shop.unit.1'
};
const protocolAuthority = {
    catalog:protocolCatalog,purchased:protocolPurchased,purchasedToken:'shop.unit.1',
    balance:100,cart:protocolCart
};
const protocolPreview = {
    success:true,v:1,checkoutToken:'kcheckout.unit.1',purchaseLines:[protocolLine],
    total:10,balance:100,projectedBalance:90,canCommit:true,blockingError:''
};

test('KShop protocol preserves an all-distinct identity triple', () => {
    const clean = Runtime.KShopProtocol.sanitizeBulkSnapshot(protocolBulk);
    assert.ok(clean);
    assert.deepStrictEqual(
        [clean.catalog[0].item,clean.catalog[0].displayname,clean.catalog[0].icon],
        ['rule.alpha','展示 Beta','icon.gamma']);
    assert.deepStrictEqual(
        [clean.purchased[0].item,clean.purchased[0].displayname,clean.purchased[0].icon],
        ['rule.alpha','展示 Beta','icon.gamma']);
});

test('historical carts keep every row in order; saves and checkout still require at most 40', () => {
    const catalog = Array.from({length:257}, (_, idx) => ({...protocolCatalog[0], idx}));
    const rows = catalog.map(({idx}) => ({idx, qty:1})).reverse();
    const snapshot = cart => Runtime.KShopProtocol.sanitizeBulkSnapshot({...protocolBulk, catalog, cart});
    for (const count of [40, 41, 233, 255, 256, 257]) {
        const cart = rows.slice(0, count);
        const original = JSON.stringify(cart);
        const read = snapshot(cart);
        if (count <= 256) assert.deepStrictEqual(read && read.cart, cart);
        else assert.strictEqual(read, null);
        assert.strictEqual(!!Runtime.KShopProtocol.normalizeRequest('saveCart', {cart}), count <= 40);
        assert.strictEqual(!!Runtime.KShopProtocol.normalizeRequest('checkoutPreview', {v:1, cart}), count <= 40);
        assert.strictEqual(JSON.stringify(cart), original);
    }
    for (const invalid of [[rows[0],rows[0]], [{idx:258,qty:1}], [{idx:0,qty:0}]]) {
        assert.strictEqual(snapshot(invalid), null);
    }
    const forty = rows.slice(0, 40);
    assert.deepStrictEqual(Cart.addItem(forty, rows[40].idx, 1, true, 999),
        {changed:false, error:'cart_line_limit', cart:forty});
    assert.strictEqual(Cart.addItem(forty, forty[0].idx, 1, true, 999).cart[0].qty, 2);
});

test('save failures preserve editable drafts, bound reads and never replay the same write', () => {
    for (const failure of ['not_sent', 'busy', 'synthetic_busy', 'busy_with_cause',
        'uncertain_busy', 'invalid_response', 'timeout', 'stale_state']) {
        const requests = [], timers = new Map(), failures = [];
        let cart = protocolCart.slice(), timerId = 0;
        const coordinator = new Runtime.KShopWriteCoordinator({
            getCart:() => cart,
            request:(cmd, payload, reply) => { requests.push({cmd, payload, reply}); },
            setTimer:fn => { timers.set(++timerId, fn); return timerId; },
            clearTimer:id => timers.delete(id), onSaveFailure:result => failures.push(result)
        });
        coordinator.open();
        coordinator.markCartChanged();
        const timer = timers.get(timerId);
        timers.delete(timerId);
        timer();
        assert.deepStrictEqual(requests.map(r => r.cmd), ['saveCart']);
        const local = failure === 'not_sent', busy = failure === 'busy';
        const response = {success:false, error:failure};
        if (local) Object.assign(response, {error:'invalid_payload', clientSynthetic:true});
        if (failure === 'synthetic_busy') Object.assign(response, {error:'busy', clientSynthetic:true});
        if (failure === 'busy_with_cause') Object.assign(response, {error:'busy', cause:'timeout'});
        if (failure === 'uncertain_busy') Object.assign(response, {error:'reconcile_required', cause:'busy'});
        requests[0].reply(response, local ? 'not_sent' : undefined);
        if (!local && !busy) {
            assert.deepStrictEqual(requests.map(r => r.cmd), ['saveCart', 'bulkQuery']);
            requests[1].reply(protocolBulk);
            assert.strictEqual(failures[0].cause, response.error);
            assert.deepStrictEqual(failures[0].originalResponse, response);
        }
        assert.strictEqual(failures.length, 1);
        assert.strictEqual(timers.size, 0);
        assert.strictEqual(requests.filter(r => r.cmd === 'saveCart').length, 1);
        assert.strictEqual(requests.filter(r => r.cmd === 'bulkQuery').length, local || busy ? 0 : 1);
        assert.ok(coordinator.canEditCart() && coordinator.debugState().dirty);
        cart = [];
        coordinator.markCartChanged();
        let closed;
        coordinator.close(r => { closed = r; });
        assert.strictEqual(requests.at(-1).cmd, 'saveCart');
        requests.at(-1).reply({success:true, cart:[], adjusted:false});
        assert.ok(closed.success);
        coordinator.forceClose();
    }
});

test('closing during an outstanding recovery read returns the editable draft without a second write', () => {
    const requests = [];
    let fire, closed;
    const coordinator = new Runtime.KShopWriteCoordinator({
        getCart:() => protocolCart, request:(cmd, payload, reply) => requests.push({cmd, reply}),
        setTimer:fn => { fire = fn; return 1; }, clearTimer:() => {}
    });
    coordinator.open();
    coordinator.markCartChanged();
    fire();
    requests[0].reply({success:false, error:'timeout'});
    coordinator.close(r => { closed = r; });
    requests[1].reply(protocolBulk);
    assert.deepStrictEqual(requests.map(r => r.cmd), ['saveCart','bulkQuery']);
    assert.strictEqual(closed.error, 'cart_not_saved');
    assert.strictEqual(closed.cause, 'timeout');
    assert.ok(coordinator.canEditCart());
});

test('KShop tooltip accepts optional Host document without loosening catalog identity', () => {
    const payload = {idx:0};
    const business = {success:true,descHTML:'完整说明',introHTML:'完整属性',
        itemName:'rule.alpha',displayname:'展示 Beta',iconName:'icon.gamma'};
    const route = {type:'panel_resp',panel:'kshop',panelInstanceId:'kshop.unit',
        cmd:'tooltip',callId:'tooltip.unit'};
    const sanitize = (value, request = payload) => Runtime.KShopProtocol.sanitizeResponse(
        'tooltip',request,Object.assign({},route,value),protocolAuthority);
    assert.deepStrictEqual(sanitize(business),business);
    const document = {version:1,title:'展示 Beta',sections:[
        {role:'body',runs:[{text:'完整说明'}]}
    ]};
    const withDocument = Object.assign({},business,{document});
    const clean = sanitize(withDocument);
    assert.deepStrictEqual(clean,withDocument);
    assert.notStrictEqual(clean.document,document);
    for (const invalidDocument of [null,undefined,[],1,true,'content']) {
        assert.strictEqual(sanitize(Object.assign({},business,{document:invalidDocument})),null);
    }
    for (const field of ['itemName','displayname','iconName']) {
        assert.strictEqual(sanitize(Object.assign({},withDocument,{[field]:'wrong.identity'})),null);
    }
    assert.strictEqual(sanitize(withDocument,{idx:1}),null);
    assert.strictEqual(sanitize(Object.assign({},withDocument,{extra:'forbidden'})),null);
    assert.deepStrictEqual(sanitize({success:false,error:'item_not_found'}),
        {success:false,error:'item_not_found'});
    assert.strictEqual(sanitize({success:false,error:'item_not_found',document}),null);
});

test('KShop protocol rejects request extras and wrong scalar types', () => {
    assert.strictEqual(Runtime.KShopProtocol.normalizeRequest('bulkQuery',{extra:true}),null);
    assert.strictEqual(Runtime.KShopProtocol.normalizeRequest(
        'checkoutCommit',{v:1,expectedCheckoutToken:7}),null);
    assert.strictEqual(Runtime.KShopProtocol.normalizeRequest(
        'checkoutPreview',{v:1,cart:[{idx:0,qty:'1'}]}),null);
});

test('KShop protocol rejects an extra catalog leaf', () => {
    const extra = JSON.parse(JSON.stringify(protocolBulk));
    extra.catalog[0].unexpected = true;
    assert.strictEqual(Runtime.KShopProtocol.sanitizeBulkSnapshot(extra),null);
});

test('KShop protocol rejects missing, blank and undefined identity fields', () => {
    for (const field of ['displayname','icon']) {
        const missing = JSON.parse(JSON.stringify(protocolBulk));
        delete missing.catalog[0][field];
        assert.strictEqual(Runtime.KShopProtocol.sanitizeBulkSnapshot(missing),null);
    }
    const blank = JSON.parse(JSON.stringify(protocolBulk));
    blank.catalog[0].displayname = '   ';
    assert.strictEqual(Runtime.KShopProtocol.sanitizeBulkSnapshot(blank),null);
    const undefinedIcon = JSON.parse(JSON.stringify(protocolBulk));
    undefinedIcon.catalog[0].icon = ' Undefined ';
    assert.strictEqual(Runtime.KShopProtocol.sanitizeBulkSnapshot(undefinedIcon),null);
    const blankInternal = JSON.parse(JSON.stringify(protocolBulk));
    blankInternal.catalog[0].item = '   ';
    assert.strictEqual(Runtime.KShopProtocol.sanitizeBulkSnapshot(blankInternal),null);
});

test('checkoutPreview keeps the authority cause when fixing another row would still block delivery', () => {
    const exercise = (kind, room, balance, blocking, canCommit, accepted) => {
        const duplicate = kind === 'duplicate', clipped = kind === 'clipped';
        const quantities = clipped ? [1,600000,600000] : [1,1];
        const names = duplicate ? ['A兵团制式套装改造图纸','A兵团制式套装改造图纸'] :
            clipped ? ['爱心勋章','A兵团制式套装改造图纸','A兵团制式套装改造图纸'] :
            ['爱心勋章','A兵团制式套装改造图纸'];
        const prices = clipped ? [1,1,1] : duplicate ? [1100,1100] : [2500,1100];
        const total = quantities.reduce((sum,q,i) => sum + q * prices[i], 0);
        const picks = quantities.map((q,i) => ({idx:i,qty:q}));
        const saved = JSON.stringify(picks);
        const catalog = names.map((n,i) => ({...protocolCatalog[0], idx:i, id:'reason.'+i, item:n,
            displayname:n, icon:n, price:prices[i], maxQuantity:clipped && i > 0 ? 999999 : 1}));
        const purchaseLines = names.map((n,i) => {
            const quantity = quantities[i], unitPrice = prices[i], maximum = catalog[i].maxQuantity;
            const affordable = Math.max(0, Math.min(maximum,Math.floor((balance-total+quantity*unitPrice)/unitPrice)));
            return {catalogIndex:i,itemName:n,displayName:n,icon:n,quantity,unitPrice,total:quantity*unitPrice,
                maxQuantity:maximum,maxAffordable:affordable,maxByCapacity:room?maximum:0,
                maxPurchasable:room?affordable:0,itemKind:!duplicate && i===0?'equipment':'information'};
        });
        const quote = {...protocolPreview,total,balance,projectedBalance:balance-total,canCommit,blockingError:blocking,purchaseLines};
        const result = Runtime.KShopProtocol.sanitizeResponse('checkoutPreview',{v:1,cart:picks},quote,
            {...protocolAuthority,catalog,balance,cart:picks});
        assert.strictEqual(!!result,accepted,JSON.stringify({kind,room,balance,blocking,canCommit}));
        assert.strictEqual(JSON.stringify(picks),saved);
    };
    exercise('mixed',false,100000,'inventory_full',false,true);
    exercise('mixed',false,100000,'destination_full',false,false);
    exercise('mixed',false,0,'insufficient_kpoints',false,true);
    exercise('mixed',false,0,'inventory_full',false,false);
    exercise('mixed',true,100000,'',true,true);
    exercise('mixed',true,100000,'inventory_full',false,false);
    exercise('duplicate',false,100000,'destination_full',false,true);
    exercise('duplicate',false,100000,'inventory_full',false,false);
    exercise('duplicate',true,100000,'',true,false);
    exercise('clipped',false,2000000,'destination_full',false,true);
    exercise('clipped',false,2000000,'inventory_full',false,true);
    exercise('clipped',false,2000000,'arbitrary_failure',false,false);
});


test('KShop protocol rejects near-match identity and wrong selector echo', () => {
    const near = JSON.parse(JSON.stringify(protocolPreview));
    near.purchaseLines[0].displayName = 'rule.alpha';
    assert.strictEqual(Runtime.KShopProtocol.sanitizeResponse(
        'checkoutPreview',{v:1,cart:protocolCart},near,protocolAuthority),null);
    const wrong = JSON.parse(JSON.stringify(protocolPreview));
    wrong.purchaseLines[0].catalogIndex = 1;
    assert.strictEqual(Runtime.KShopProtocol.sanitizeResponse(
        'checkoutPreview',{v:1,cart:protocolCart},wrong,protocolAuthority),null);
});

test('KShop protocol adopts only an authority-bounded saved cart', () => {
    const exact = {success:true,v:1,cart:protocolCart,adjusted:false};
    assert.deepStrictEqual(Runtime.KShopProtocol.sanitizeResponse(
        'saveCart',{cart:protocolCart},exact,protocolAuthority),exact);
    const clamped = {success:true,v:1,cart:[{idx:0,qty:1}],adjusted:true};
    const requested = {cart:[{idx:0,qty:2}]};
    assert.deepStrictEqual(Runtime.KShopProtocol.sanitizeResponse(
        'saveCart',requested,clamped,protocolAuthority),clamped);
    const increased = JSON.parse(JSON.stringify(clamped));
    increased.cart[0].qty = 3;
    assert.strictEqual(Runtime.KShopProtocol.sanitizeResponse(
        'saveCart',requested,increased,protocolAuthority),null);
    const wrongAdjusted = JSON.parse(JSON.stringify(clamped));
    wrongAdjusted.adjusted = false;
    assert.strictEqual(Runtime.KShopProtocol.sanitizeResponse(
        'saveCart',requested,wrongAdjusted,protocolAuthority),null);
    const added = JSON.parse(JSON.stringify(clamped));
    added.cart[0].idx = 1;
    assert.strictEqual(Runtime.KShopProtocol.sanitizeResponse(
        'saveCart',requested,added,protocolAuthority),null);
});

test('KShop protocol rejects a commit with the wrong balance postcondition', () => {
    const authority = Object.assign({},protocolAuthority,{preview:protocolPreview});
    const commit = {
        success:true,v:1,newBalance:89,delivered:[protocolLine],cart:[],
        purchased:protocolPurchased,purchasedToken:'shop.unit.1',catalog:protocolCatalog
    };
    assert.strictEqual(Runtime.KShopProtocol.sanitizeResponse(
        'checkoutCommit',{v:1,expectedCheckoutToken:'kcheckout.unit.1'},
        commit,authority),null);
});

test('KShop protocol binds refreshed checkout catalog to delivered identity and price', () => {
    const authority = Object.assign({},protocolAuthority,{preview:protocolPreview});
    const base = {
        success:true,v:1,newBalance:90,delivered:[protocolLine],cart:[],
        purchased:protocolPurchased,purchasedToken:'shop.unit.1',catalog:protocolCatalog
    };
    assert.ok(Runtime.KShopProtocol.sanitizeResponse(
        'checkoutCommit',{v:1,expectedCheckoutToken:'kcheckout.unit.1'},base,authority));
    for (const field of ['item','displayname','icon','price']) {
        const near = JSON.parse(JSON.stringify(base));
        near.catalog[0][field] = field === 'price' ? 11 : `near.${field}`;
        assert.strictEqual(Runtime.KShopProtocol.sanitizeResponse(
            'checkoutCommit',{v:1,expectedCheckoutToken:'kcheckout.unit.1'},near,authority),null);
    }
});

test('claim write coordinator treats every capacity zero-write rejection as definitive', () => {
    const isDefinitive = Runtime.KShopWriteCoordinator.prototype._isDefinitive;
    // 容量类零写拒绝（含情报收集项 destination_full）必须直接定论，不进 bulkQuery 对账。
    for (const error of ['inventory_full', 'destination_full', 'acquire_failed']) {
        assert.strictEqual(isDefinitive('claim', {success:false, error}), true);
    }
    assert.strictEqual(isDefinitive('claim', {success:false, error:'unknown_glitch'}), false);
    // stale_state/item_not_found 由 claim 流程显式走 reconcile 刷新待领取列表，不在白名单。
    assert.strictEqual(isDefinitive('claim', {success:false, error:'stale_state'}), false);
});

test('procurement navigation init binds the exact KShop catalog identity', () => {
    const target = Runtime.KShopProtocol.parseProcurementNavigationInit({
        navigationOrigin:'crafting_recipe', canReturnCraftingRecipe:true,
        panelInstanceId:'kshop-owner-1', preferredItemName:'兽王碎片',
        preferredCatalogIndex:12, preferredEntryId:'beast.fragment',
        preferredKShopCategory:'材料', returnRecipeCategory:'进阶防具',
        returnRecipeIndex:8
    });
    assert.deepStrictEqual(target, {
        panelInstanceId:'kshop-owner-1', preferredItemName:'兽王碎片',
        preferredCatalogIndex:12, preferredEntryId:'beast.fragment',
        preferredKShopCategory:'材料', returnRecipeCategory:'进阶防具',
        returnRecipeIndex:8
    });
    assert.strictEqual(Runtime.KShopProtocol.parseProcurementNavigationInit({
        navigationOrigin:'crafting_recipe', canReturnCraftingRecipe:true,
        panelInstanceId:'kshop-owner-1', preferredItemName:'兽王碎片',
        preferredCatalogIndex:12, preferredEntryId:'beast.fragment',
        preferredKShopCategory:'', returnRecipeCategory:'进阶防具',
        returnRecipeIndex:8
    }), null);
});

test('procurement return message and failure receipt are exact', () => {
    const message = Runtime.KShopProtocol.createReturnCraftingRecipeMessage({
        callId:'kshop-recipe-return-1', panelInstanceId:'kshop-owner-1'
    });
    assert.deepStrictEqual(message, {type:'panel', panel:'kshop',
        cmd:'return_crafting_recipe', callId:'kshop-recipe-return-1',
        panelInstanceId:'kshop-owner-1'});
    const failure = Object.assign({}, message, {
        type:'panel_resp', success:false, error:'stale_source'
    });
    assert.strictEqual(Runtime.KShopProtocol.validateReturnCraftingRecipeFailure(
        failure, {callId:message.callId,panelInstanceId:message.panelInstanceId}), true);
    assert.strictEqual(Runtime.KShopProtocol.validateReturnCraftingRecipeFailure(
        Object.assign({extra:true}, failure), {
            callId:message.callId,panelInstanceId:message.panelInstanceId}), false);
});

test('presenter modules contain no mux, bridge or authority coordinator', () => {
    const moduleNames = [
        'kshop-catalog-presenter.js', 'kshop-cart-controller.js',
        'kshop-tooltip-presenter.js', 'kshop-owned-inventory-presenter.js'
    ];
    for (const name of moduleNames) {
        const source = fs.readFileSync(path.join(__dirname, '..', 'launcher', 'web', 'modules', name), 'utf8');
        assert.doesNotMatch(source, /KShopRequestMux|KShopWriteCoordinator|InventoryCoordinator|Bridge\.send/);
    }
});

test('facade initializes after the documented module load order', () => {
    const InventoryRuntime = require('../launcher/web/modules/inventory-runtime.js');
    let registration = null;
    Object.assign(global, {
        KShopRequestMux:Runtime.KShopRequestMux,
        KShopWriteCoordinator:Runtime.KShopWriteCoordinator,
        InventoryRuntime,
        KShopCatalogPresenter:Catalog,
        KShopCartController:Cart,
        KShopTooltipPresenter:Tooltip,
        KShopOwnedInventoryPresenter:Owned,
        KShopProcurementNavigation:ProcurementNavigation,
        KShopClaimBatch:require('../launcher/web/modules/kshop-claim-batch.js'),
        Bridge:{on:() => {}, send:() => true},
        Panels:{register:(id, contract) => { registration = {id, contract}; }}
    });
    const facadePath = require.resolve('../launcher/web/modules/kshop.js');
    delete require.cache[facadePath];
    require(facadePath);
    assert.strictEqual(registration.id, 'kshop');
    assert.strictEqual(typeof registration.contract.create, 'function');
    assert.strictEqual(typeof registration.contract.onOpen, 'function');
    for (const key of ['KShopRequestMux', 'KShopWriteCoordinator', 'InventoryRuntime',
        'KShopCatalogPresenter', 'KShopCartController', 'KShopTooltipPresenter',
        'KShopOwnedInventoryPresenter', 'KShopProcurementNavigation',
        'KShopClaimBatch', 'Bridge', 'Panels']) delete global[key];
});

test('trade messages distinguish missing confirmation from a completed rollback', () => {
    for (const scope of ['claim', 'claimBatch', 'checkout']) {
        assert.match(Catalog.tradeMessage(scope, 'not_sent'), /未发出/);
        assert.match(Catalog.tradeMessage(scope, 'commit_pending'), /仍在确认/);
        assert.match(Catalog.tradeMessage(scope, 'not_committed'), /已恢复/);
        assert.doesNotMatch(Catalog.tradeMessage(scope, 'timeout'), /已刷新|已完成|已恢复/);
    }
});

test('KShop facade stays below the physical slimming gate', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'launcher', 'web', 'modules', 'kshop.js'), 'utf8');
    assert.ok(source.split(/\r?\n/).length < 1200);
    assert.doesNotMatch(source, /function (renderCatalogCard|bindCatalogTooltip|renderOwnedSlot|renderCartRow|requestCheckoutPreview)\s*\(/);
});

function claimPayload(fingerprint) {
    return {v:1, purchasedIdx:0, expectedPurchasedToken:'shop.unit.1',
        expectedRowFingerprint:fingerprint};
}

test('KShop protocol claim v1 requires the exact fingerprint triple binding', () => {
    assert.deepStrictEqual(Runtime.KShopProtocol.normalizeRequest('claim', claimPayload(FP_A)),
        claimPayload(FP_A));
    // 旧无 v 形状与永久 optional fingerprint 一律拒绝。
    assert.strictEqual(Runtime.KShopProtocol.normalizeRequest(
        'claim',{purchasedIdx:0,expectedPurchasedToken:'shop.unit.1'}),null);
    assert.strictEqual(Runtime.KShopProtocol.normalizeRequest(
        'claim',{v:1,purchasedIdx:0,expectedPurchasedToken:'shop.unit.1'}),null);
    assert.strictEqual(Runtime.KShopProtocol.normalizeRequest(
        'claim',claimPayload('kpr1.ZZZZZZZZZZZZZZZZ.0')),null);
    assert.strictEqual(Runtime.KShopProtocol.normalizeRequest(
        'claim',claimPayload('kpr1.0123456789abcdef.01')),null);
    assert.strictEqual(Runtime.KShopProtocol.normalizeRequest(
        'claim',Object.assign(claimPayload(FP_A),{replayOnly:true})),null);
});

test('KShop protocol claimBatch normalize gates the frozen ordered rows', () => {
    const payload = {v:1, batchOperationId:'kcb.unit.1',
        expectedPurchasedToken:'shop.unit.1', rows:[FP_A, FP_B]};
    assert.deepStrictEqual(Runtime.KShopProtocol.normalizeRequest('claimBatch', payload), payload);
    assert.strictEqual(Runtime.KShopProtocol.normalizeRequest(
        'claimBatch', Object.assign(payload, {replayOnly:true})), null);
    assert.strictEqual(Runtime.KShopProtocol.normalizeRequest(
        'claimBatch', Object.assign(payload, {rows:[FP_A, FP_A]})), null);
    assert.strictEqual(Runtime.KShopProtocol.normalizeRequest(
        'claimBatch', Object.assign(payload, {rows:[]})), null);
    assert.strictEqual(Runtime.KShopProtocol.normalizeRequest(
        'claimBatch', Object.assign(payload, {batchOperationId:'bad id!'})), null);
    const overflow = Object.assign({}, payload, {
        rows:Array.from({length:41}, (_, i) => 'kpr1.0123456789abcdef.' + i)
    });
    assert.strictEqual(Runtime.KShopProtocol.normalizeRequest('claimBatch', overflow), null);
});

test('KShop protocol sanitizePurchased requires a lexically valid rowFingerprint', () => {
    const missing = JSON.parse(JSON.stringify(protocolBulk));
    delete missing.purchased[0].rowFingerprint;
    assert.strictEqual(Runtime.KShopProtocol.sanitizeBulkSnapshot(missing), null);
    const malformed = JSON.parse(JSON.stringify(protocolBulk));
    malformed.purchased[0].rowFingerprint = 'kpr1.0123456789ABCDEF.0';
    assert.strictEqual(Runtime.KShopProtocol.sanitizeBulkSnapshot(malformed), null);
});

function duplicateAuthority() {
    const rows = [0, 1, 2].map(i => ({
        purchasedIdx:i, item:'rule.alpha', displayname:'展示 Beta',
        icon:'icon.gamma', quantity:1,
        rowFingerprint:'kpr1.aaaaaaaaaaaaaaaa.' + i
    }));
    return {catalog:protocolCatalog, purchased:rows, purchasedToken:'shop.unit.1',
        balance:100, cart:[]};
}

test('KShop protocol claim success rebases duplicate ordinals like the AS2 epoch', () => {
    const authority = duplicateAuthority();
    const payload = {v:1, purchasedIdx:0, expectedPurchasedToken:'shop.unit.1',
        expectedRowFingerprint:'kpr1.aaaaaaaaaaaaaaaa.0'};
    const rebased = [0, 1].map(i => ({
        purchasedIdx:i, item:'rule.alpha', displayname:'展示 Beta',
        icon:'icon.gamma', quantity:1,
        rowFingerprint:'kpr1.aaaaaaaaaaaaaaaa.' + i
    }));
    const business = {success:true, catalog:protocolCatalog, purchased:rebased,
        purchasedToken:'shop.unit.2'};
    const clean = Runtime.KShopProtocol.sanitizeResponse('claim', payload, business, authority);
    assert.ok(clean && clean.purchasedToken === 'shop.unit.2');
    // 旧 epoch ordinal 拒绝；survivor 未 rebase 的投影也拒绝。
    assert.strictEqual(Runtime.KShopProtocol.sanitizeResponse('claim',
        Object.assign({}, payload, {expectedRowFingerprint:'kpr1.aaaaaaaaaaaaaaaa.2'}),
        business, authority), null);
    const notRebased = JSON.parse(JSON.stringify(business));
    notRebased.purchased[1].rowFingerprint = 'kpr1.aaaaaaaaaaaaaaaa.2';
    assert.strictEqual(Runtime.KShopProtocol.sanitizeResponse(
        'claim', payload, notRebased, authority), null);
});

function batchBusiness(overrides) {
    return Object.assign({
        success:true, v:1, batchOperationId:'kcb.unit.1', policy:'atomic', replayed:false,
        committedPurchasedToken:'shop.unit.2', purchasedToken:'shop.unit.2',
        resultRows:[{rowFingerprint:FP_A, status:'claimed'}],
        purchased:[{purchasedIdx:0, item:'rule.beta', displayname:'展示 Gamma',
            icon:'icon.delta', quantity:1, rowFingerprint:FP_B}],
        catalog:protocolCatalog
    }, overrides || {});
}

function batchAuthority() {
    return {catalog:protocolCatalog, purchased:[
        {purchasedIdx:0, item:'rule.alpha', displayname:'展示 Beta',
            icon:'icon.gamma', quantity:2, rowFingerprint:FP_A},
        {purchasedIdx:1, item:'rule.beta', displayname:'展示 Gamma',
            icon:'icon.delta', quantity:1, rowFingerprint:FP_B}
    ], purchasedToken:'shop.unit.1', balance:100, cart:[]};
}

test('KShop protocol claimBatch fresh and replay proofs are independent at Web', () => {
    const authority = batchAuthority();
    const payload = {v:1, batchOperationId:'kcb.unit.1',
        expectedPurchasedToken:'shop.unit.1', rows:[FP_A]};
    const fresh = Runtime.KShopProtocol.sanitizeResponse(
        'claimBatch', payload, batchBusiness(), authority);
    assert.ok(fresh && fresh.replayed === false
        && fresh.purchased[0].rowFingerprint === FP_B);
    // replay：当前 view/token 与 Web authority 完全一致，committed token 可不同。
    const replay = Runtime.KShopProtocol.sanitizeResponse('claimBatch', payload,
        batchBusiness({replayed:true, committedPurchasedToken:'shop.unit.0',
            purchasedToken:'shop.unit.1', purchased:authority.purchased}), authority);
    assert.ok(replay && replay.replayed === true);
    // fresh 终态 token 关系不符、resultRows 乱序、replay 改列表都拒绝。
    assert.strictEqual(Runtime.KShopProtocol.sanitizeResponse('claimBatch', payload,
        batchBusiness({committedPurchasedToken:'shop.unit.9'}), authority), null);
    assert.strictEqual(Runtime.KShopProtocol.sanitizeResponse('claimBatch',
        Object.assign({}, payload, {rows:[FP_A, FP_B]}),
        batchBusiness({resultRows:[{rowFingerprint:FP_B, status:'claimed'},
            {rowFingerprint:FP_A, status:'claimed'}]}), authority), null);
    assert.strictEqual(Runtime.KShopProtocol.sanitizeResponse('claimBatch', payload,
        batchBusiness({replayed:true, purchasedToken:'shop.unit.1',
            purchased:[], committedPurchasedToken:'shop.unit.0'}), authority), null);
});

test('claimBatch write coordinator stays exclusive and reconciles unknown results', () => {
    const calls = [];
    const coordinator = new Runtime.KShopWriteCoordinator({
        request:(cmd, payload, callback) => {
            calls.push(cmd);
            if (cmd === 'claimBatch') callback({success:false, error:'stale_state'}, undefined, 'web.batch.1');
            else if (cmd === 'bulkQuery') callback({...protocolBulk,
                settlement:{cmd:'claimBatch', callId:'web.batch.1', status:'not_committed'}});
            else callback({success:false, error:'unexpected'});
        },
        getPurchasedToken:() => 'shop.unit.1',
        applyBulkSnapshot:() => {}
    });
    coordinator.open();
    const batchRows = [FP_A, FP_B];
    let result = null;
    assert.strictEqual(coordinator.claimBatch('kcb.unit.1', batchRows, r => { result = r; }), true);
    assert.ok(result && result.reconciled === true && result.error === 'not_committed');
    assert.deepStrictEqual(calls, ['claimBatch', 'bulkQuery'],
        'unknown batch result must reuse bulkQuery reconcile without replaying the write');
    coordinator.forceClose();

    // busy 互斥：回包挂起期间第二笔批量写被拒绝。
    const pending = [];
    const busy = new Runtime.KShopWriteCoordinator({
        request:(cmd, payload, callback) => { pending.push({cmd, callback}); },
        getPurchasedToken:() => 'shop.unit.1'
    });
    busy.open();
    assert.strictEqual(busy.claimBatch('kcb.busy.1', [FP_A], () => {}), true);
    assert.strictEqual(busy.claimBatch('kcb.busy.2', [FP_A], () => {}), false,
        'a second batch while one is in flight stays mutually exclusive');
    pending[0].callback({success:false, error:'operation_conflict'});
    busy.forceClose();
});

test('claimBatch write coordinator treats definitive failures without reconcile', () => {
    const calls = [];
    const coordinator = new Runtime.KShopWriteCoordinator({
        request:(cmd, payload, callback) => {
            calls.push(cmd);
            callback({success:false, error:'operation_conflict'});
        },
        getPurchasedToken:() => 'shop.unit.1'
    });
    coordinator.open();
    let result = null;
    coordinator.claimBatch('kcb.unit.1', [FP_A], r => { result = r; });
    assert.deepStrictEqual(result, {success:false, error:'operation_conflict'});
    assert.deepStrictEqual(calls, ['claimBatch']);
    const isDefinitive = Runtime.KShopWriteCoordinator.prototype._isDefinitive;
    for (const error of ['batch_receipt_ledger_full', 'batch_lane_quarantined',
            'row_order_invalid', 'purchased_identity_collision', 'commit_pending']) {
        assert.strictEqual(isDefinitive('claimBatch', {success:false, error}),
            error !== 'commit_pending', error + ' definiteness');
    }
    coordinator.forceClose();
});

test('confirmed trades notify once before catalog recovery and only retry the read', () => {
    for (const cmd of ['checkoutCommit','claim','claimBatch']) {
        const wire = {success:true,refreshDeferred:true,purchasedToken:'shop.unit.2'};
        if (cmd === 'checkoutCommit') wire.newBalance = 70;
        if (cmd === 'claimBatch') Object.assign(wire, {batchOperationId:'kcb.unit.1',replayed:false});
        const calls = [], reads = [], results = [], snapshots = [];
        let displayUnavailable = true;
        const coordinator = new Runtime.KShopWriteCoordinator({
            getPurchasedToken:() => 'shop.unit.1',
            applyBulkSnapshot(snapshot) {
                if (displayUnavailable) { displayUnavailable = false; throw new Error('view unavailable'); }
                snapshots.push(snapshot);
            },
            request(command, payload, done) {
                calls.push(command);
                if (command === 'bulkQuery') { reads.push(done); return; }
                const clean = Runtime.KShopProtocol.sanitizeResponse(cmd,payload,wire,{});
                assert.deepStrictEqual(clean,wire);
                assert.strictEqual(Runtime.KShopProtocol.sanitizeResponse(cmd,payload,
                    Object.assign({},wire,{catalog:[]}),{}),null);
                assert.strictEqual(Runtime.KShopProtocol.sanitizeResponse(cmd,payload,
                    Object.assign({},wire,{purchasedToken:null}),{}),null);
                done(clean);
            }
        });
        coordinator.open();
        const complete = receipt => {
            assert.strictEqual(coordinator.debugState().canStartWrite,false);
            results.push(receipt);
        };
        if (cmd === 'checkoutCommit') coordinator.checkout('kcheckout.unit.1',complete);
        if (cmd === 'claim') coordinator.claim(0,FP_A,complete);
        if (cmd === 'claimBatch') coordinator.claimBatch('kcb.unit.1',[FP_A,FP_B],complete);
        assert.deepStrictEqual(results,[wire]);
        assert.deepStrictEqual(calls,[cmd,'bulkQuery']);
        reads.shift()({success:false,error:'disconnected'});
        assert.strictEqual(coordinator.debugState().refreshDeferred,true);
        assert.strictEqual(coordinator.debugState().reconcileBlocked,true);
        assert.strictEqual(coordinator.claim(0,FP_A,complete),false);
        assert.strictEqual(coordinator.retryReconcile(),true);
        reads.shift()(protocolBulk);
        assert.strictEqual(coordinator.debugState().reconcileBlocked,true);
        assert.strictEqual(coordinator.retryReconcile(),true);
        reads.shift()(protocolBulk);
        assert.deepStrictEqual(calls,[cmd,'bulkQuery','bulkQuery','bulkQuery']);
        assert.deepStrictEqual(results,[wire]);
        assert.deepStrictEqual(snapshots,[protocolBulk]);
        assert.strictEqual(coordinator.debugState().canStartWrite,true);
        assert.strictEqual(coordinator.debugState().refreshDeferred,false);
    }
});

test('late catalog read from a closed shop cannot change the new session', () => {
    let read, applied = 0;
    const coordinator = new Runtime.KShopWriteCoordinator({
        request(cmd, payload, done) {
            if (cmd === 'bulkQuery') read = done;
            else done({success:true,refreshDeferred:true,purchasedToken:'shop.unit.2'});
        },
        applyBulkSnapshot:() => { applied++; }
    });
    coordinator.open();
    coordinator.claim(0,FP_A,() => {});
    coordinator.forceClose();
    coordinator.open();
    read(protocolBulk);
    assert.strictEqual(applied,0);
    assert.strictEqual(coordinator.debugState().canStartWrite,true);
});

test('KShopClaimBatch caps manual selection at 40 rows and preserves selection when write is rejected', () => {
    const ClaimBatch = require('../launcher/web/modules/kshop-claim-batch.js');
    function makeElement(tag) {
        const listeners = {};
        const el = {
            tagName: tag.toUpperCase(),
            className: '',
            textContent: '',
            hidden: false,
            disabled: false,
            checked: false,
            children: [],
            addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
            dispatch(type) { (listeners[type] || []).forEach(fn => fn({ stopPropagation() {} })); },
            insertBefore(node) { this.children.unshift(node); },
            querySelector(sel) {
                if (sel === '.kshop-claim-all-btn') return el._allBtn;
                if (sel === '.kshop-claim-batch-btn') return el._batchBtn;
                if (sel === '.kshop-claim-batch-hint') return el._hint;
                if (sel === '.kshop-claim-check') return el._check;
                return null;
            }
        };
        Object.defineProperty(el, 'innerHTML', {
            set() {
                el._allBtn = makeElement('button');
                el._batchBtn = makeElement('button');
                el._hint = makeElement('small');
                el._check = makeElement('input');
            }
        });
        return el;
    }
    const prevDocument = global.document;
    global.document = { createElement: makeElement };
    try {
        const rows = Array.from({length:41}, (_, i) => ({rowFingerprint:'fp.' + i}));
        const toasts = [];
        let allowInv = false, allowCoord = false, dispatched = [];
        const ctrl = ClaimBatch.create({
            getPurchased:() => rows,
            toast:(msg) => toasts.push(msg),
            inventoryCoordinator:{
                beginExternalWrite:() => allowInv ? {token:1} : null,
                completeExternalWrite:() => true
            },
            coordinator:{
                claimBatch:(_id, selection) => {
                    if (!allowCoord) return false;
                    dispatched = selection.slice();
                    return true;
                }
            }
        });
        const host = makeElement('section'), grid = makeElement('div');
        ctrl.attachBar({root:host, renderer:{root:grid}});
        const checkboxes = rows.map(item => {
            const row = makeElement('div');
            row.innerHTML = ctrl.checkboxHtml();
            ctrl.bindRow(row, item);
            return row._check;
        });
        for (let i = 0; i < 41; i++) {
            checkboxes[i].checked = true;
            checkboxes[i].dispatch('change');
        }
        assert.strictEqual(ctrl.selectionSize(), 40);
        assert.strictEqual(checkboxes[40].checked, false);
        assert(toasts.some(t => t.includes('40')));
        const bar = host.children[0];
        assert(bar._hint.textContent.includes('已达单批上限 40 项'));

        // Busy inventory must not wipe selection
        bar._batchBtn.dispatch('click');
        assert.strictEqual(ctrl.selectionSize(), 40);
        assert.strictEqual(dispatched.length, 0);

        // Busy shop coordinator must not wipe selection
        allowInv = true;
        bar._batchBtn.dispatch('click');
        assert.strictEqual(ctrl.selectionSize(), 40);
        assert.strictEqual(dispatched.length, 0);

        // Accepted write dispatches exactly 40 and clears only dispatched rows
        allowCoord = true;
        bar._batchBtn.dispatch('click');
        assert.strictEqual(dispatched.length, 40);
        assert.strictEqual(ctrl.selectionSize(), 0);
    } finally {
        if (prevDocument === undefined) delete global.document;
        else global.document = prevDocument;
    }
});

process.stdout.write(`KShop presenter tests passed: ${passed}/${passed}\n`);
