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
    const initial = {'bag:2':exact(bagSlots[1]),'bag:3':exact(bagSlots[2]),
        'bag:4':exact(bagSlots[3]),'bag:5':exact(bagSlots[4])};
    const result = NpcRuntime.withBulkSale(initial, bagSlots[1], bagSlots);
    assert.ok(!result.error);
    assert.deepStrictEqual(Object.keys(result.sales).sort(), ['bag:0','bag:2','bag:3','bag:4']);
    for (const key of ['bag:2','bag:3','bag:4']) assert.strictEqual(result.sales[key], initial[key]);
    assert.strictEqual(result.sales['bag:0'].scope, 'same_name');
    assert.strictEqual(result.sales['bag:0'].source.expectedLease,'lease.0');
    const repeated = NpcRuntime.withBulkSale(result.sales,bagSlots[4],bagSlots);
    assert.deepStrictEqual(repeated.sales, result.sales);
    assert.ok(NpcRuntime.selectSingleSale(repeated.sales['bag:0']));
    assert.strictEqual(repeated.sales['bag:0'].scope,'slot');
    assert.strictEqual(NpcRuntime.selectSingleSale(repeated.sales['bag:0']),false);
    assert.strictEqual(repeated.sales['bag:2'],initial['bag:2']);
});

test('bulk rejects no-plain input and permits transformations that reduce a full fifty-line draft', () => {
    const protectedOnly = bagSlots.slice(1,4);
    const original = {'bag:2':exact(bagSlots[1])};
    const rejected = NpcRuntime.withBulkSale(original,bagSlots[1],protectedOnly);
    assert.ok(rejected.error && !rejected.sales);
    assert.strictEqual(original['bag:2'].scope,'slot');
    const fifty = {};
    for (let i=0;i<50;i++) {
        const item = Object.assign({},bagSlots[0].item,{name:'distinct.'+i});
        fifty['bag:'+i]=exact({physicalSlot:i,slotLease:'l.'+i,item});
    }
    fifty['bag:0']=exact(bagSlots[0]);
    fifty['bag:5']=exact(bagSlots[4]);
    const transformed=NpcRuntime.withBulkSale(fifty,bagSlots[0],bagSlots);
    assert.ok(!transformed.error);
    assert.strictEqual(Object.keys(transformed.sales).length,49);
});

test('plain exact cannot overlap an existing bulk while protected exact remains selectable', () => {
    const bulk = NpcRuntime.withBulkSale({},bagSlots[0],bagSlots).sales;
    assert.strictEqual(NpcRuntime.includedInBulkSale(bulk,bagSlots[4]),true);
    assert.strictEqual(NpcRuntime.includedInBulkSale(bulk,bagSlots[1]),false);
    const stale = {'bag:0':exact(Object.assign({},bagSlots[1],{physicalSlot:0}))};
    assert.ok(NpcRuntime.withBulkSale(stale,bagSlots[0],bagSlots).error);
});

test('failed first preview renders a complete editable unpriced draft without authority token', () => {
    const purchases = {}, sales = {}, captured = {}, nodes = {}, presenter = Object.create(Pages.SettlementPresenter.prototype);
    for(let i=0;i<52;i++) purchases[i]={catalogIndex:i,quantity:1,item:{itemName:'rule.'+i,displayName:'商品 '+i,icon:'icon.'+i,itemKind:'stack'}};
    sales['bag:2']=exact(bagSlots[1]);
    presenter._renderLines=(kind,rows,intents,ui)=>{captured[kind]={rows,intents,ui};};
    presenter._purchaseSection={}; presenter._saleSection={}; presenter._organizeButton={};
    presenter._columns={classList:{toggle(){}}};
    presenter.root={querySelector(key){return nodes[key] || (nodes[key]={});}};
    presenter.commitBar={update(status){captured.commit=status;}};
    presenter.renderFailure('invalid_payload',{purchases,sales},'请调整订单',{previewBusy:false});
    assert.strictEqual(captured.purchase.rows.length,52);
    assert.strictEqual(captured.sale.rows.length,1);
    assert.strictEqual(captured.sale.rows[0].sourceIdentity,'bag:2');
    for(const block of [captured.purchase,captured.sale]) {
        assert.ok(block.ui.unquoted);
        assert.ok(block.rows.every(r=>r.total==null && r.tradeToken===undefined));
    }
    assert.strictEqual(captured.purchase.intents,purchases);
    assert.strictEqual(captured.sale.intents,sales);
    assert.strictEqual(captured.commit.canCommit,false);
    assert.strictEqual(captured.commit.disabled,true);
    assert.strictEqual(captured.commit.tradeToken,undefined);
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
