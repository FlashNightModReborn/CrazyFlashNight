#!/usr/bin/env node
'use strict';

const assert = require('assert');
const NpcRuntime = require('../launcher/web/modules/npcshop-runtime.js');
const Pages = require('../launcher/web/modules/npcshop-secondary-pages.js');
const KRuntime = require('../launcher/web/modules/kshop-runtime.js');

let passed = 0;
let failed = 0;
function test(name, fn) {
    try {
        fn();
        passed++;
        process.stdout.write(`ok ${passed} - ${name}\n`);
    } catch (error) {
        failed++;
        process.stderr.write(`not ok - ${name}\n${error.stack}\n`);
    }
}
function clone(value) { return JSON.parse(JSON.stringify(value)); }

const bagSlots = [
    {occupied:true,physicalSlot:0,slotLease:'lease.0',item:{name:'rule.gun',displayName:'枪',icon:'gun',itemKind:'equipment',quantity:1}},
    {occupied:true,physicalSlot:2,slotLease:'lease.2',item:{name:'rule.gun',displayName:'强化枪',icon:'gun',itemKind:'equipment',quantity:1,enhancementLevel:2}},
    {occupied:true,physicalSlot:3,slotLease:'lease.3',item:{name:'rule.gun',displayName:'进阶枪',icon:'gun',itemKind:'equipment',quantity:1,tierSlotUsed:true}},
    {occupied:true,physicalSlot:4,slotLease:'lease.4',item:{name:'rule.gun',displayName:'插件枪',icon:'gun',itemKind:'equipment',quantity:1,modSlotUsed:1}},
    {occupied:true,physicalSlot:5,slotLease:'lease.5',item:{name:'rule.gun',displayName:'枪',icon:'gun',itemKind:'equipment',quantity:1}}
];
function exact(slot) {
    return {identity:'bag:' + slot.physicalSlot, quantity:1, maxQuantity:1, scope:'slot',
        item:slot.item, source:{containerId:'背包',slot:slot.physicalSlot,expectedLease:slot.slotLease}};
}

test('NPC creation guard caps only new distinct purchase and sale intents', () => {
    const purchases = {};
    for (let i = 0; i < 40; i++) purchases[i] = {quantity:1};
    assert.strictEqual(NpcRuntime.canAddIntent(purchases, '3', NpcRuntime.MAX_PURCHASE_LINES), true);
    assert.strictEqual(NpcRuntime.canAddIntent(purchases, '40', NpcRuntime.MAX_PURCHASE_LINES), false);
    const sales = {};
    for (let i = 0; i < 50; i++) sales[i] = {quantity:1};
    assert.strictEqual(NpcRuntime.canAddIntent(sales, '49', NpcRuntime.MAX_SALE_INTENTS), true);
    assert.strictEqual(NpcRuntime.canAddIntent(sales, '50', NpcRuntime.MAX_SALE_INTENTS), false);
});

test('same-name bulk is unique and preserves every explicit protected equipment', () => {
    const original = {'bag:2':exact(bagSlots[1]), 'bag:5':exact(bagSlots[4])};
    const result = NpcRuntime.changeSaleIntent(original, 'bag:2', true, bagSlots,
        NpcRuntime.isPlainProjectedItem);
    assert.strictEqual(result.error, '');
    assert.strictEqual(result.changed, true);
    assert.ok(result.next['bag:2'], 'protected exact source must survive');
    assert.strictEqual(result.next['bag:5'], undefined, 'plain exact covered by bulk must be removed');
    const bulk = Object.values(result.next).filter(line => line.scope === 'same_name');
    assert.strictEqual(bulk.length, 1);
    assert.strictEqual(bulk[0].source.slot, 0);
    assert.ok(result.next['bag:0']);
    assert.strictEqual(Object.keys(result.next).length, 2);
    const repeated = NpcRuntime.changeSaleIntent(result.next, 'bag:0', true, bagSlots,
        NpcRuntime.isPlainProjectedItem);
    assert.strictEqual(Object.values(repeated.next).filter(line => line.scope === 'same_name').length, 1);
    assert.strictEqual(Object.keys(repeated.next).length, 2);
    const disabled = NpcRuntime.changeSaleIntent(repeated.next, 'bag:0', false, bagSlots,
        NpcRuntime.isPlainProjectedItem);
    assert.strictEqual(disabled.next['bag:0'].scope, 'slot');
    assert.ok(disabled.next['bag:2']);
});

test('bulk rejects no-plain input and permits transformations that reduce a full fifty-line draft', () => {
    const enhancedOnly = [bagSlots[1]];
    const rejected = NpcRuntime.changeSaleIntent({}, 'bag:2', true, enhancedOnly,
        NpcRuntime.isPlainProjectedItem);
    assert.strictEqual(rejected.changed, false);
    assert.strictEqual(rejected.error, 'no_plain');
    const fifty = {};
    for (let i = 0; i < 50; i++) fifty['bag:' + i] = exact(bagSlots[0]);
    fifty['bag:0'].source.slot = 0;
    fifty['bag:1'] = exact(bagSlots[4]);
    const transformed = NpcRuntime.changeSaleIntent(fifty, 'bag:0', true, bagSlots,
        NpcRuntime.isPlainProjectedItem);
    assert.strictEqual(transformed.error, '');
    assert.ok(Object.keys(transformed.next).length < 50);
});

test('plain exact cannot overlap an existing bulk while protected exact remains selectable', () => {
    const bulk = NpcRuntime.changeSaleIntent({}, 'bag:0', true, bagSlots,
        NpcRuntime.isPlainProjectedItem).next;
    assert.strictEqual(NpcRuntime.canAddExactSale(bulk, exact(bagSlots[4]),
        NpcRuntime.isPlainProjectedItem), false);
    assert.strictEqual(NpcRuntime.canAddExactSale(bulk, exact(bagSlots[1]),
        NpcRuntime.isPlainProjectedItem), true);
});

test('failed first preview builds a complete editable unpriced draft without authority token', () => {
    const purchases = {}, sales = {};
    for (let i = 0; i < 52; i++) {
        purchases[i] = {catalogIndex:i,quantity:1,item:{itemName:'rule.' + i,
            displayName:'商品 ' + i,icon:'icon.' + i,itemKind:'stack'}};
    }
    sales['bag:2'] = exact(bagSlots[1]);
    const draft = Pages.buildDraftSettlement({purchases,sales});
    assert.strictEqual(draft.success, true);
    assert.strictEqual(draft.draftOnly, true);
    assert.strictEqual(draft.canCommit, false);
    assert.strictEqual(draft.tradeToken, undefined);
    assert.strictEqual(draft.purchaseLines.length, 52);
    assert.strictEqual(draft.saleLines.length, 1);
    assert.ok(draft.purchaseLines.every(line => line.pendingAuthority && line.total == null));
    assert.strictEqual(draft.saleLines[0].sourceIdentity, 'bag:2');
    assert.strictEqual(draft.saleLines[0].pendingAuthority, true);
});

function kCatalog(count) {
    return Array.from({length:count}, (_,idx) => ({idx,id:'id.' + idx,item:'rule.' + idx,
        type:'测试',price:1,displayname:'商品' + idx,majorType:'消耗品',subType:'药剂',
        actionType:'',weaponType:'',setId:'',setName:'',setOrder:0,level:0,
        icon:'icon.' + idx,maxQuantity:999999}));
}
function kBulk(count, catalogCount) {
    const catalog = kCatalog(catalogCount || Math.max(1,count));
    return {success:true,catalog,playerLevel:1,reverseLevel:0,kpoints:1,
        cart:Array.from({length:count},(_,idx) => ({idx,qty:1})),cartAdjusted:false,
        purchased:[],purchasedToken:'shop.scale.1'};
}

test('KShop read recovery accepts 0..256 lines but write and checkout remain capped at forty', () => {
    for (const count of [0,1,40,41,233,255,256]) {
        assert.ok(KRuntime.KShopProtocol.sanitizeBulkSnapshot(kBulk(count,257)), 'read ' + count);
    }
    assert.strictEqual(KRuntime.KShopProtocol.sanitizeBulkSnapshot(kBulk(257,257)),null);
    const duplicate = kBulk(41,257);
    duplicate.cart[1].idx = 0;
    assert.strictEqual(KRuntime.KShopProtocol.sanitizeBulkSnapshot(duplicate),null);
    const unknown = kBulk(41,257);
    unknown.cart[40].idx = 9999;
    assert.strictEqual(KRuntime.KShopProtocol.sanitizeBulkSnapshot(unknown),null);
    for (const cmd of ['saveCart','checkout']) {
        assert.strictEqual(KRuntime.KShopProtocol.normalizeRequest(cmd,
            {cart:kBulk(41,41).cart}),null);
        assert.ok(KRuntime.KShopProtocol.normalizeRequest(cmd,{cart:kBulk(40,40).cart}));
    }
    assert.strictEqual(KRuntime.KShopProtocol.normalizeRequest('checkoutPreview',
        {v:1,cart:kBulk(41,41).cart}),null);
});

process.stdout.write(`Shop scale contract tests: ${passed} passed, ${failed} failed\n`);
if (failed) process.exitCode = 1;
