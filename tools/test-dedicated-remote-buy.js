#!/usr/bin/env node
'use strict';

// Dedicated 6-workshop remote-buy ("补齐材料") contract & UI integration test.
// Loads PanelRuntime, InventoryRuntime, CraftingRuntime, CraftingWorkshopSession,
// CraftingPanel, and all 6 dedicated workshops inside a minimal DOM/Bridge VM sandbox.
//
// Usage: node tools/test-dedicated-remote-buy.js

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const MODULES_DIR = path.join(ROOT, 'launcher', 'web', 'modules');
const BARTENDING_SPEC = JSON.parse(fs.readFileSync(path.join(MODULES_DIR, 'bartending-spec.json'), 'utf8'));

let passed = 0;
function check(name, cond, detail) {
    if (!cond) {
        throw new Error(name + (detail ? ': ' + detail : ''));
    }
    passed++;
    console.log('  PASS ' + name);
}

/* ── Minimal CSS selector matcher supporting class, tag, [attr], [attr*="val"], descendant/child ── */
function matchSimpleSelector(el, simple) {
    if (!el || !el.tagName) return false;
    let rest = simple.trim();
    if (!rest) return false;
    if (rest.indexOf(':last-child') !== -1) {
        const idx = rest.indexOf(':last-child');
        rest = rest.slice(0, idx) + rest.slice(idx + ':last-child'.length);
        if (!el.parentNode || !el.parentNode.children.length
                || el.parentNode.children[el.parentNode.children.length - 1] !== el) {
            return false;
        }
    }
    const tagMatch = rest.match(/^[a-zA-Z][a-zA-Z0-9-]*/);
    if (tagMatch) {
        if (el.tagName.toLowerCase() !== tagMatch[0].toLowerCase()) return false;
        rest = rest.slice(tagMatch[0].length);
    }
    const attrRe = /\[([^\]=*~^$|]+)(?:(\*?)=["']?([^"'\]]*)["']?)?\]/g;
    let am;
    while ((am = attrRe.exec(rest)) !== null) {
        const attrName = am[1];
        const op = am[2] || '';
        const expected = am[3];
        const actual = el.getAttribute(attrName);
        if (actual == null) return false;
        if (expected !== undefined && am[0].indexOf('=') !== -1) {
            if (op === '*') {
                if (String(actual).indexOf(expected) === -1) return false;
            } else if (String(actual) !== expected) {
                return false;
            }
        }
    }
    rest = rest.replace(attrRe, '');
    const classRe = /\.([a-zA-Z0-9_-]+)/g;
    let cm;
    const classes = String(el.className || '').split(/\s+/).filter(Boolean);
    while ((cm = classRe.exec(rest)) !== null) {
        if (classes.indexOf(cm[1]) === -1) return false;
    }
    rest = rest.replace(classRe, '');
    return rest.trim() === '';
}

function matchSingleSelector(el, selector) {
    const parts = selector.trim().split(/\s+/);
    if (!parts.length) return false;
    if (!matchSimpleSelector(el, parts[parts.length - 1])) return false;
    let cur = el.parentNode;
    for (let i = parts.length - 2; i >= 0; i--) {
        while (cur && !matchSimpleSelector(cur, parts[i])) {
            cur = cur.parentNode;
        }
        if (!cur) return false;
        cur = cur.parentNode;
    }
    return true;
}

function matchesSelector(el, selectorList) {
    const selectors = String(selectorList || '').split(',');
    for (let i = 0; i < selectors.length; i++) {
        if (matchSingleSelector(el, selectors[i])) return true;
    }
    return false;
}

function createHarness() {
    let focusedEl = null;
    const docListeners = {};

    function makeEl(tag) {
        let _text = '';
        let _html = '';
        const el = {
            tagName: String(tag || 'div').toUpperCase(),
            nodeType: 1,
            children: [],
            childNodes: [],
            value: '',
            disabled: false,
            hidden: false,
            type: '',
            inputMode: '',
            scrollTop: 0,
            offsetWidth: 204,
            offsetHeight: 30,
            clientWidth: 640,
            clientHeight: 420,
            parentNode: null,
            _listeners: {},
            _attrs: {},
            style: {},
            isContentEditable: false,
            className: '',
            get isConnected() {
                let p = el;
                while (p) {
                    if (p === rootDocBody) return true;
                    p = p.parentNode;
                }
                return false;
            },
            classList: {
                add(c) {
                    const parts = String(el.className || '').split(/\s+/).filter(Boolean);
                    if (parts.indexOf(c) < 0) parts.push(c);
                    el.className = parts.join(' ');
                },
                remove(c) {
                    const parts = String(el.className || '').split(/\s+/).filter(function(x) { return x && x !== c; });
                    el.className = parts.join(' ');
                },
                toggle(c, force) {
                    const has = el.classList.contains(c);
                    const next = force === undefined ? !has : !!force;
                    if (next) el.classList.add(c);
                    else el.classList.remove(c);
                    return next;
                },
                contains(c) {
                    return String(el.className || '').split(/\s+/).filter(Boolean).indexOf(c) >= 0;
                }
            },
            setAttribute(k, v) { el._attrs[k] = String(v); },
            getAttribute(k) { return Object.prototype.hasOwnProperty.call(el._attrs, k) ? el._attrs[k] : null; },
            hasAttribute(k) { return Object.prototype.hasOwnProperty.call(el._attrs, k); },
            removeAttribute(k) { delete el._attrs[k]; },
            appendChild(c) {
                if (c.parentNode) c.parentNode.removeChild(c);
                c.parentNode = el;
                el.children.push(c);
                el.childNodes = el.children;
                return c;
            },
            insertBefore(c, ref) {
                if (!ref) return el.appendChild(c);
                if (c.parentNode) c.parentNode.removeChild(c);
                const idx = el.children.indexOf(ref);
                if (idx < 0) return el.appendChild(c);
                c.parentNode = el;
                el.children.splice(idx, 0, c);
                el.childNodes = el.children;
                return c;
            },
            removeChild(c) {
                const i = el.children.indexOf(c);
                if (i >= 0) el.children.splice(i, 1);
                c.parentNode = null;
                return c;
            },
            remove() {
                if (el.parentNode) el.parentNode.removeChild(el);
            },
            contains(node) {
                let p = node;
                while (p) {
                    if (p === el) return true;
                    p = p.parentNode;
                }
                return false;
            },
            closest(sel) {
                let p = el;
                while (p) {
                    if (matchesSelector(p, sel)) return p;
                    p = p.parentNode;
                }
                return null;
            },
            querySelector(sel) {
                return el.querySelectorAll(sel)[0] || null;
            },
            querySelectorAll(sel, out) {
                out = out || [];
                for (let i = 0; i < el.children.length; i++) {
                    const child = el.children[i];
                    if (matchesSelector(child, sel)) out.push(child);
                    child.querySelectorAll(sel, out);
                }
                return out;
            },
            getBoundingClientRect() {
                return { left: 0, top: 0, width: 120, height: 120, right: 120, bottom: 120 };
            },
            addEventListener(type, fn) {
                (el._listeners[type] = el._listeners[type] || []).push(fn);
            },
            removeEventListener(type, fn) {
                if (!el._listeners[type]) return;
                el._listeners[type] = el._listeners[type].filter(function(f) { return f !== fn; });
            },
            dispatchEvent(type, ev) {
                ev = ev || {};
                ev.target = ev.target || el;
                ev.currentTarget = el;
                if (typeof ev.stopPropagation !== 'function') ev.stopPropagation = function() {};
                if (typeof ev.preventDefault !== 'function') ev.preventDefault = function() { ev.defaultPrevented = true; };
                const list = (el._listeners[type] || []).slice();
                for (let i = 0; i < list.length; i++) list[i](ev);
            },
            click() {
                if (el.disabled) return;
                el.dispatchEvent('click', { target: el });
            },
            focus() { focusedEl = el; },
            blur() { if (focusedEl === el) focusedEl = null; }
        };
        Object.defineProperty(el, 'textContent', {
            get() {
                if (_text) return _text;
                return el.children.map(function(c) { return c.textContent; }).join('');
            },
            set(v) { _text = String(v == null ? '' : v); el.children.length = 0; }
        });
        Object.defineProperty(el, 'innerHTML', {
            get() { return _html; },
            set(v) { _html = String(v == null ? '' : v); _text = ''; el.children.length = 0; }
        });
        return el;
    }

    const rootDocBody = makeEl('body');
    const bridgeListeners = {};
    const toasts = [];
    const cues = [];
    let registeredCrafting = null;
    let activePanel = 'crafting';
    let bridgeMessages = [];
    let responder = null;
    let instanceSeq = 0;

    const documentStub = {
        get activeElement() { return focusedEl; },
        createElement: makeEl,
        createElementNS: function(ns, tag) { return makeEl(tag); },
        addEventListener(type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); },
        removeEventListener(type, fn) {
            if (!docListeners[type]) return;
            docListeners[type] = docListeners[type].filter(function(f) { return f !== fn; });
        }
    };

    const sandbox = {
        console: console,
        document: documentStub,
        Date: Date,
        Math: Math,
        JSON: JSON,
        Number: Number,
        String: String,
        Array: Array,
        Object: Object,
        Error: Error,
        isFinite: isFinite,
        isNaN: isNaN,
        parseInt: parseInt,
        parseFloat: parseFloat,
        encodeURIComponent: encodeURIComponent,
        setTimeout: setTimeout,
        clearTimeout: clearTimeout,
        setInterval: function() { return 1; },
        clearInterval: function() {},
        setImmediate: setImmediate,
        fetch: function() {
            return Promise.resolve({ ok: true, json: function() { return Promise.resolve(BARTENDING_SPEC); } });
        },
        window: {},
        Bridge: {
            on(type, fn) {
                (bridgeListeners[type] = bridgeListeners[type] || []).push(fn);
            },
            off(type, fn) {
                if (!bridgeListeners[type]) return;
                bridgeListeners[type] = bridgeListeners[type].filter(function(f) { return f !== fn; });
            },
            send(msg) {
                bridgeMessages.push(msg);
                if (msg && msg.type === 'panel' && msg.domain === 'crafting' && msg.cmd !== 'close') {
                    const reply = responder ? responder(msg) : { success: false, error: 'no_responder' };
                    const envelope = Object.assign({
                        type: 'panel_resp',
                        domain: 'crafting',
                        panel: 'crafting',
                        panelInstanceId: msg.panelInstanceId,
                        cmd: msg.cmd,
                        callId: msg.callId
                    }, reply || {});
                    setImmediate(function() {
                        const listeners = (bridgeListeners.panel_resp || []).slice();
                        for (let i = 0; i < listeners.length; i++) listeners[i](envelope);
                    });
                }
                return true;
            }
        },
        Panels: {
            register(name, api) {
                if (name === 'crafting') registeredCrafting = api;
            },
            getActive() { return activePanel; }
        },
        Workbench: {
            clearElement(node) {
                while (node && node.children.length) node.removeChild(node.children[0]);
            }
        },
        PanelScale: {
            attach() { return { detach() {} }; }
        },
        PanelTooltip: {
            createScope() {
                return {
                    bindAsyncHover() {},
                    bind() {},
                    releaseTree() {},
                    dispose() {}
                };
            },
            bindAsyncHover() {},
            releaseTree() {}
        },
        Toast: {
            add(msg, severity) { toasts.push({ msg: msg, severity: severity || 'info' }); }
        },
        BootstrapAudio: {
            cue(name) { cues.push(name); },
            isSfxEnabled() { return true; }
        },
        Icons: {
            html(name, cls) { return '<span class="' + (cls || '') + '"></span>'; },
            resolveStatic() { return ''; }
        }
    };
    sandbox.window = sandbox;
    sandbox.window.__CRAFTING_CONFIG__ = { requestTimeoutMs: 5000, sessionNonce: 'test.nonce' };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);

    [
        'panel-runtime.js',
        'inventory-runtime.js',
        'crafting-runtime.js',
        'crafting-workshop-session.js',
        'crafting-inventory-organizer.js',
        'crafting-detail-presenter.js',
        'cooking.js',
        'chemistry.js',
        'commune.js',
        'armory.js',
        'ironspear.js',
        'bartending.js',
        'crafting.js'
    ].forEach(function(file) {
        const full = path.join(MODULES_DIR, file);
        if (!fs.existsSync(full)) return;
        vm.runInContext(fs.readFileSync(full, 'utf8'), sandbox, { filename: file });
    });

    const shellEl = registeredCrafting.create();
    rootDocBody.appendChild(shellEl);

    return {
        sandbox: sandbox,
        shellEl: shellEl,
        api: registeredCrafting,
        panel: sandbox.CraftingPanel,
        toasts: toasts,
        cues: cues,
        getFocusedEl: function() { return focusedEl; },
        getBridgeMessages: function() { return bridgeMessages; },
        clearBridgeMessages: function() { bridgeMessages = []; },
        setResponder: function(fn) { responder = fn; },
        openCategory: function(category, extraInit) {
            registeredCrafting.onOpen(shellEl, Object.assign({
                view: 'recipes',
                category: category,
                panelInstanceId: 'inst.dedicated.' + (++instanceSeq)
            }, extraInit || {}));
        }
    };
}

function settle() {
    return new Promise(function(resolve) { setImmediate(resolve); });
}
async function flush(n) {
    for (let i = 0; i < (n || 6); i++) await settle();
}

/* ── Canonical schema builders matching CraftingRuntime.RequestMux validation ── */
function makeCatalogOutput(name) {
    return {
        name: name, displayName: name, icon: name, itemKind: 'stack',
        value: 1, quantity: 1, enhancementLevel: 0,
        majorType: '消耗品', use: '药剂', actionType: '', weaponType: '',
        setId: '', setName: '', setOrder: 0
    };
}

function makeProjectedOutput(name, qty) {
    return Object.assign(makeCatalogOutput(name), {
        value: qty, quantity: qty, requiredLevel: 1
    });
}

function makeOwned(n) {
    return {
        bag: n, drug: 0, equipped: 0, battleBox: 0, material: 0, information: 0,
        usable: n, total: n, usableMaxEnhancement: 0, totalMaxEnhancement: 0
    };
}

function makeRecipe(opts) {
    const ready = opts.ready === true;
    const avail = opts.availability || (ready ? 'ready' : 'material_missing');
    const rec = {
        recipeId: opts.recipeId,
        recipeIndex: opts.recipeIndex,
        title: opts.title,
        output: makeCatalogOutput(opts.title),
        owned: makeOwned(opts.owned || 0),
        plannedCrafts: 0,
        baseCost: opts.baseCost || { money: 0, kpoints: 0 },
        materialCount: opts.materialCount || 1,
        batchEligible: opts.batchEligible === true,
        canCraftOne: avail === 'ready',
        availability: avail
    };
    if (Object.prototype.hasOwnProperty.call(opts, 'book')) rec.book = opts.book;
    if (Object.prototype.hasOwnProperty.call(opts, 'infrastructure')) rec.infrastructure = opts.infrastructure;
    if (Object.prototype.hasOwnProperty.call(opts, 'technique')) rec.technique = opts.technique;
    return rec;
}

function makeSnapshot(opts) {
    const snap = {
        success: true, v: 1, category: opts.category, gender: '男',
        recipes: opts.recipes,
        balance: opts.balance || { money: 5000, kpoints: 0 },
        skills: { reverseLevel: 0, smithEnabled: false, smithLevel: 0 },
        procurement: { revision: 0, directShopNavigation: !!opts.directShopNavigation },
        note: '就绪'
    };
    if (opts.battleBoxAccessible === true) snap.battleBoxAccessible = true;
    return snap;
}

function makeMaterialRow(name, required, owned) {
    return {
        name: name, displayName: name, icon: name, itemKind: 'stack',
        required: required, owned: owned, maxEnhancement: 0, isQuantity: true,
        tier: '', consumed: true, enough: owned >= required,
        storageKind: 'material_collection', craftingSources: [],
        procurement: {
            itemName: name, required: required, requiredEnhancement: 0,
            usableOwned: owned, equippedOwned: 0, battleBoxOwned: 0, totalOwned: owned,
            usableMaxEnhancement: 0, equippedMaxEnhancement: 0,
            battleBoxMaxEnhancement: 0, totalMaxEnhancement: 0,
            obtainMissing: Math.max(0, required - owned), relocateMissing: 0,
            needsEnhancement: false, craftRequired: required, taskRequired: 0,
            plannedRecipeCount: 0, activeTaskCount: 0,
            reasons: [{ kind: 'craft', sourceId: 'current', label: '当前合成', required: required, mode: 'consume' }],
            sources: []
        }
    };
}

function cloneJson(v) { return JSON.parse(JSON.stringify(v)); }

function makePreview(opts) {
    const craftCount = opts.craftCount || 1;
    const mats = opts.materials || [];
    const enoughMaterials = mats.every(function(m) { return m.enough === true; });
    const canCommit = opts.canCommit !== undefined ? !!opts.canCommit : enoughMaterials;
    const output = makeProjectedOutput(opts.outputName, craftCount);
    const delivery = {
        available: true, storageKind: 'material_collection', mode: 'increment',
        physicalSlot: -1, quantity: craftCount
    };
    const cost = { money: 0, kpoints: 0 };
    const preview = {
        success: true, v: 1, category: opts.category, recipeIndex: opts.recipeIndex,
        craftCount: craftCount, batchEligible: opts.batchEligible === true,
        maxCraftCount: canCommit ? (opts.batchEligible ? 10 : 1) : 0,
        output: output, materials: mats, cost: cost,
        balance: opts.balance || { money: 5000, kpoints: 0 },
        skills: { reverseLevel: 0, smithEnabled: false, smithLevel: 0 },
        levelAllowed: true, enoughMaterials: enoughMaterials,
        enoughMoney: true, enoughKpoints: true, enoughSpace: true,
        canCommit: canCommit,
        blockingError: canCommit ? '' : (opts.blockingError || 'material_missing'),
        outputDelivery: delivery,
        infrastructure: []
    };
    if (opts.technique) preview.technique = cloneJson(opts.technique);
    if (opts.useBattleBox === true) preview.useBattleBox = true;
    if (canCommit) {
        preview.craftToken = opts.craftToken || ('craft.' + opts.category + '.' + opts.recipeIndex);
        const plan = {
            category: opts.category, recipeIndex: opts.recipeIndex, craftCount: craftCount,
            output: cloneJson(output), materials: cloneJson(mats), infrastructure: [],
            outputDelivery: cloneJson(delivery), outputPrototype: null, cost: cloneJson(cost)
        };
        if (opts.technique) plan.technique = cloneJson(opts.technique);
        if (opts.useBattleBox === true) plan.useBattleBox = true;
        preview.acceptedPlan = plan;
    }
    return preview;
}

function makeBuyItem(name, qty, unitPrice) {
    return {
        name: name, displayName: name, icon: name, itemKind: 'stack',
        shopId: 'shop_a', shopLabel: '杂货铺', catalogIndex: 0,
        quantity: qty, basePrice: unitPrice, unitPrice: unitPrice, lineTotal: qty * unitPrice
    };
}

function makeUnpurchasableItem(name, missingQty, reasonLabel) {
    return {
        name: name, displayName: name, icon: name, itemKind: 'stack',
        missingQty: missingQty, reason: 'no_shop', reasonLabel: reasonLabel
    };
}

function makeQuote(opts) {
    const buy = opts.purchasableItems !== undefined
        ? opts.purchasableItems : [makeBuyItem('酱油', 2, 50)];
    const cant = opts.unpurchasableItems || [];
    let baseTotal = 0;
    for (let i = 0; i < buy.length; i++) baseTotal += buy[i].lineTotal;
    const errandFee = baseTotal > 0 ? Math.floor((baseTotal * 30 + 99) / 100) : 0;
    const totalCost = baseTotal + errandFee;
    const balance = opts.balance !== undefined ? opts.balance : 5000;
    const canAfford = balance >= totalCost;
    const canCommit = buy.length > 0 && canAfford;
    const quote = {
        success: true, v: 1,
        category: opts.category || '烹饪',
        recipeIndex: opts.recipeIndex || 0,
        craftCount: opts.craftCount || 1,
        buyRatePermille: 1000,
        errandFeePercent: 30,
        balance: balance,
        baseTotal: baseTotal,
        errandFee: errandFee,
        totalCost: totalCost,
        canAfford: canAfford,
        canCommit: canCommit,
        quoteToken: canCommit ? (opts.quoteToken || 'quote.tok.1') : '',
        purchasableItems: buy,
        unpurchasableItems: cant
    };
    if (opts.technique) quote.technique = cloneJson(opts.technique);
    if (opts.useBattleBox === true) quote.useBattleBox = true;
    return quote;
}

function makeRemoteBuyCommit(opts) {
    const items = opts.purchasedItems || [makeBuyItem('酱油', 2, 50)];
    let baseTotal = 0;
    for (let i = 0; i < items.length; i++) baseTotal += items[i].lineTotal;
    const errandFee = baseTotal > 0 ? Math.floor((baseTotal * 30 + 99) / 100) : 0;
    const totalCost = baseTotal + errandFee;
    return {
        success: true, v: 1, operation: 'remoteBuyCommit',
        category: opts.category,
        purchasedItems: items,
        baseTotal: baseTotal,
        errandFee: errandFee,
        errandFeePercent: 30,
        totalCost: totalCost,
        balance: opts.balance
    };
}

function makeV1Materials(names, owned) {
    return {
        success: true, v: 1, view: 'materials',
        materials: names.map(function(name) {
            return {
                name: name, displayName: name, icon: name,
                owned: owned, sourceCount: 0, useCount: 0, hasSourceSummary: false
            };
        })
    };
}

async function runTests() {
    console.log('[test-dedicated-remote-buy]');

    // 1. 烹饪: button rendered on missing material, modal opens, Escape closes only modal, confirm commits & clears button
    {
        const h = createHarness();
        let ownedMat = 0;
        let deliveryError = 'domain_cap';
        let balance = 5000;
        const dispatched = [];
        h.setResponder(function(msg) {
            dispatched.push(msg);
            if (msg.cmd === 'snapshot') {
                return makeSnapshot({
                    category: '烹饪',
                    directShopNavigation: true,
                    balance: { money: balance, kpoints: 0 },
                    recipes: [makeRecipe({
                        recipeId: 'craft.cook.1', recipeIndex: 0, title: '蛋炒饭', book: '家常菜',
                        batchEligible: true, ready: ownedMat >= 2
                    })]
                });
            }
            if (msg.cmd === 'preview') {
                return makePreview({
                    category: '烹饪', recipeIndex: 0, craftCount: msg.payload.craftCount,
                    batchEligible: true, outputName: '蛋炒饭',
                    materials: [makeMaterialRow('酱油', 2, ownedMat)],
                    canCommit: ownedMat >= 2, balance: { money: balance, kpoints: 0 }
                });
            }
            if (msg.cmd === 'remoteBuyPreview') {
                if (deliveryError) return {success:false, error:deliveryError};
                return makeQuote({
                    category: '烹饪', recipeIndex: 0, craftCount: msg.payload.craftCount,
                    balance: balance, purchasableItems: [makeBuyItem('酱油', 2, 50)]
                });
            }
            if (msg.cmd === 'remoteBuyCommit') {
                ownedMat = 2;
                balance -= 130;
                return makeRemoteBuyCommit({
                    category: '烹饪', purchasedItems: [makeBuyItem('酱油', 2, 50)], balance: balance
                });
            }
            return { success: false, error: 'unsupported' };
        });
        h.openCategory('烹饪');
        await flush();

        const slipBtn = h.shellEl.querySelectorAll('.cooking-slip')[0];
        assert(slipBtn, 'cooking slip rendered');
        slipBtn.click();
        const dishBtn = h.shellEl.querySelectorAll('.cooking-dish-photo')[0];
        assert(dishBtn, 'cooking dish card rendered');
        dishBtn.click();
        await flush();

        const remoteBtn = h.shellEl.querySelector('[data-crafting-remote-buy="true"]');
        check('cooking renders 补齐材料 button & tooltip when missing materials',
            !!remoteBtn && remoteBtn.textContent === '补齐材料'
            && remoteBtn.title.indexOf('30% 免跑腿费') !== -1);

        remoteBtn.click();
        await flush();
        check('dedicated workshop shows delivery rejection, keeps the draft and never sends a purchase',
            !h.shellEl.querySelector('.crafting-dedicated-modal-layer')
            && !dispatched.some(m => m.cmd === 'remoteBuyCommit')
            && h.toasts.some(t => t.msg.includes('已达持有上限')));
        deliveryError = '';

        remoteBtn.click();
        await flush();

        const modal = h.shellEl.querySelector('.crafting-dedicated-modal-layer');
        check('cooking clicking 补齐材料 opens dedicated confirmation modal with itemized details',
            !!modal
            && modal.textContent.indexOf('蛋炒饭 · 补齐所需材料') !== -1
            && modal.textContent.indexOf('免跑腿费（+30% 向上取整）：30 金币') !== -1);

        const escHandled = h.api.onRequestClose('escape');
        check('Escape closes dedicated modal before recipe card or panel',
            escHandled === true
            && !h.shellEl.querySelector('.crafting-dedicated-modal-layer')
            && h.panel.debugState().cooking.cardOpen === true);

        const remoteBtn2 = h.shellEl.querySelector('[data-crafting-remote-buy="true"]');
        remoteBtn2.click();
        await flush();
        const confirmBtn = h.shellEl.querySelector('.crafting-dedicated-modal-layer [data-action="confirm"]');
        assert(confirmBtn, 'confirm payment button rendered');
        confirmBtn.click();
        await flush();

        const commitCalls = dispatched.filter(function(m) { return m.cmd === 'remoteBuyCommit'; });
        check('cooking confirm sends remoteBuyCommit with expectedQuoteToken and hides button once satisfied',
            commitCalls.length === 1
            && commitCalls[0].payload.expectedQuoteToken === 'quote.tok.1'
            && !h.shellEl.querySelector('[data-crafting-remote-buy="true"]'));

        h.api.onClose();
    }

    // 2. 化学生产: stepper craftCount=2 forwarded in remoteBuyPreview & remoteBuyCommit
    {
        const h = createHarness();
        const calls = [];
        h.setResponder(function(msg) {
            calls.push(msg);
            if (msg.cmd === 'snapshot') {
                return makeSnapshot({
                    category: '化学生产',
                    balance: { money: 4000, kpoints: 0 },
                    recipes: [makeRecipe({
                        recipeId: 'craft.chem.1', recipeIndex: 0, title: '复合溶剂',
                        batchEligible: true, ready: false
                    })]
                });
            }
            if (msg.cmd === 'preview') {
                const req = 3 * msg.payload.craftCount;
                return makePreview({
                    category: '化学生产', recipeIndex: 0, craftCount: msg.payload.craftCount,
                    batchEligible: true, outputName: '复合溶剂',
                    materials: [makeMaterialRow('酒精', req, 1)], canCommit: false
                });
            }
            if (msg.cmd === 'remoteBuyPreview') {
                return makeQuote({
                    category: '化学生产', recipeIndex: 0, craftCount: msg.payload.craftCount,
                    balance: 4000, quoteToken: 'quote.chem.2',
                    purchasableItems: [makeBuyItem('酒精', 5, 50)]
                });
            }
            if (msg.cmd === 'remoteBuyCommit') {
                return makeRemoteBuyCommit({
                    category: '化学生产', purchasedItems: [makeBuyItem('酒精', 5, 50)], balance: 3675
                });
            }
            return { success: false, error: 'unsupported' };
        });
        h.openCategory('化学生产', { preferredRecipeIndex: 0, preferredCraftCount: 2 });
        await flush();

        const remoteBtn = h.shellEl.querySelector('.chem-foot [data-crafting-remote-buy="true"]');
        const hintEl = h.shellEl.querySelector('.chem-blueprint-note.remote-hint');
        check('chemistry renders 补齐材料 in footer and inline hint without altering arc rows',
            !!remoteBtn && !!hintEl && hintEl.textContent.indexOf('30% 免跑腿费') !== -1);

        remoteBtn.click();
        await flush();
        h.shellEl.querySelector('.crafting-dedicated-modal-layer [data-action="confirm"]').click();
        await flush();

        const pCall = calls.filter(function(m) { return m.cmd === 'remoteBuyPreview'; })[0];
        const cCall = calls.filter(function(m) { return m.cmd === 'remoteBuyCommit'; })[0];
        check('chemistry forwards updated craftCount=2 across preview and commit',
            pCall.payload.craftCount === 2 && cCall.payload.craftCount === 2
            && cCall.payload.expectedQuoteToken === 'quote.chem.2');

        h.api.onClose();
    }

    // 3. 公社防具: useBattleBox propagation & ambiguous write no-replay
    {
        const h = createHarness();
        const calls = [];
        let snapCount = 0;
        h.setResponder(function(msg) {
            calls.push(msg);
            if (msg.cmd === 'snapshot') {
                snapCount++;
                return makeSnapshot({
                    category: '公社防具', battleBoxAccessible: true,
                    balance: { money: 3000, kpoints: 0 },
                    recipes: [makeRecipe({
                        recipeId: 'craft.comm.1', recipeIndex: 0, title: '公社护甲',
                        batchEligible: false, ready: false
                    })]
                });
            }
            if (msg.cmd === 'preview') {
                return makePreview({
                    category: '公社防具', recipeIndex: 0, craftCount: 1,
                    useBattleBox: msg.payload.useBattleBox === true, outputName: '公社护甲',
                    materials: [makeMaterialRow('粗布', 4, 1)], canCommit: false
                });
            }
            if (msg.cmd === 'remoteBuyPreview') {
                return makeQuote({
                    category: '公社防具', recipeIndex: 0, craftCount: 1,
                    useBattleBox: msg.payload.useBattleBox === true, quoteToken: 'quote.comm.1',
                    purchasableItems: [makeBuyItem('粗布', 3, 40)]
                });
            }
            if (msg.cmd === 'remoteBuyCommit') {
                return { success: false, requiresReconcile: true, error: 'reconcile_required' };
            }
            return { success: false, error: 'unsupported' };
        });
        h.openCategory('公社防具');
        await flush();

        h.shellEl.querySelector('.comm-item').click();
        await flush();
        const bbBtn = h.shellEl.querySelector('[data-crafting-battlebox-toggle="1"]');
        assert(bbBtn, 'battleBox toggle rendered');
        bbBtn.click();
        await flush();

        const remoteBtn = h.shellEl.querySelector('.comm-doc-list-title [data-crafting-remote-buy="true"]');
        check('commune renders 补齐材料 inside list title row', !!remoteBtn);
        remoteBtn.click();
        await flush();

        check('battleBox toggle is disabled while dedicated remote-buy modal is open', bbBtn.disabled === true);
        const snapBeforeCommit = snapCount;
        h.shellEl.querySelector('.crafting-dedicated-modal-layer [data-action="confirm"]').click();
        await flush();

        const rbPrev = calls.filter(function(m) { return m.cmd === 'remoteBuyPreview'; })[0];
        const rbCommit = calls.filter(function(m) { return m.cmd === 'remoteBuyCommit'; });
        check('commune propagates useBattleBox:true and does not auto-replay ambiguous commit',
            rbPrev.payload.useBattleBox === true
            && rbCommit.length === 1
            && rbCommit[0].payload.useBattleBox === true
            && snapCount > snapBeforeCommit);

        h.api.onClose();
    }

    // 4. 武器合成 (ArmoryPanel): unpurchasable notice modal renders reasons cleanly without confirm button
    {
        const h = createHarness();
        h.setResponder(function(msg) {
            if (msg.cmd === 'snapshot') {
                return makeSnapshot({
                    category: '武器合成',
                    balance: { money: 9999, kpoints: 0 },
                    recipes: [makeRecipe({
                        recipeId: 'craft.arm.1', recipeIndex: 0, title: '试作步枪',
                        batchEligible: false, ready: false
                    })]
                });
            }
            if (msg.cmd === 'preview') {
                return makePreview({
                    category: '武器合成', recipeIndex: 0, craftCount: 1, outputName: '试作步枪',
                    materials: [makeMaterialRow('特殊核心', 1, 0)], canCommit: false
                });
            }
            if (msg.cmd === 'remoteBuyPreview') {
                return makeQuote({
                    category: '武器合成', recipeIndex: 0, craftCount: 1,
                    purchasableItems: [],
                    unpurchasableItems: [makeUnpurchasableItem('特殊核心', 1, '非 NPC 金币商店售卖材料')]
                });
            }
            return { success: false, error: 'unsupported' };
        });
        h.openCategory('武器合成');
        await flush();

        h.shellEl.querySelector('.arm-item').click();
        await flush();
        const remoteBtn = h.shellEl.querySelector('.arm-doc-list-title [data-crafting-remote-buy="true"]');
        assert(remoteBtn, 'armory remote buy button rendered');
        remoteBtn.click();
        await flush();

        const dialog = h.shellEl.querySelector('.crafting-dedicated-modal-layer .workbench-modal');
        check('armory unpurchasable quote shows notice modal with reasonLabel and no confirm button',
            !!dialog
            && dialog.getAttribute('data-modal-kind') === 'notice'
            && dialog.textContent.indexOf('非 NPC 金币商店售卖材料') !== -1
            && !dialog.querySelector('[data-action="confirm"]')
            && !!dialog.querySelector('[data-action="close"]'));

        h.api.onClose();
    }

    // 5. 铁枪会 (IronspearPanel): renders 补齐材料 in header & cleanup() removes open modal cleanly
    {
        const h = createHarness();
        h.setResponder(function(msg) {
            if (msg.cmd === 'snapshot') {
                return makeSnapshot({
                    category: '铁枪会',
                    balance: { money: 2000, kpoints: 0 },
                    recipes: [makeRecipe({
                        recipeId: 'craft.isp.1', recipeIndex: 0, title: '长矛弹',
                        batchEligible: true, ready: false
                    })]
                });
            }
            if (msg.cmd === 'preview') {
                return makePreview({
                    category: '铁枪会', recipeIndex: 0, craftCount: 1, batchEligible: true, outputName: '长矛弹',
                    materials: [makeMaterialRow('铁锭', 2, 0)], canCommit: false
                });
            }
            if (msg.cmd === 'remoteBuyPreview') {
                return makeQuote({
                    category: '铁枪会', recipeIndex: 0, craftCount: 1,
                    purchasableItems: [makeBuyItem('铁锭', 2, 50)]
                });
            }
            return { success: false, error: 'unsupported' };
        });
        h.openCategory('铁枪会');
        await flush();

        h.shellEl.querySelector('.isp-item').click();
        await flush();
        const remoteBtn = h.shellEl.querySelector('.isp-doc-list-title [data-crafting-remote-buy="true"]');
        assert(remoteBtn, 'ironspear remote buy button rendered');
        remoteBtn.click();
        await flush();
        assert(h.shellEl.querySelector('.crafting-dedicated-modal-layer'), 'ironspear modal opened');

        h.api.onClose();
        check('ironspear cleanup removes dedicated remote-buy modal cleanly',
            !h.shellEl.querySelector('.crafting-dedicated-modal-layer'));
    }

    // 6. 调酒 (BartendingPanel): right 出杯台 (with optional 卡莫特林) & left Drinktionary detail view
    {
        const h = createHarness();
        const optRecipe = BARTENDING_SPEC.recipes.find(function(r) {
            return r.technique && r.technique.karmotrine === 'optional' && r.technique.shake === 'none';
        }) || BARTENDING_SPEC.recipes.find(function(r) {
            return r.technique && r.technique.karmotrine === 'optional';
        });
        assert(optRecipe, 'found optional karmotrine bartending recipe');

        let stockOwned = 0;
        const calls = [];
        h.setResponder(function(msg) {
            calls.push(msg);
            if (msg.cmd === 'snapshot') {
                return makeSnapshot({
                    category: '调酒',
                    balance: { money: 8000, kpoints: 0 },
                    recipes: BARTENDING_SPEC.recipes.map(function(r) {
                        return makeRecipe({
                            recipeId: r.recipeId, recipeIndex: r.recipeIndex, title: r.title,
                            batchEligible: false, ready: stockOwned >= 10, technique: r.technique
                        });
                    })
                });
            }
            if (msg.cmd === 'materials') {
                return makeV1Materials(BARTENDING_SPEC.ingredientSlots, stockOwned);
            }
            if (msg.cmd === 'preview') {
                const mats = [];
                Object.keys(optRecipe.ingredients || {}).forEach(function(k) {
                    const req = optRecipe.ingredients[k];
                    if (req > 0) mats.push(makeMaterialRow(k, req, stockOwned));
                });
                if (msg.payload.technique && msg.payload.technique.karmotrine === true) {
                    mats.push(makeMaterialRow('卡莫特林', 1, stockOwned));
                }
                return makePreview({
                    category: '调酒', recipeIndex: msg.payload.recipeIndex, craftCount: 1,
                    outputName: optRecipe.title, materials: mats,
                    technique: msg.payload.technique
                });
            }
            if (msg.cmd === 'remoteBuyPreview') {
                return makeQuote({
                    category: '调酒', recipeIndex: msg.payload.recipeIndex, craftCount: 1,
                    technique: msg.payload.technique, quoteToken: 'quote.bart.1',
                    purchasableItems: [makeBuyItem('艾德海德', 2, 50)]
                });
            }
            if (msg.cmd === 'remoteBuyCommit') {
                stockOwned = 20;
                return makeRemoteBuyCommit({
                    category: '调酒', purchasedItems: [makeBuyItem('艾德海德', 2, 50)], balance: 7870
                });
            }
            return { success: false, error: 'unsupported' };
        });
        h.openCategory('调酒');
        await flush(10);

        const names = BARTENDING_SPEC.ingredientSlots;
        for (let si = 0; si < names.length; si++) {
            const slotName = names[si];
            const cnt = slotName === '卡莫特林' ? 1 : ((optRecipe.ingredients && optRecipe.ingredients[slotName]) || 0);
            for (let k = 0; k < cnt; k++) {
                const slots = h.shellEl.querySelectorAll('.bart-slot');
                slots[si].querySelector('.bart-slot-count button:last-child').click();
            }
        }
        if (optRecipe.technique.ice) h.shellEl.querySelectorAll('.bart-tech-btn.toggle')[0].click();
        if (optRecipe.technique.aged) h.shellEl.querySelectorAll('.bart-tech-btn.toggle')[1].click();
        if (optRecipe.technique.shake === 'none') {
            h.shellEl.querySelector('.bart-direct-btn').click();
        } else {
            h.shellEl.querySelector('.bart-mix-btn').click();
            h.sandbox.BartendingPanel.advanceShake(optRecipe.technique.shake === 'hard' ? 5200 : 1800);
            h.shellEl.querySelector('.bart-mix-btn').click();
        }
        await flush();

        const revealCountBefore = h.panel.debugState().bartending.audioLog.filter(function(a) {
            return a.effect === 'cocktail_reveal' || a.effect === 'opencan';
        }).length;

        const barRemoteBtn = h.shellEl.querySelector('.bart-proc-row [data-crafting-remote-buy="true"]');
        check('bartending 出杯台 renders 补齐材料 inside .bart-proc-row even with empty shop sources',
            !!barRemoteBtn);
        barRemoteBtn.click();
        await flush();

        const rbPreviewBar = calls.filter(function(m) { return m.cmd === 'remoteBuyPreview'; }).pop();
        check('bartending 出杯台 forwards matched technique with karmotrine:true',
            !!rbPreviewBar
            && rbPreviewBar.payload.recipeIndex === optRecipe.recipeIndex
            && rbPreviewBar.payload.technique
            && rbPreviewBar.payload.technique.karmotrine === true);

        h.shellEl.querySelector('.crafting-dedicated-modal-layer [data-action="confirm"]').click();
        await flush(10);

        const revealCountAfter = h.panel.debugState().bartending.audioLog.filter(function(a) {
            return a.effect === 'cocktail_reveal' || a.effect === 'opencan';
        }).length;
        check('bartending 出杯台 remote buy commit refreshes preview & does not replay reveal SFX',
            revealCountAfter === revealCountBefore
            && !h.shellEl.querySelector('.bart-proc-row [data-crafting-remote-buy="true"]'));

        h.api.onClose();

        // 6b. Left Drinktionary detail view with missing stock sends normalized technique (karmotrine:false)
        const h2 = createHarness();
        const calls2 = [];
        h2.setResponder(function(msg) {
            calls2.push(msg);
            if (msg.cmd === 'snapshot') {
                return makeSnapshot({
                    category: '调酒',
                    balance: { money: 8000, kpoints: 0 },
                    recipes: BARTENDING_SPEC.recipes.map(function(r) {
                        return makeRecipe({
                            recipeId: r.recipeId, recipeIndex: r.recipeIndex, title: r.title,
                            batchEligible: false, ready: false, technique: r.technique
                        });
                    })
                });
            }
            if (msg.cmd === 'materials') {
                return makeV1Materials(BARTENDING_SPEC.ingredientSlots, 0);
            }
            if (msg.cmd === 'remoteBuyPreview') {
                return makeQuote({
                    category: '调酒', recipeIndex: msg.payload.recipeIndex, craftCount: 1,
                    technique: msg.payload.technique, quoteToken: 'quote.bart.detail',
                    purchasableItems: [makeBuyItem('艾德海德', 2, 50)]
                });
            }
            return { success: false, error: 'unsupported' };
        });
        h2.openCategory('调酒');
        await flush(10);

        const optCard = h2.shellEl.querySelectorAll('.bart-drink').find(function(card) {
            return card.textContent.indexOf(optRecipe.title) !== -1;
        });
        assert(optCard, 'found Drinktionary card for ' + optRecipe.title);
        optCard.click();
        const detailRemoteBtn = h2.shellEl.querySelector('.bart-detail-sec-title [data-crafting-remote-buy="true"]');
        const detailHint = h2.shellEl.querySelector('.bart-detail-remote-hint');
        check('bartending Drinktionary detail view renders 补齐材料 & hint when stock is insufficient',
            !!detailRemoteBtn && !!detailHint && detailHint.textContent.indexOf('30% 免跑腿费') !== -1);

        detailRemoteBtn.click();
        await flush();
        const rbDetail = calls2.filter(function(m) { return m.cmd === 'remoteBuyPreview'; }).pop();
        check('bartending Drinktionary detail view sends normalized technique with karmotrine:false',
            !!rbDetail && !!rbDetail.payload.technique && rbDetail.payload.technique.karmotrine === false);

        h2.api.onClose();
    }

    console.log('dedicated remote buy tests: ' + passed + '/' + passed);
}

runTests().catch(function(err) {
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
});
