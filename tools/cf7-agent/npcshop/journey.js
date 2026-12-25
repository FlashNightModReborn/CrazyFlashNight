'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { verifyScripts } = require('./session');
const { SHOP, CLOTH, bag, cloth, findProduct, TradeAudit, checkDelivery,
    pairsFor, inventory, snapshot } = require('./verify');
const P = require('../../workbench-live-e2e/shop-shared/protocol');

module.exports = async function journey({H, boot, restart, out, report}) {
    let page = await boot(), owner, current, cursor = 0;
    const audit = new TradeAudit();
    const at = selector => page.locator(selector);
    const buy = name => at('.npcshop-catalog-card[data-catalog-index="' +
        findProduct(current.state, name).catalogIndex + '"]');
    const tile = slot => at('.npcshop-bag-view .inventory-slot-card[data-physical-slot="' + slot + '"]');
    const finish = () => at('[data-live-commit]');
    const modal = selector => at('[data-modal-kind="npcshop-purchase-confirm"] ' + selector);
    async function shot(name, waitForBanner = false) {
        // Leave the card naturally, so a fading inspection tooltip cannot cover the receipt.
        await page.mouse.move(5, 5);
        await page.waitForFunction(wait => !PanelTooltip.isVisible()
            && (!PanelTooltip.getElement() || getComputedStyle(PanelTooltip.getElement()).display === 'none')
            && (!wait || !document.querySelector('#panel-feedback-banner:not([hidden])')), waitForBanner);
        await page.screenshot({path:path.join(out, name + '.png')});
    }
    const debug = () => page.evaluate(() => {
        const d = NpcShop.debugState();
        return {buy:d.purchaseCount, sale:d.saleCount, focus:d.focusedIntent, prefs:d.tradeProtection,
            qty:document.querySelector('[data-live-qty-input]').value,
            label:document.querySelector('[data-live-commit]').textContent,
            summary:document.querySelector('[data-live-trade-summary]').textContent,
            messages:window.__npcAudit.events.length};
    });

    // One action, one bounded wait, no retry of the action. Drain only complete phases.
    async function drain(cmd) {
        await page.waitForFunction(({cursor,cmd}) => {
            const events = window.__npcAudit.events.slice(cursor);
            if (!events.some(e => e.dir === 'response' && e.message.domain === 'npcshop'
                    && e.message.cmd === cmd)) return false;
            const s = NpcShop.debugState();
            return s.inventory.ready && !s.busy && !s.needsReconcile
                && events.filter(e => e.dir === 'response').length * 2 === events.length;
        }, {cursor,cmd}, {timeout:20000});
        const events = await page.evaluate(n => window.__npcAudit.events.slice(n), cursor);
        cursor += events.length;
        return events;
    }
    async function open(restarted = false) {
        const res = await H.panelOpen({panel:'npcshop',shopId:SHOP,timeoutMs:20000});
        assert(res.success && res.hydrated && res.panelInstanceId && res.panelInstanceId !== owner);
        owner = res.panelInstanceId;
        const next = snapshot(await drain('snapshot'), owner);
        assert.equal(next.state.buyRatePermille, report.expectedRate, 'seed does not match the requested pricing scenario');
        const hashes = await verifyScripts(page);
        if (report.scripts) assert.deepEqual(hashes, report.scripts);
        report.scripts = hashes;
        if (restarted) {
            P.assertFreshAuthorityReadback(current.state, current.surface, next.state, next.surface);
        } else if (current) {
            // Panel ownership rotates on reopen, the inventory nonce belongs to the game session.
            assert.equal(next.surface.sessionNonce, current.surface.sessionNonce);
            const project = x => P.canonicalAuthorityProjection(x.state, x.surface).semantic;
            assert.deepEqual(project(next), project(current), 'reopen changed authority state');
        }
        current = next;
        audit.pending = null;
    }
    async function close() {
        const res = await H.panelClose({panel:'npcshop',timeoutMs:10000});
        assert(res.success && res.closedInstanceId === owner);
        await page.waitForFunction(() => !NpcShop.debugState().panelInstanceId);
        const result = await page.evaluate(() => ({length:__npcAudit.events.length,
            trusted:__npcAudit.input.every(e => e.trusted), inputs:__npcAudit.input.length}));
        assert.equal(result.length, cursor, 'extra requests at close');
        assert(result.trusted);
        report.sessions.at(-1).inputs = result.inputs;
    }
    async function protection(kind, value) {
        if ((await debug()).prefs[kind] !== value) await at('[data-' + kind + '-protection]').click();
        assert.equal((await debug()).prefs[kind], value);
    }
    async function quantity(n) {
        const field = at('[data-live-qty-input]');
        await field.fill(String(n));
        await field.press('Enter');
        assert.equal(await field.inputValue(), String(n));
    }
    async function protectedGestures(slot) {
        const before = await debug();
        const index = await page.evaluate(() => __npcAudit.input.length);
        for (const card of [buy(CLOTH), tile(slot)]) {
            await card.dblclick();
            await card.click({button:'right'});
        }
        const input = await page.evaluate(i => __npcAudit.input.slice(i), index);
        assert(input.every(e => e.trusted));
        assert.deepEqual(input.filter(e => e.type === 'click').map(e => e.detail), [1,2,1,2]);
        assert.equal(input.filter(e => e.type === 'dblclick' && e.detail === 2).length, 2);
        assert.equal(input.filter(e => e.type === 'contextmenu').length, 2);
        assert.deepEqual(await debug(), before);
    }
    async function trade(name, action, intent, confirmLabel) {
        assert.equal((await debug()).messages, cursor, 'unexpected earlier activity');
        await action();
        const previewOnly = !!(confirmLabel || intent?.block);
        const pairs = pairsFor(await drain(previewOnly ? 'tradePreview' : 'tradeCommit'), owner);
        const tx = pairs.filter(p => p.request.message.domain === 'npcshop');
        assert.deepEqual(tx.map(p => p.request.message.cmd), [
            ...(intent ? ['tradePreview'] : []), ...(previewOnly ? [] : ['tradeCommit'])
        ], name);
        if (intent) audit.preview(current, tx[0], intent);
        if (previewOnly) {
            assert.equal(pairs.length, 1);
            const r = tx[0].response.message;
            report.offers.push({name,buy:r.buyTotal,sell:r.sellTotal,blocked:r.blockingError});
            assert.equal((await debug()).label, confirmLabel || '完成交易');
            await shot(name);
            return;
        }
        const plan = audit.commit(current, tx.at(-1));
        const after = {state:tx.at(-1).response.message, surface:inventory(pairs)};
        assert(after.surface.firstPair.request.event.sequence > tx.at(-1).response.event.sequence);
        checkDelivery(current, after, plan);
        report.trades.push({name, before:current.state.balance, after:after.state.balance,
            ...after.state.trade, cloth:cloth(after), sold:[...plan.removed].map(([slot,n]) => {
                const item = bag(current)[slot].item;
                return {slot, name:item.name, before:item.quantity, after:item.quantity-n};
            })});
        current = after;
        console.log(name, current.state.balance);
    }

    // boot() saved the profile. Exercise the no-preference default on the first real open.
    await page.evaluate(() => localStorage.removeItem('cf7.itemgrid.mode.npcshop'));
    await open();
    report.offers = [];
    report.initialBalance = current.state.balance;
    report.battleCapacity = current.surface.accessibleCapacity;
    report.initialCloth = cloth(current);
    const find = name => {
        const slot = bag(current).find(s => s.item?.name === name && s.item.enhancementLevel <= 1);
        assert(slot, 'missing test item ' + name);
        return slot.physicalSlot;
    };
    const drug = find('抗生素'), hp = find('普通hp药剂'), mp = find('普通mp药剂');
    const plain = name => bag(current).filter(s => s.item?.name === name && s.item.enhancementLevel <= 1
        && !s.item.tierSlotUsed && !s.item.modSlotUsed).map(s => s.physicalSlot);
    const protectedSlot = name => bag(current).find(s => s.item?.name === name && s.item.enhancementLevel === 3).physicalSlot;
    const protectedGear = ['砍刀','十文字大剑','MP7','破旧的军刀'].map(name => ({name, slot:protectedSlot(name)}));
    const knife = plain('砍刀')[1], saber = find('破旧的军刀');
    const scope = at('[data-live-sale-scope]');
    const clear = () => at('[data-live-clear]').click();
    const density = mode => at('.item-grid-mode-toggle [data-layout-mode="' + mode + '"]');
    async function checkScope(slot, label, groups) {
        const d = await debug();
        assert.equal(d.messages, cursor, 'scope toggle must be local');
        assert.equal(d.focus?.key, 'bag:' + slot, 'unexpected selected slot');
        assert.equal(await scope.innerText(), label);
        assert(await scope.isVisible() && await scope.isEnabled());
        if (groups) {
            assert(d.summary.includes('同名全售 ' + groups + ' 组') && d.summary.includes('数量待核定')
                && !d.summary.includes('件'), d.summary);
        }
        const bar = await at('.npcshop-live-trade-bar').evaluate(el => [el, ...el.children]
            .every(e => e.scrollWidth <= e.clientWidth + 1));
        assert(bar, 'footer overflow');
        return d.summary;
    }
    const bulk = async i => { await tile(i).hover(); await tile(i).locator('.npcshop-same-name-btn').click(); };
    const one = {sales:[{slot:drug,quantity:1}]};
    const purchase = quantity => ({name:CLOTH, quantity});
    const click = () => finish().click();
    const double = () => finish().dblclick();
    const confirm = () => modal('[data-action="confirm"]').click();

    await protection('purchase',true);
    await protection('sale',true);
    assert.equal(await density('compact').getAttribute('aria-pressed'), 'true');
    await protectedGestures(drug);
    await tile(protectedSlot('砍刀')).click();
    assert(await scope.isHidden());
    await clear();
    await tile(knife).click();
    await checkScope(knife, '同名全售');
    await shot('compact-single', true);
    await scope.click();
    const firstSummary = await checkScope(knife, '只售此格', 1);
    await protectedGestures(drug);
    await shot('protected-bulk');
    await trade('bulk-only', click, {sales:[{slot:knife,bulk:true}]});

    // Quote a non-first copy, switch twice, require a new quote and sell only the original.
    const mp7 = plain('MP7')[1], exact = {sales:[{slot:mp7,quantity:1}]};
    await tile(mp7).click();
    await trade('mp7-before', click, exact, '确认出售');
    await scope.click();
    await checkScope(mp7, '只售此格', 1);
    assert.equal((await debug()).label, '完成交易');
    await scope.click();
    await checkScope(mp7, '同名全售');
    await trade('mp7-restored', click, exact, '确认出售');
    await trade('mp7-only', click);
    assert.equal(plain('MP7').length, 2);
    const sword = plain('十文字大剑')[1], gun = plain('MP7')[1];
    for (const slot of [sword,gun]) {
        await tile(slot).click();
        await scope.click();
    }
    const twoGroupSummary = await checkScope(gun, '只售此格', 2);
    await shot('compact-two-groups', true);
    await trade('compact-two-groups', click, {sales:[{slot:sword,bulk:true},{slot:gun,bulk:true}]});
    report.scope = {firstSummary, twoGroupSummary, knife, mp7, sword, gun};
    await density('full').click();
    await tile(drug).click();
    await trade('stack', double, {sales:[{slot:drug,quantity:5}]}, '确认出售');
    await quantity(1);
    assert.equal((await debug()).label, '完成交易');
    await trade('reprice', click, one, '确认出售');
    await protectedGestures(drug);
    await trade('single', double);
    await bulk(saber);
    await checkScope(saber, '只售此格', 1);
    await scope.click();
    await checkScope(saber, '同名全售');
    await scope.click();
    await tile(hp).click();
    await quantity(2);
    assert.match((await debug()).summary, /售 2 件.*同名全售 1 组/);
    await trade('mixed-price', click, {sales:[{slot:saber,bulk:true},{slot:hp,quantity:2}]}, '确认出售');
    assert.match((await debug()).summary, /售 4 件/);
    await tile(saber).dblclick();
    assert.equal((await debug()).focus.key, 'bag:' + hp);
    await trade('mixed-sale', click);

    await protection('sale',false);
    await close();
    await open();
    assert.deepEqual((await debug()).prefs,{purchase:true,sale:false});
    await trade('right', () => tile(drug).click({button:'right'}), one);
    await trade('double', () => tile(drug).dblclick(), one);
    await tile(hp).click(); await quantity(1);
    await tile(mp).click(); await quantity(3);
    await trade('multi', click, {sales:[{slot:hp,quantity:1},{slot:mp,quantity:3}]});

    await protection('sale',true);
    await buy(CLOTH).click(); await quantity(2);
    const before = await debug();
    await click();
    assert((await modal('.workbench-modal-message').textContent()).includes('「' + CLOTH + '」×2'));
    await page.waitForFunction(() => !PanelTooltip.isVisible() &&
        (!PanelTooltip.getElement() || getComputedStyle(PanelTooltip.getElement()).display === 'none'));
    await shot('cancel');
    await modal('[data-action="cancel"]').click();
    assert.deepEqual(await debug(), before);
    report.cancelPreserved = true;
    await click();
    await trade('buy', confirm, {buy:purchase(2)});
    await buy(CLOTH).click();
    await tile(drug).click(); await quantity(1);
    await click();
    assert((await modal('.workbench-modal-message').textContent()).includes('「' + CLOTH + '」×1'));
    await trade('net-price', confirm, {...one,buy:purchase(1)}, '确认交易');
    await trade('net', click);

    await protection('purchase',false);
    const expensive = findProduct(current.state, '特战队员头部装备');
    const unaffordable = Math.floor(current.state.balance / expensive.unitPrice) + 1;
    assert(unaffordable <= expensive.maxQuantity);
    await buy(expensive.itemName).click(); await quantity(unaffordable);
    assert(await finish().isDisabled());
    await at('[data-live-clear]').click();
    const weapon = findProduct(current.state, '美式警棍');
    const overflow = bag(current).filter(s => !s.occupied).length + 1;
    assert(overflow <= weapon.maxQuantity && overflow * weapon.unitPrice <= current.state.balance);
    await buy(weapon.itemName).click(); await quantity(overflow);
    await trade('inventory-full', click, {buy:{name:weapon.itemName,quantity:overflow}, block:'inventory_full'});
    await at('[data-live-clear]').click();
    await trade('recovered', () => buy(CLOTH).dblclick(), {buy:purchase(1)});
    await protection('sale',false);
    await close();
    await open();
    assert.deepEqual((await debug()).prefs,{purchase:false,sale:false});
    assert.equal(audit.commits,11);
    assert.equal(audit.tokens.size,14);
    report.previews = audit.tokens.size;
    report.balance = current.state.balance;
    report.cloth = cloth(current);
    report.reopenPreferences = true;
    await close();
    page = await restart(report.balance);
    cursor = 0;
    await open(true);
    for (const {name,slot} of protectedGear) {
        assert.equal(protectedSlot(name),slot);
        assert.deepEqual(plain(name),[]);
    }
    report.scope.retainedAfterRestart = protectedGear;
    await shot('restart');
    await close();
};
