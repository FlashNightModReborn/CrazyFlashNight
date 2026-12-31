'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { SHOP, TradeAudit, pairsFor, checkDelivery } = require('./verify');
const { parse, observe, validateSeed, assertSavedClone } = require('./session');
const P = require('../../workbench-live-e2e/shop-shared/protocol');

test('live writes require an agent seed and an explicit runtime', () => {
    for (const args of [[], ['--live'], ['--live','--seed','real','--formal'],
        ['--live','--seed','cf7_agent_x','--candidate=../unsafe'],
        ['--live','--seed','cf7_agent_x','--formal','--formal']]) assert.throws(() => parse(args));
    assert.equal(parse(['--live','--seed','cf7_agent_x','--candidate=c-test']).candidate,'c-test');
    const command = ['--live','--seed','cf7_agent_x','--formal','--expected-buy-rate-permille'];
    assert.equal(parse(command.concat('825')).rate,825);
    for (const value of ['1001','-1','8.5','']) assert.throws(() => parse(command.concat(value)));
    assert.throws(() => validateSeed({0:[],inventory:{背包:{1:{name:'抗生素'}}}}));
});

test('scope journey reserves its full fixture and checks internal names', () => {
    const seed = n => ({0:[], inventory:{背包:Array.from({length:n}, () => ({name:'other'}))}});
    validateSeed(seed(34));
    assert.throws(() => validateSeed(seed(35)), /16 free bag slots/);
    for (const name of ['十文字大剑','MP7']) assert.throws(() => validateSeed({0:[], inventory:{背包:[{name}]}}));
});

test('restart requires a confirmed JSON clone, original slot and balance', () => {
    const slot = 'cf7_agent_npc_0123456789abcdef';
    const result = {ok:true, exitedCleanly:true, slot, saveAndExitResult:{commitConfirmed:true},
        saveSummary:{slot, gold:127}};
    const saved = {slot, artifacts:[{kind:'json'}]};
    assertSavedClone(result, saved, slot, 127);
    assert.throws(() => assertSavedClone(result, saved, slot, 128));
    assert.throws(() => assertSavedClone(result, {...saved,slot:'other'}, slot, 127));
    assert.throws(() => assertSavedClone(result, {...saved,artifacts:[{kind:'sol'}]}, slot, 127));
    assert.throws(() => assertSavedClone({...result,saveAndExitResult:{commitConfirmed:false}}, saved, slot, 127));
});

const header = (cmd, type, callId = cmd) => ({panel:'npcshop', panelInstanceId:'owner',
    domain:'npcshop', type, cmd, callId});
const request = cmd => header(cmd,'panel');
const response = cmd => ({...header(cmd,'panel_resp'),v:1,success:true,shopId:SHOP});

for (const installed of [true,false]) {
    test('observe response before synchronous commit, router installed=' + installed, () => {
        const handlers = [];
        const Bridge = {on:(_,h) => handlers.push(h), send:() => true};
        const router = {handleResponse:() => Bridge.send(request('tradeCommit'))};
        const install = () => handlers.push(m => router.handleResponse(m));
        const window = {Bridge,PanelRuntime:installed ? {sharedResponseRouter:router} : null};
        if (installed) install();
        vm.runInNewContext('(' + observe + ')()', {window,document:{addEventListener(){}},performance,structuredClone});
        if (!installed) install();
        Bridge.send(request('tradePreview'));
        handlers.forEach(h => h(response('tradePreview')));
        assert.equal(window.__npcAudit.events.map(e => e.dir).join(','),'request,response,request');
    });
}

test('strict pairing rejects extra, missing, wrong-owner, mismatched, early and overlapping responses', () => {
    const a = {dir:'request',message:request('tradePreview')}, b = {dir:'response',message:response('tradePreview')};
    const c = {dir:'request',message:request('tradeCommit')}, d = {dir:'response',message:response('tradeCommit')};
    assert.equal(pairsFor([a,b,c,d],'owner').length,2);
    for (const events of [[a],[b],[a,b,b],[b,a],[a,c,b,d],[a,a,b],
        [a,{...b,message:{...b.message,callId:'other'}}],[a,{...b,message:{...b.message,panelInstanceId:'old'}}]]) {
        assert.throws(() => pairsFor(events,'owner'));
    }
});

function fixture(quantity = 1, price = 62, token = 'one') {
    const empty = containerId => ({containerId,capacity:0,accessibleCapacity:0,
        viewCapacity:0,offset:0,limit:0,filterKey:'all',slots:[]});
    const state = {...response('snapshot'),balance:1000,buyRatePermille:1000,catalog:[],
        layout:{title:SHOP,defaultSection:'',sections:[]},views:{material:empty('材料'),intelligence:empty('情报')}};
    const item = {name:'drug',displayName:'药品',icon:'icon',quantity:5,itemKind:'stack'};
    const surface = {schema:'workbench-live-e2e.npc.inventory-surface.v1',sessionNonce:'n',windows:[],
        snapshots:[{containerId:'背包',slots:[{physicalSlot:0,occupied:true,slotLease:'lease',item}]},
            {containerId:'战备箱',slots:[]}]};
    const sale = {source:{containerId:'背包',slot:0,expectedLease:'lease'},scope:'slot',quantity};
    const saleLine = {sourceIdentity:'bag:0',scope:'slot',quantity,itemName:'drug',displayName:'药品',
        itemKind:'stack',icon:'icon',matchedCount:1,eligibleCount:1,protectedCount:0,total:price};
    const trade = {buyTotal:0,sellTotal:price,netDelta:price};
    const preview = {request:{message:{...request('tradePreview'),payload:{v:1,shopId:SHOP,purchases:[],sales:[sale]}}},
        response:{message:{...response('tradePreview'),...trade,tradeToken:token,canCommit:true,blockingError:'',
            requiredSlots:0,missingSlots:0,availableSlots:quantity===5?1:0,projectedBalance:1000+price,
            purchaseLines:[],saleLines:[saleLine]}}};
    const commit = {request:{message:{...request('tradeCommit'),payload:{v:1,shopId:SHOP,expectedTradeToken:token}}},
        response:{message:{...state,...response('tradeCommit'),balance:1000+price,operation:'tradeCommit',trade}}};
    return {before:{state,surface},intent:{sales:[{slot:0,quantity}]},preview,commit};
}

test('a 312 stack can be requoted at 62 for one; earlier, repeated and failed previews cannot be spent', () => {
    const a = fixture(5,312,'stack'), b = fixture(), audit = new TradeAudit();
    const issue = x => audit.preview(x.before,x.preview,x.intent);
    issue(a); issue(b);
    const plan = audit.commit(b.before,b.commit);
    assert.equal(plan.removed.get(0),1);
    assert.throws(() => audit.commit(b.before,b.commit));
    assert.throws(() => issue(b));
    for (const mode of ['stale','failed','timeout']) {
        const x = new TradeAudit();
        x.preview(a.before,a.preview,a.intent);
        if (mode === 'failed') {
            const failed = fixture();
            failed.preview.response.message.success = false;
            assert.throws(() => x.preview(failed.before,failed.preview,failed.intent));
        }
        else x.preview(b.before,b.preview,b.intent);
        if (mode === 'timeout') {
            assert.throws(() => x.commit(b.before,{request:b.commit.request,response:{message:{success:false,error:'timeout'}}}));
            assert.throws(() => x.commit(b.before,b.commit));
        }
        assert.throws(() => x.commit(a.before,a.commit));
    }
});

for (const [name, mutate] of Object.entries({
    'wrong lease': x => x.preview.request.message.payload.sales[0].source.expectedLease = 'old',
    'wrong quantity': x => x.preview.response.message.saleLines[0].quantity++,
    'wrong identity': x => x.preview.response.message.saleLines[0].itemName = 'other',
    'extra preview field': x => x.preview.response.message.extra = true,
    'extra commit field': x => x.commit.request.message.payload.quantity = 1,
    'wrong scope': x => x.preview.response.message.saleLines[0].scope = 'same_name',
    'capacity': x => x.preview.response.message.availableSlots++,
    'missing token': x => x.preview.response.message.tradeToken = '',
    'wrong price': x => x.preview.response.message.saleLines[0].total++,
    'blocked': x => x.preview.response.message.canCommit = false,
    'wrong token': x => x.commit.request.message.payload.expectedTradeToken = 'another',
    'reopened': x => x.commit.request.message.panelInstanceId = 'new',
    'wrong net': x => x.commit.response.message.trade.netDelta++,
    'wrong credit': x => x.commit.response.message.balance++,
    'wrong operation': x => x.commit.response.message.operation = 'buy',
})) test('reject ' + name, () => {
    const x = fixture(), audit = new TradeAudit();
    mutate(x);
    assert.throws(() => {audit.preview(x.before,x.preview,x.intent); audit.commit(x.before,x.commit);});
});

test('compare full inventory, non-target rows, and restart identity independently of live play', () => {
    const {before,preview,commit,intent} = fixture(), audit = new TradeAudit();
    audit.preview(before,preview,intent);
    const plan = audit.commit(before,commit);
    const after = {state:commit.response.message,surface:structuredClone(before.surface)};
    after.surface.snapshots[0].slots[0].item.quantity--;
    checkDelivery(before,after,plan);
    assert.throws(() => P.assertFreshAuthorityReadback(after.state,after.surface,after.state,after.surface));
    const fresh = structuredClone(after);
    fresh.surface.sessionNonce = 'fresh';
    fresh.surface.snapshots[0].slots[0].slotLease = 'new';
    P.assertFreshAuthorityReadback(after.state,after.surface,fresh.state,fresh.surface);
    after.surface.snapshots[1].slots.push({physicalSlot:0,occupied:false,slotLease:'extra'});
    assert.throws(() => checkDelivery(before,after,plan));
    assert.throws(() => P.assertFreshAuthorityReadback(after.state,after.surface,fresh.state,fresh.surface));
});

test('same-name expansion excludes enhanced gear and cannot overlap an exact sale', () => {
    const x = fixture(1,100);
    const slots = x.before.surface.snapshots[0].slots;
    for (const [index, level] of [1,1,3].entries()) {
        slots[index] = {physicalSlot:index,occupied:true,slotLease:'s'+index,
            item:{name:'sword',displayName:'剑',icon:'blade',quantity:1,itemKind:'equipment',enhancementLevel:level}};
    }
    const sales = x.preview.request.message.payload.sales;
    sales[0] = {source:{containerId:'背包',slot:0,expectedLease:'s0'},scope:'same_name',policy:'plain_only'};
    const line = x.preview.response.message.saleLines[0];
    Object.assign(line,{itemName:'sword',displayName:'剑',icon:'blade',itemKind:'equipment',
        scope:'same_name',quantity:2,matchedCount:3,eligibleCount:2,protectedCount:1});
    x.preview.response.message.availableSlots = 2;
    x.intent.sales = [{slot:0,bulk:true}];
    const run = () => new TradeAudit().preview(x.before,x.preview,x.intent);
    run();
    line.protectedCount = 0;
    assert.throws(run);
    line.protectedCount = 1;
    sales.push({source:{containerId:'背包',slot:1,expectedLease:'s1'},scope:'slot',quantity:1});
    x.intent.sales.push({slot:1,quantity:1});
    x.preview.response.message.saleLines.push({...line,sourceIdentity:'bag:1',scope:'slot',
        quantity:1,matchedCount:1,eligibleCount:1,protectedCount:0});
    assert.throws(run,/overlap/);
});

test('purchase identity, rounded line total and the two quantity bounds are independent', () => {
    const x = fixture();
    const product = {catalogIndex:4,itemName:'军用帆布',displayName:'布',icon:'cloth',
        basePrice:1001,unitPrice:850,maxQuantity:40,locked:false};
    x.before.state.catalog = [product];
    x.before.state.buyRatePermille = 850;
    x.before.state.balance = 5000;
    const {basePrice,locked,...fields} = product;
    const row = {...fields,itemKind:'stack',limitingReason:'insufficient_money',
        quantity:3,destinationView:'material',total:2552,purchaseLimit:40,
        maxByCapacity:40,maxAffordable:5,maxPurchasable:5};
    x.intent = {buy:{name:product.itemName,quantity:3}};
    Object.assign(x.preview.request.message.payload,{purchases:[{catalogIndex:4,quantity:3}],sales:[]});
    Object.assign(x.preview.response.message,{purchaseLines:[row],saleLines:[],buyTotal:2552,
        sellTotal:0,netDelta:-2552,projectedBalance:2448});
    const run = () => new TradeAudit().preview(x.before,x.preview,x.intent);
    run();
    for (const key of ['displayName','icon','itemName','destinationView','quantity','total','maxPurchasable']) {
        const original = row[key];
        row[key] = typeof original === 'number' ? original + 1 : 'changed';
        assert.throws(run);
        row[key] = original;
    }
});
