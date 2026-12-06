'use strict';

const assert = require('node:assert/strict');
const Session = require('../launcher/web/modules/crafting-workshop-session.js');

let passed = 0;
function test(name, fn) {
    fn();
    passed++;
    console.log('ok - ' + name);
}

test('PreviewQueue coalesces rapid count edits and discards stale responses', () => {
    const callbacks = [];
    const sent = [];
    const results = [];
    const queue = new Session.PreviewQueue({
        send(intent, cb) {
            sent.push(Object.assign({}, intent));
            callbacks.push(cb);
            return 'call-' + sent.length;
        }
    });

    queue.request({ category: '武器合成', recipeIndex: 2, craftCount: 1, useBattleBox: false }, (res) => results.push(['c1', res]));
    queue.request({ category: '武器合成', recipeIndex: 2, craftCount: 2, useBattleBox: false }, (res) => results.push(['c2', res]));
    queue.request({ category: '武器合成', recipeIndex: 2, craftCount: 3, useBattleBox: false }, (res) => results.push(['c3', res]));
    queue.request({ category: '武器合成', recipeIndex: 2, craftCount: 4, useBattleBox: false }, (res) => results.push(['c4', res]));

    // Only 1 in-flight request; c2 & c3 coalesced away leaving c4 queued.
    assert.equal(sent.length, 1);
    assert.equal(sent[0].craftCount, 1);
    assert.equal(queue.isBusy(), true);

    callbacks[0]({ success: true, craftToken: 'tok-1', craftCount: 1 });
    assert.equal(results.length, 0, 'superseded c1 reply must not surface');
    assert.equal(sent.length, 2, 'c4 dispatches immediately after c1 settles');
    assert.equal(sent[1].craftCount, 4);

    callbacks[1]({ success: true, craftToken: 'tok-4', craftCount: 4 });
    assert.equal(results.length, 1);
    assert.equal(results[0][0], 'c4');
    assert.equal(queue.isBusy(), false);
    assert.equal(queue.matchesAccepted('tok-4', { category: '武器合成', recipeIndex: 2, craftCount: 4, useBattleBox: false }), true);
    assert.equal(queue.matchesAccepted('tok-4', { category: '武器合成', recipeIndex: 2, craftCount: 4, useBattleBox: true }), false);
    assert.equal(queue.matchesAccepted('tok-1', { category: '武器合成', recipeIndex: 2, craftCount: 4, useBattleBox: false }), false);
});

test('PreviewQueue rejects useBattleBox drift in response', () => {
    let cbRef = null;
    let observed = null;
    const queue = new Session.PreviewQueue({
        send(intent, cb) { cbRef = cb; return 'call-bb'; }
    });
    const intent = { category: '武器合成', recipeIndex: 1, craftCount: 2, useBattleBox: true };
    queue.request(intent, (res) => { observed = res; });
    cbRef({ success: true, craftToken: 'tok-bad', useBattleBox: false });
    assert.equal(observed.success, false);
    assert.equal(observed.error, 'stale_state');
    assert.equal(queue.matchesAccepted('tok-bad', intent), false);
});

test('DraftStore keeps per-recipe counts and clamps bounds', () => {
    const store = new Session.DraftStore();
    assert.equal(store.get('武器合成', 0, 99), 1);
    assert.equal(store.set('武器合成', 0, 7, 99), 7);
    assert.equal(store.set('武器合成', 1, 200, 10), 10);
    assert.equal(store.get('武器合成', 0, 99), 7);
    assert.equal(store.get('武器合成', 1, 10), 10);
    store.clear();
    assert.equal(store.get('武器合成', 0, 99), 1);
});

test('ReturnContext is single-consumption, exact-bound to recipeId/returnSource, and rejects non-integer indices', () => {
    Session.clearReturnContext();
    assert.equal(Session.saveReturnContext({
        category: '武器合成', recipeId: 'craft.w.1', recipeIndex: 7.9, returnSource: 'npcshop_return'
    }), null, 'float index rejected');
    assert.equal(Session.saveReturnContext({
        category: '武器合成', recipeId: '', recipeIndex: 5, returnSource: 'npcshop_return'
    }), null, 'empty recipeId rejected');
    assert.equal(Session.saveReturnContext({
        category: '武器合成', recipeId: 'craft.w.1', recipeIndex: 5, returnSource: 'unknown'
    }), null, 'invalid returnSource rejected');

    Session.saveReturnContext({
        category: '调酒',
        recipeId: 'craft.bar.1',
        recipeIndex: 5,
        returnSource: 'kshop_return',
        craftCount: 1,
        useBattleBox: false,
        scrollTop: 120,
        searchQuery: '琴酒',
        mixState: { counts: { 朗姆酒: 2 }, ice: true, aged: false, shake: 'blended', revealed: true, filter: { tab: 'name', value: '' }, inspectedIndex: 5 }
    });
    assert.equal(Session.peekReturnContext('烹饪', 5, 'kshop_return'), null);
    assert.equal(Session.peekReturnContext('调酒', 6, 'kshop_return'), null);
    assert.equal(Session.peekReturnContext('调酒', 5.5, 'kshop_return'), null);
    assert.equal(Session.peekReturnContext('调酒', null, 'kshop_return'), null);
    assert.equal(Session.peekReturnContext('调酒', 5, 'npcshop_return'), null);
    const restored = Session.consumeReturnContext('调酒', 5, 'kshop_return');
    assert.ok(restored);
    assert.equal(restored.recipeId, 'craft.bar.1');
    assert.equal(restored.scrollTop, 120);
    assert.equal(restored.searchQuery, '琴酒');
    assert.equal(restored.mixState.revealed, true);
    assert.equal(restored.mixState.counts['朗姆酒'], 2);
    assert.equal(Session.consumeReturnContext('调酒', 5, 'kshop_return'), null, 'must be one-shot');
});

test('projectMaterialProcurement uses authoritative obtainMissing/relocateMissing and hides shop buttons when obtainMissing is 0', () => {
    const p = Session.projectMaterialProcurement({
        name: '钢材',
        displayName: '精炼钢材',
        itemKind: 'stack',
        required: 10,
        owned: 3,
        enough: false,
        procurement: {
            obtainMissing: 7,
            relocateMissing: 0,
            sources: [
                { kind: 'npcshop', shopId: 'shop_a', catalogIndex: 2, label: '军需处' },
                { kind: 'kshop', entryId: 'k1', catalogIndex: 4 }
            ]
        }
    }, true);
    assert.equal(p.deficit, 7);
    assert.equal(p.obtainMissing, 7);
    assert.equal(p.deficitText, '差 7 件');
    assert.equal(p.actions.length, 2);
    assert.equal(p.actions[0].enabled, true);

    // Relocate-only item: obtainMissing=0, relocateMissing=1 -> ZERO shop buttons, shows relocate guidance.
    const relocateOnly = Session.projectMaterialProcurement({
        name: '战术步枪',
        displayName: '战术步枪',
        itemKind: 'equipment',
        required: 1,
        owned: 0,
        enough: false,
        procurement: {
            obtainMissing: 0,
            relocateMissing: 1,
            sources: [{ kind: 'npcshop', shopId: 'shop_a', catalogIndex: 2, label: '军需处' }]
        }
    }, true);
    assert.equal(relocateOnly.obtainMissing, 0);
    assert.equal(relocateOnly.relocateMissing, 1);
    assert.equal(relocateOnly.hasRelocate, true);
    assert.equal(relocateOnly.actions.length, 0, 'relocate-only material must never enable shop procurement');
    assert.match(relocateOnly.deficitText, /移出 1 件/);

    // Simultaneous obtain + relocate deficits must surface BOTH counts and keep shop actions.
    const mixedDeficit = Session.projectMaterialProcurement({
        name: '军用电路板',
        displayName: '军用电路板',
        itemKind: 'stack',
        required: 6,
        owned: 1,
        enough: false,
        procurement: {
            obtainMissing: 3,
            relocateMissing: 2,
            sources: [{ kind: 'npcshop', shopId: 'shop_a', catalogIndex: 2, label: '军需处' }]
        }
    }, true);
    assert.equal(mixedDeficit.obtainMissing, 3);
    assert.equal(mixedDeficit.relocateMissing, 2);
    assert.equal(mixedDeficit.hasRelocate, true);
    assert.equal(mixedDeficit.actions.length, 1);
    assert.equal(mixedDeficit.deficitText, '差 3 件，另需移出 2 件');

    const locked = Session.projectMaterialProcurement({
        name: '钢材',
        itemKind: 'stack',
        required: 5,
        owned: 1,
        enough: false,
        procurement: {
            obtainMissing: 4,
            relocateMissing: 0,
            sources: [{ kind: 'npcshop', shopId: 'shop_a', catalogIndex: 2, label: '军需处' }]
        }
    }, false);
    assert.equal(locked.actions[0].enabled, false);
    assert.match(locked.actions[0].reason, /摩托车/);

    const mods = Session.formatReturnedMods([
        { name: 'm1', displayName: '扩容弹匣', icon: 'm1', count: 2, sourceItemName: 'AK47', sourceItemDisplayName: 'AK-47' }
    ]);
    assert.equal(mods.totalCount, 2);
    assert.match(mods.summaryText, /扩容弹匣 ×2/);
});

test('hasMissingMaterials and remote-buy copy constants handle missing vs satisfied previews', () => {
    assert.equal(Session.REMOTE_BUY_LABEL, '补齐材料');
    assert.equal(Session.REMOTE_BUY_BUSY_LABEL, '核算中…');
    assert.match(Session.REMOTE_BUY_TOOLTIP, /30% 免跑腿费/);
    assert.match(Session.REMOTE_BUY_SHORT_HINT, /30% 免跑腿费/);
    assert.equal(Session.hasMissingMaterials(null), false);
    assert.equal(Session.hasMissingMaterials({}), false);
    assert.equal(Session.hasMissingMaterials({ materials: [] }), false);
    assert.equal(Session.hasMissingMaterials({
        materials: [
            { name: '糖', enough: true },
            { name: '盐', enough: true }
        ]
    }), false);
    assert.equal(Session.hasMissingMaterials({
        materials: [
            { name: '糖', enough: true },
            { name: '酱油', enough: false }
        ]
    }), true);
});

test('projectOutputSummary projects multi-unit yield, prevents stale preview leakage, and separates equipment enhancementLevel from quantity', () => {
    const multiRecipe = {
        recipeIndex: 37,
        title: 'Andy套装碎片图纸',
        batchEligible: true,
        output: { name: 'Andy套装碎片', displayName: 'Andy套装碎片', itemKind: 'stack', value: 5, quantity: 5, enhancementLevel: 0 },
        owned: { total: 20 }
    };

    // Single batch (1 * 5 = 5)
    const oneBatch = Session.projectOutputSummary(multiRecipe, {
        recipeIndex: 37,
        craftCount: 1,
        canCommit: true,
        output: { itemKind: 'stack', value: 5, quantity: 5, enhancementLevel: 0 },
        outputDelivery: { available: true, quantity: 5 }
    }, 1, { unitWord: '件', ownedWord: '现存', previewBusy: false });
    assert.equal(oneBatch.unitQuantity, 5);
    assert.equal(oneBatch.totalQuantity, 5);
    assert.equal(oneBatch.isMultiUnit, true);
    assert.equal(oneBatch.isPreviewCurrent, true);
    assert.equal(oneBatch.unitBadgeText, '×5');
    assert.equal(oneBatch.totalBadgeText, '×5');
    assert.equal(oneBatch.ownedText, '现存 20 件');
    assert.match(oneBatch.yieldLabel, /单次产出 ×5.*5 件/);

    // Stale preview guard: user switches to 3 batches while old craftCount=1 preview lingers.
    const staleWhileEditing = Session.projectOutputSummary(multiRecipe, {
        recipeIndex: 37,
        craftCount: 1,
        canCommit: false,
        output: { itemKind: 'stack', value: 5, quantity: 5, enhancementLevel: 0 }
    }, 3, { unitWord: '件', ownedWord: '现存', previewBusy: true });
    assert.equal(staleWhileEditing.isPreviewCurrent, false);
    assert.equal(staleWhileEditing.totalQuantity, 15, 'must not leak stale craftCount=1 totalQuantity=5');
    assert.match(staleWhileEditing.yieldLabel, /单次 ×5.*15 件（3 批）/);

    // Blocked preview (missing materials / inventory full) must still show expected output, never 0.
    const blockedThree = Session.projectOutputSummary(multiRecipe, {
        recipeIndex: 37,
        craftCount: 3,
        canCommit: false,
        blockingError: 'material_missing',
        output: { itemKind: 'stack', value: 15, quantity: 15, enhancementLevel: 0 },
        outputDelivery: { available: true, quantity: 15 }
    }, 3, { unitWord: '份', ownedWord: '现有', previewBusy: false });
    assert.equal(blockedThree.isPreviewCurrent, true);
    assert.equal(blockedThree.totalQuantity, 15);
    assert.equal(blockedThree.shortYieldText, '本次产出 15 份（5 份/次 × 3）');

    // Equipment: value=13 is enhancementLevel, NEVER item quantity.
    const equipRecipe = {
        recipeIndex: 4,
        title: '强化13的k5项链打造图纸',
        batchEligible: false,
        output: { name: '诛神项链', displayName: '诛神项链', itemKind: 'equipment', value: 13, quantity: 1, enhancementLevel: 13 },
        owned: { total: 2 }
    };
    const equipSummary = Session.projectOutputSummary(equipRecipe, {
        recipeIndex: 4,
        craftCount: 1,
        canCommit: true,
        output: { itemKind: 'equipment', value: 13, quantity: 1, enhancementLevel: 13 }
    }, 3, { unitWord: '件', ownedWord: '现存', previewBusy: false });
    assert.equal(equipSummary.isEquipment, true);
    assert.equal(equipSummary.isMultiUnit, false);
    assert.equal(equipSummary.craftCount, 1);
    assert.equal(equipSummary.unitQuantity, 1);
    assert.equal(equipSummary.totalQuantity, 1);
    assert.equal(equipSummary.enhancementLevel, 13);
    assert.equal(equipSummary.unitBadgeText, '');
    assert.match(equipSummary.yieldLabel, /本次产出 1 件（强化 \+13）/);
    assert.equal(equipSummary.ownedText, '现存 2 件');
});

test('resolveOutputDisplayName and formatCraftedToast separate product displayName from recipe title and append stack quantities', () => {
    assert.equal(Session.resolveOutputDisplayName({
        title: '基础毒理化改造',
        output: { name: '稀释的毒', displayName: '稀释的毒' }
    }), '稀释的毒');
    assert.equal(Session.resolveOutputDisplayName({
        title: '普通hp药剂升级',
        output: { name: '抗生素', displayName: '' }
    }), '抗生素');
    assert.equal(Session.resolveOutputDisplayName({ title: '兜底配方名' }), '兜底配方名');

    assert.equal(Session.formatCraftedToast('已下线 ', {
        displayName: 'Andy套装碎片', itemKind: 'stack', quantity: 15, value: 15
    }, 'Andy套装碎片图纸'), '已下线 Andy套装碎片 ×15');
    assert.equal(Session.formatCraftedToast('已合成 ', {
        displayName: '合成纳米毒', itemKind: 'stack', quantity: 5, value: 5
    }, '合成纳米毒'), '已合成 合成纳米毒 ×5');
    assert.equal(Session.formatCraftedToast('已下线 ', {
        displayName: '诛神项链', itemKind: 'equipment', quantity: 1, value: 13, enhancementLevel: 13
    }, '诛神项链'), '已下线 诛神项链');
});

console.log('crafting workshop session tests: ' + passed + '/' + passed);
