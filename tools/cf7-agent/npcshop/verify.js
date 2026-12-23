'use strict';

const assert = require('node:assert/strict');
const P = require('../../workbench-live-e2e/shop-shared/protocol');
const { tokenRef } = require('../../workbench-live-e2e/shop-shared/common');

const SHOP = '前治安官';
const CLOTH = '军用帆布';
const exactKeys = (obj, keys) => assert.deepEqual(Object.keys(obj).sort(), keys.split(' ').sort(), 'wire fields');

// Capture order comes from the same JS thread, before the router invokes a callback.
// No sorting by callId or by the order in which the test driver polls the page.
function pairsFor(events, owner) {
    const requests = [], responses = [];
    for (const [sequence, {dir, message, ms}] of events.entries()) {
        assert.equal(message.panelInstanceId, owner, 'foreign panel owner');
        assert(['request', 'response'].includes(dir));
        assert((message.domain === 'npcshop' && ['snapshot', 'tradePreview', 'tradeCommit'].includes(message.cmd))
            || (message.domain === 'inventory' && message.cmd === 'snapshot'), 'unexpected command');
        (dir === 'request' ? requests : responses).push({message, event:{sequence, ms}});
    }
    const pairs = P.requestPairs(requests, responses);
    P.assertNoNpcOverlap(pairs);
    return pairs;
}

function inventory(pairs) {
    const parts = pairs.filter(p => p.request.message.domain === 'inventory');
    return P.assertInventorySnapshotSurface(parts, 'npcshop', event => event.ms);
}

function snapshot(events, owner) {
    const pairs = pairsFor(events, owner);
    const npc = pairs.filter(p => p.request.message.domain === 'npcshop');
    assert.equal(npc.length, 1);
    assert.equal(npc[0].request.message.cmd, 'snapshot');
    assert.equal(npc[0].request.message.payload.shopId, SHOP);
    assert(pairs[0].request.message.domain === 'inventory', 'open must start with inventory');
    const state = npc[0].response.message;
    P.assertNpcState(state, SHOP, 'open');
    return {state, surface:inventory(pairs)};
}

const bag = current => P.inventoryWindows(current.surface, 'bag').get('背包').slots;
const cloth = current => P.collectionCounts(current.state, 'material').get(CLOTH) || 0;
function findProduct(state, name) {
    const matches = state.catalog.filter(c => c.itemName === name && !c.locked);
    assert.equal(matches.length, 1, 'need one unlocked catalog item: ' + name);
    return matches[0];
}

function checkPreview(before, pair, intent) {
    const q = pair.request.message.payload, r = pair.response.message;
    const slots = bag(before);
    exactKeys(q, 'shopId purchases sales v');
    exactKeys(r, 'type panel panelInstanceId domain cmd callId v shopId success tradeToken purchaseLines ' +
        'saleLines buyTotal sellTotal netDelta projectedBalance requiredSlots availableSlots missingSlots canCommit blockingError');
    assert.equal(q.shopId, SHOP);
    assert.equal(q.v, 1);
    assert(r.shopId === SHOP && r.v === 1);
    assert(typeof r.tradeToken === 'string' && r.tradeToken.length > 0, 'missing token');
    assert.equal(r.canCommit, !intent.block);
    assert.equal(r.success, true);
    assert.equal(r.blockingError, intent.block || '');
    let buy = 0, sell = 0, required = 0, available = slots.filter(s => !s.occupied).length;
    assert.equal(q.purchases.length, intent.buy ? 1 : 0);
    assert.equal(r.purchaseLines.length, q.purchases.length);
    if (intent.buy) {
        const {name, quantity} = intent.buy;
        const item = findProduct(before.state, name), line = r.purchaseLines[0];
        assert.deepEqual(q.purchases, [{catalogIndex:item.catalogIndex, quantity}]);
        for (const key of ['catalogIndex','itemName','displayName','icon','unitPrice']) {
            assert.equal(line[key], item[key], 'purchase ' + key);
        }
        exactKeys(line, 'catalogIndex itemName displayName icon itemKind quantity unitPrice total maxQuantity ' +
            'purchaseLimit maxAffordable maxByCapacity maxPurchasable destinationView limitingReason');
        assert.equal(line.quantity, quantity);
        assert.equal(line.itemKind, name === CLOTH ? 'stack' : 'equipment');
        for (const bound of ['purchaseLimit','maxAffordable','maxByCapacity','maxPurchasable']) {
            assert(Number.isSafeInteger(line[bound]) && line[bound] >= 0, bound);
        }
        assert.equal(line.destinationView, name === CLOTH ? 'material' : 'bag');
        if (line.destinationView === 'bag') required = quantity;
        buy = P.applyPermilleFloor(item.basePrice, quantity, before.state.buyRatePermille, 'purchase');
        assert.equal(line.total, buy);
        assert.equal(line.maxPurchasable, Math.min(line.purchaseLimit, line.maxAffordable, line.maxByCapacity));
        assert.equal(quantity <= line.maxPurchasable, !intent.block);
    }

    const sales = intent.sales || [], removed = new Map();
    assert.equal(q.sales.length, sales.length);
    assert.equal(r.saleLines.length, sales.length);
    const seen = new Set();
    for (const {slot, quantity, bulk} of sales) {
        const seed = slots[slot], item = seed.item;
        const id = 'bag:' + slot;
        assert(!seen.has(id), 'duplicate sale');
        seen.add(id);
        const req = q.sales.find(s => s.source.slot === slot);
        const line = r.saleLines.find(s => s.sourceIdentity === id);
        assert(req && line, 'wrong sale identity');
        const source = {containerId:'背包', slot, expectedLease:seed.slotLease};
        assert.deepEqual(req, bulk ? {source, scope:'same_name', policy:'plain_only'} :
            {source, scope:'slot', quantity});
        exactKeys(line, 'sourceIdentity itemName displayName icon itemKind quantity total scope matchedCount eligibleCount protectedCount');
        assert.equal(line.scope, req.scope);
        assert.equal(line.itemName, item.name);
        for (const key of ['displayName','icon','itemKind']) assert.equal(line[key], item[key]);
        const matches = bulk ? slots.filter(s => s.occupied && s.item.name === item.name) : [seed];
        const eligible = bulk ? matches.filter(s => s.item.itemKind === 'equipment'
            && s.item.enhancementLevel <= 1 && !s.item.tierSlotUsed && !s.item.modSlotUsed) : matches;
        assert(eligible.includes(seed), 'protected bulk seed');
        assert.deepEqual([line.matchedCount,line.eligibleCount,line.protectedCount],
            [matches.length,eligible.length,matches.length - eligible.length]);
        assert.equal(line.quantity, bulk ? eligible.length : quantity);
        assert(Number.isSafeInteger(line.total) && line.total >= 0, 'invalid sale price');
        // AS2 rounds the entire line. A stack can legitimately be worth more than n single sales.
        sell = P.addSafeIntegers(sell, line.total, 'sale');
        for (const s of eligible) {
            const n = bulk ? 1 : quantity;
            assert(Number.isSafeInteger(n) && n >= 1 && n <= s.item.quantity);
            assert(!removed.has(s.physicalSlot), 'overlap between sale groups');
            removed.set(s.physicalSlot, n);
            if (s.item.quantity === n) available++;
        }
    }
    assert.deepEqual([r.requiredSlots,r.availableSlots,r.missingSlots],
        [required,available,Math.max(0,required - available)], 'capacity');
    assert.equal(required > available, intent.block === 'inventory_full');
    assert(r.projectedBalance >= 0 && Number.isSafeInteger(r.netDelta));
    assert.deepEqual([r.buyTotal,r.sellTotal,r.netDelta,r.projectedBalance],
        [buy,sell,sell - buy,P.addSafeIntegers(before.state.balance - buy, sell, 'balance')], 'quote');
    return {response:pair.response, removed, clothDelta:intent.buy?.name === CLOTH ? intent.buy.quantity : 0};
}

function checkDelivery(before, after, plan) {
    const project = x => P.canonicalAuthorityProjection(x.state, x.surface).semantic;
    const expected = project(before), actual = project(after);
    const [oldBag, oldBox] = expected.inventory.snapshots;
    const [newBag, newBox] = actual.inventory.snapshots;
    assert.deepEqual(newBox, oldBox, 'battle box changed');
    for (const [slot,n] of plan.removed) {
        const s = oldBag.slots[slot];
        s.item.quantity -= n;
        if (!s.item.quantity) oldBag.slots[slot] = {physicalSlot:slot, occupied:false};
        else if (s.confirmProjection) s.confirmProjection.quantity = s.item.quantity;
    }
    assert.deepEqual(newBag.slots, oldBag.slots, 'unexpected bag change');
    const oldNpc = expected.npc, newNpc = actual.npc;
    assert.deepEqual(newNpc.views.intelligence, oldNpc.views.intelligence, 'intelligence changed');
    const materials = npc => Object.fromEntries(npc.views.material.slots.map(s => [s.collectionKey,s.item]));
    const oldItems = materials(oldNpc), newItems = materials(newNpc);
    if (plan.clothDelta) {
        if (!oldItems[CLOTH]) {
            const line = plan.response.message.purchaseLines[0];
            oldItems[CLOTH] = {name:CLOTH, displayName:line.displayName, icon:line.icon,
                itemKind:'stack', majorType:'收集品', use:'材料', enhancementLevel:0, quantity:0, rarity:''};
        }
        oldItems[CLOTH].quantity += plan.clothDelta;
    }
    assert.deepEqual(newItems, oldItems, 'unexpected collection change');
    assert.equal(newNpc.buyRatePermille, oldNpc.buyRatePermille);
    assert.equal(newNpc.balance, plan.response.message.projectedBalance);
}

// A new preview retires the preceding offer even if it fails. Consume before
// validating the reply; an ambiguous write can never fall back to another click.
class TradeAudit {
    constructor() {
        this.tokens = new Set();
        this.commits = 0;
    }
    preview(before, pair, intent) {
        this.pending = null;
        const plan = checkPreview(before, pair, intent);
        const token = tokenRef(plan.response.message.tradeToken);
        assert(!this.tokens.has(token), 'reissued token');
        this.tokens.add(token);
        if (!intent.block) this.pending = plan;
    }
    commit(before, pair) {
        const plan = this.pending;
        this.pending = null;
        assert(plan, 'no current quote');
        const q = pair.request.message, r = pair.response.message, p = plan.response.message;
        assert.equal(q.panelInstanceId, p.panelInstanceId, 'stale panel');
        exactKeys(q.payload, 'v shopId expectedTradeToken');
        assert.equal(q.payload.shopId, SHOP);
        assert.equal(q.payload.v, 1);
        assert(typeof q.payload.expectedTradeToken === 'string', 'missing commit token');
        P.assertTokenLink({message:{tradeToken:tokenRef(p.tradeToken)}},
            {message:{payload:{expectedTradeToken:tokenRef(q.payload.expectedTradeToken)}}}, 'commit');
        P.assertNpcState(r, SHOP, 'commit');
        assert.equal(r.cmd, 'tradeCommit');
        assert.deepEqual(r.trade, {buyTotal:p.buyTotal, sellTotal:p.sellTotal, netDelta:p.netDelta});
        assert.equal(r.balance, p.projectedBalance);
        assert.equal(r.balance - before.state.balance, p.netDelta);
        this.commits++;
        return plan;
    }
}
module.exports = { SHOP, CLOTH, bag, cloth, findProduct, TradeAudit, checkDelivery, pairsFor, inventory, snapshot };
