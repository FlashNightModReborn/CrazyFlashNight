#!/usr/bin/env node
'use strict';

const assert = require('assert');
const path = require('path');
const Cart = require('../launcher/web/modules/kshop-cart-controller.js');
const Runtime = require('../launcher/web/modules/kshop-runtime.js');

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

function clone(value) {
    return JSON.parse(JSON.stringify(value));
}

const catalog = Array.from({length:41}, (_, idx) => ({
    idx, id:`catalog.${idx}`, item:`rule.${idx}`, type:'测试专柜', price:1,
    displayname:`商品 ${idx}`, majorType:'消耗品', subType:'药剂', actionType:'',
    weaponType:'', setId:'', setName:'', setOrder:0, level:0,
    icon:`icon.${idx}`, maxQuantity:999999
}));

function bulk(cart) {
    return {
        success:true, catalog, playerLevel:1, reverseLevel:0, kpoints:100,
        cart:clone(cart || []), cartAdjusted:false, purchased:[], purchasedToken:'shop.recovery.1'
    };
}

function createHarness(cart, options) {
    options = options || {};
    const state = {
        cart:clone(cart), queue:[], calls:[], failures:[], results:[], bulkCalls:0
    };
    const coordinator = new Runtime.KShopWriteCoordinator({
        request(cmd, payload, callback) {
            const request = {cmd, payload:clone(payload), callback, cancelled:false};
            state.calls.push(cmd);
            state.queue.push({kind:'request', request});
        },
        getCart:() => clone(state.cart),
        applyBulkSnapshot:options.applyBulkSnapshot || function() {},
        onSaveFailure(result) { state.failures.push(clone(result)); },
        setTimer(callback, delay) {
            const timer = {callback, delay, cancelled:false};
            state.queue.push({kind:'timer', timer});
            return timer;
        },
        clearTimer(timer) { if (timer) timer.cancelled = true; },
        debounceMs:1
    });

    function step() {
        let task;
        while (state.queue.length) {
            task = state.queue.shift();
            if (task.kind === 'timer' && task.timer.cancelled) continue;
            if (task.kind === 'request' && task.request.cancelled) continue;
            break;
        }
        if (!task || (task.kind === 'timer' && task.timer.cancelled)
                || (task.kind === 'request' && task.request.cancelled)) return false;
        if (task.kind === 'timer') {
            task.timer.callback();
            return true;
        }
        const request = task.request;
        if (request.cmd === 'saveCart') {
            if (options.localNormalize) {
                const normalized = Runtime.KShopProtocol.normalizeRequest('saveCart', request.payload);
                if (!normalized) {
                    request.callback({success:false, error:'invalid_payload', clientSynthetic:true,
                        cartLineCount:request.payload.cart.length}, 'not_sent');
                    return true;
                }
            }
            const response = options.save
                ? options.save(request, state)
                : {success:true, v:1, cart:request.payload.cart, adjusted:false};
            request.callback(response);
            return true;
        }
        if (request.cmd === 'bulkQuery') {
            state.bulkCalls++;
            const response = options.bulk
                ? options.bulk(request, state)
                : bulk(options.snapshotCart ? options.snapshotCart(state) : state.cart);
            request.callback(response);
            return true;
        }
        throw new Error('unexpected command: ' + request.cmd);
    }

    function run(limit) {
        limit = limit || 64;
        let steps = 0;
        while (state.queue.some(task => !(task.kind === 'timer' ? task.timer.cancelled : task.request.cancelled))) {
            assert.ok(steps < limit, `recovery exceeded ${limit} bounded steps`);
            assert.strictEqual(step(), true);
            steps++;
        }
        return steps;
    }

    coordinator.open();
    return {state, coordinator, step, run};
}

function beginAutosave(harness) {
    assert.strictEqual(harness.coordinator.markCartChanged(), true);
}

function saveCount(state) {
    return state.calls.filter(cmd => cmd === 'saveCart').length;
}

test('cart accepts only forty distinct lines while same-line increments remain available', () => {
    const forty = Array.from({length:40}, (_, idx) => ({idx, qty:1}));
    const merged = Cart.addItem(forty, 3, 1, true, 10);
    assert.strictEqual(merged.changed, true);
    assert.strictEqual(merged.cart.length, 40);
    assert.strictEqual(merged.cart[3].qty, 2);
    const rejected = Cart.addItem(forty, 40, 1, true, 10);
    assert.strictEqual(rejected.changed, false);
    assert.strictEqual(rejected.error, 'cart_line_limit');
    assert.strictEqual(rejected.cart.length, 40);
    assert.deepStrictEqual(forty[0], {idx:0, qty:1});
    const illegal = forty.concat([{idx:40, qty:1}]);
    assert.strictEqual(Cart.adjustItem(illegal, 40, 0, true).cart.length, 40);

    let authority = clone(forty);
    let dirty = 0;
    const toasts = [];
    const controller = new Cart.CartController({
        state:{
            getCart:() => authority,
            findCatalogItem:idx => catalog[idx],
            isStackable:() => true,
            isLocked:() => false,
            canEdit:() => true
        },
        intent:{
            replaceCart:next => { authority = next; },
            markDirty:() => { dirty++; },
            refreshControls:() => {},
            toast:message => { toasts.push(message); }
        }
    });
    assert.strictEqual(controller.addCatalogIntent(40, 1), false);
    assert.strictEqual(dirty, 0);
    assert.strictEqual(authority.length, 40);
    assert.ok(toasts.some(message => message.includes('40种商品')));
    assert.strictEqual(controller.addCatalogIntent(3, 1), true);
    assert.strictEqual(dirty, 1);
    assert.strictEqual(authority.length, 40);
});

test('facade marks only local normalization failure as not_sent', () => {
    let coordinator;
    let ports;
    let registration;
    let bridgeSends = 0;
    const names = ['KShopRequestMux','KShopWriteCoordinator','InventoryRuntime',
        'KShopCatalogPresenter','KShopCartController','KShopTooltipPresenter',
        'KShopOwnedInventoryPresenter','KShopProcurementNavigation','KShopClaimBatch',
        'Bridge','Panels'];
    const Catalog = require('../launcher/web/modules/kshop-catalog-presenter.js');
    const Tooltip = require('../launcher/web/modules/kshop-tooltip-presenter.js');
    const Owned = require('../launcher/web/modules/kshop-owned-inventory-presenter.js');
    const ProcurementNavigation = require('../launcher/web/modules/kshop-procurement-navigation.js');
    const InventoryRuntime = require('../launcher/web/modules/inventory-runtime.js');
    class CapturingCoordinator extends Runtime.KShopWriteCoordinator {
        constructor(options) {
            super(options);
            coordinator = this;
            ports = options;
        }
    }
    Object.assign(global, {
        KShopRequestMux:Runtime.KShopRequestMux,
        KShopWriteCoordinator:CapturingCoordinator,
        InventoryRuntime,
        KShopCatalogPresenter:Catalog,
        KShopCartController:Cart,
        KShopTooltipPresenter:Tooltip,
        KShopOwnedInventoryPresenter:Owned,
        KShopProcurementNavigation:ProcurementNavigation,
        KShopClaimBatch:require('../launcher/web/modules/kshop-claim-batch.js'),
        Bridge:{on:() => {}, send:() => { bridgeSends++; return true; }},
        Panels:{register:(id, contract) => { registration = {id, contract}; }}
    });
    const facadePath = require.resolve('../launcher/web/modules/kshop.js');
    delete require.cache[facadePath];
    try {
        require(facadePath);
        assert.strictEqual(registration.id, 'kshop');
        assert.ok(coordinator && ports);
        const lines = Array.from({length:41}, (_, idx) => ({idx, qty:1}));
        let response;
        let delivery;
        ports.request('saveCart', {cart:lines}, (result, metadata) => {
            response = result;
            delivery = metadata;
        });
        assert.strictEqual(delivery, 'not_sent');
        assert.strictEqual(response.error, 'invalid_payload');
        assert.strictEqual(response.cartLineCount, 41);
        assert.strictEqual(bridgeSends, 0);

        let muxResponse;
        let muxDelivery;
        const mux = new Runtime.KShopRequestMux({send:() => false});
        mux.openSession({ownerPanel:'kshop', panelInstanceId:'kshop.recovery.mux'});
        mux.request('shop', 'bulkQuery', {}, (result, metadata) => {
            muxResponse = result;
            muxDelivery = metadata;
        });
        assert.strictEqual(muxResponse.error, 'disconnected');
        assert.notStrictEqual(muxDelivery, 'not_sent');
        mux.destroy();
        assert.strictEqual(bridgeSends, 0);

        coordinator.open();
        ports.acceptSavedCart(lines, false);
        assert.strictEqual(coordinator.markCartChanged(), true);
        let saveResult;
        coordinator._sendSave('autosave', result => { saveResult = result; });
        assert.strictEqual(saveResult.success, false);
        assert.strictEqual(saveResult.error, 'invalid_payload');
        assert.strictEqual(coordinator.debugState().canEditCart, true);
        assert.strictEqual(coordinator.debugState().reconcileBlocked, false);
        assert.strictEqual(bridgeSends, 0);
    } finally {
        if (coordinator) coordinator.forceClose();
        delete require.cache[facadePath];
        for (const name of names) delete global[name];
    }
});

test('local invalid draft performs no mux write or reconcile and remains editable', () => {
    const lines = Array.from({length:41}, (_, idx) => ({idx, qty:1}));
    const harness = createHarness(lines, {localNormalize:true});
    beginAutosave(harness);
    harness.run();
    assert.strictEqual(saveCount(harness.state), 1);
    assert.strictEqual(harness.state.bulkCalls, 0);
    assert.strictEqual(harness.coordinator.debugState().canEditCart, true);
    assert.strictEqual(harness.coordinator.debugState().dirty, true);
    assert.strictEqual(harness.state.failures.length, 1);
    assert.strictEqual(harness.state.failures[0].error, 'invalid_payload');
    assert.strictEqual(harness.state.cart.length, 41);
});

test('ordinary close fails cleanly after local rejection and succeeds after correction', () => {
    const lines = Array.from({length:41}, (_, idx) => ({idx, qty:1}));
    const harness = createHarness(lines, {localNormalize:true});
    beginAutosave(harness);
    harness.run();
    let closeResult;
    assert.strictEqual(harness.coordinator.close(result => { closeResult = result; }), true);
    harness.run();
    assert.strictEqual(closeResult.success, false);
    assert.strictEqual(harness.coordinator.debugState().closing, false);
    assert.strictEqual(saveCount(harness.state), 2);
    harness.state.cart.pop();
    assert.strictEqual(harness.coordinator.markCartChanged(), true);
    harness.run();
    assert.strictEqual(harness.coordinator.debugState().dirty, false);
    closeResult = null;
    assert.strictEqual(harness.coordinator.close(result => { closeResult = result; }), true);
    harness.run();
    assert.deepStrictEqual(closeResult, {success:true});
    assert.strictEqual(saveCount(harness.state), 3);
    assert.strictEqual(harness.state.bulkCalls, 0);
});

test('persistent authoritative rejection performs one save and one read without retrying', () => {
    const harness = createHarness([{idx:0, qty:1}], {
        save:() => ({success:false, error:'access_denied'}),
        snapshotCart:() => []
    });
    beginAutosave(harness);
    harness.run();
    assert.strictEqual(saveCount(harness.state), 1);
    assert.strictEqual(harness.state.bulkCalls, 1);
    assert.strictEqual(harness.coordinator.debugState().canEditCart, true);
    assert.strictEqual(harness.coordinator.debugState().dirty, true);
    assert.strictEqual(harness.state.failures.length, 1);
    assert.strictEqual(harness.state.failures[0].success, false);
    assert.strictEqual(harness.state.failures[0].error, 'cart_not_saved');
    assert.strictEqual(harness.state.failures[0].cause, 'access_denied');
    assert.strictEqual(harness.state.failures[0].reconciled, true);
    assert.ok(harness.state.failures[0].snapshot);
});

test('busy autosave stops without a timer and explicit close creates only one new attempt', () => {
    const harness = createHarness([{idx:0, qty:1}], {
        save:() => ({success:false, error:'busy'})
    });
    beginAutosave(harness);
    harness.run();
    assert.strictEqual(saveCount(harness.state), 1);
    assert.strictEqual(harness.state.bulkCalls, 0);
    assert.strictEqual(harness.coordinator.debugState().canEditCart, true);
    assert.strictEqual(harness.coordinator.debugState().dirty, true);
    assert.strictEqual(harness.state.failures.length, 1);
    let closeResult;
    harness.coordinator.close(result => { closeResult = result; });
    harness.run();
    assert.strictEqual(saveCount(harness.state), 2);
    assert.strictEqual(closeResult.error, 'busy');
    assert.strictEqual(harness.coordinator.debugState().closing, false);
});

test('unknown save followed by matching snapshot succeeds without replay', () => {
    const harness = createHarness([{idx:0, qty:2}], {
        save:() => ({success:false, error:'timeout'}),
        snapshotCart:state => state.cart
    });
    beginAutosave(harness);
    harness.run();
    assert.strictEqual(saveCount(harness.state), 1);
    assert.strictEqual(harness.state.bulkCalls, 1);
    assert.strictEqual(harness.coordinator.debugState().dirty, false);
    assert.strictEqual(harness.coordinator.debugState().canEditCart, true);
    assert.strictEqual(harness.state.failures.length, 0);
});

test('fractional catalog can reconcile an unknown save, malformed summary cannot unlock or replay', () => {
    for (const weightLayers of [0.5,1.5,3.5,-0.25,'1.5',1000001]) {
        const valid = typeof weightLayers === 'number' && weightLayers <= 1000000;
        const harness = createHarness([{idx:0, qty:2}], {
            save:() => ({success:false, error:'timeout'}),
            bulk:(_request,state) => {
                const response = bulk(state.cart);
                response.catalog = clone(response.catalog);
                response.catalog[0].balanceSummary = {state:'confirmed',weightLayers,formula:1,level:30};
                return response;
            }
        });
        beginAutosave(harness);
        harness.run();
        assert.strictEqual(saveCount(harness.state),1);
        assert.strictEqual(harness.state.bulkCalls,1);
        assert.strictEqual(harness.coordinator.debugState().reconcileBlocked,!valid);
        assert.strictEqual(harness.coordinator.debugState().canEditCart,valid);
        if (!valid) {
            assert.strictEqual(harness.coordinator.retryReconcile(),true);
            harness.run();
            assert.strictEqual(saveCount(harness.state),1);
            assert.strictEqual(harness.state.bulkCalls,2);
            assert.strictEqual(harness.coordinator.debugState().reconcileBlocked,true);
        }
    }
});

test('unknown save followed by a different snapshot returns unsaved without replay', () => {
    const harness = createHarness([{idx:0, qty:2}], {
        save:() => ({success:false, error:'timeout'}),
        snapshotCart:() => []
    });
    beginAutosave(harness);
    harness.run();
    assert.strictEqual(saveCount(harness.state), 1);
    assert.strictEqual(harness.state.bulkCalls, 1);
    assert.strictEqual(harness.coordinator.debugState().dirty, true);
    assert.strictEqual(harness.coordinator.debugState().canEditCart, true);
    assert.strictEqual(harness.state.failures.length, 1);
    assert.strictEqual(harness.state.failures[0].error, 'cart_not_saved');
    assert.strictEqual(harness.state.failures[0].cause, 'timeout');
});

test('failed snapshot recovery blocks writes and each explicit retry performs only one read', () => {
    const harness = createHarness([{idx:0, qty:1}], {
        save:() => ({success:false, error:'timeout'}),
        bulk:() => ({success:false, error:'disconnected'})
    });
    beginAutosave(harness);
    harness.run();
    assert.strictEqual(harness.coordinator.debugState().reconcileBlocked, true);
    assert.strictEqual(harness.coordinator.debugState().canEditCart, false);
    assert.strictEqual(saveCount(harness.state), 1);
    assert.strictEqual(harness.state.bulkCalls, 1);
    assert.strictEqual(harness.coordinator.retryReconcile(), true);
    harness.run();
    assert.strictEqual(saveCount(harness.state), 1);
    assert.strictEqual(harness.state.bulkCalls, 2);
    assert.strictEqual(harness.coordinator.debugState().reconcileBlocked, true);
});

test('a newer revision created during save is saved once and closes successfully', () => {
    const harness = createHarness([{idx:0, qty:1}]);
    beginAutosave(harness);
    assert.strictEqual(harness.step(), true);
    harness.state.cart[0].qty = 2;
    assert.strictEqual(harness.coordinator.markCartChanged(), true);
    harness.run();
    assert.strictEqual(saveCount(harness.state), 2);
    assert.strictEqual(harness.coordinator.debugState().revision, 2);
    assert.strictEqual(harness.coordinator.debugState().savedRevision, 2);
    assert.strictEqual(harness.coordinator.debugState().dirty, false);
    let closeResult;
    harness.coordinator.close(result => { closeResult = result; });
    harness.run();
    assert.deepStrictEqual(closeResult, {success:true});
    assert.strictEqual(saveCount(harness.state), 2);
});

process.stdout.write(`KShop recovery tests: ${passed} passed, ${failed} failed\n`);
if (failed) process.exitCode = 1;
