'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { startServer } = require('./lib/stage-select-dev-server');
const { loadItemMeta } = require('./lib/item-icons');
const perfRoot = path.resolve(__dirname, '../launcher/perf');
const { chromium } = require(require.resolve('playwright', { paths: [perfRoot, __dirname] }));

async function iconBox(icon, size) {
    await icon.waitFor();
    const box = await icon.boundingBox();
    assert.ok(box, 'icon is visible');
    assert.equal(box.width, size);
    assert.equal(box.height, size);
}

async function main() {
    const webRoot = path.resolve(__dirname, '../launcher/web');
    const { server, origin } = await startServer(webRoot);
    let browser;
    try {
        browser = await chromium.launch({ channel: 'chrome' });
        const page = await browser.newPage({ viewport: { width: 1050, height: 610 } });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(origin + '/modules/armory/dev/harness.html');
        const rifle = page.locator('.arm-item').filter({ hasText: 'AK47火麒麟' });
        const sword = page.locator('.arm-item').filter({ hasText: '秋月' });
        const layered = rifle.locator('.arm-iconwrap.loaded > .cfn-layered-icon');
        await iconBox(sword.locator('.arm-iconwrap.loaded > img'), 36);
        await iconBox(layered, 36);
        const phases = await layered.evaluate(async node => {
            const entry = Icons.entry(node.dataset.iconLayeredName);
            const layer = node.querySelector('[data-icon-layer-index]');
            const seen = new Set();
            const deadline = performance.now() + 3000;
            while (seen.size < entry.nestedAnimation.layers[0].frames.length && performance.now() < deadline) {
                await new Promise(requestAnimationFrame);
                if (layer.complete && layer.naturalWidth) seen.add(layer.currentSrc);
            }
            return { seen: seen.size, frameCount: entry.nestedAnimation.layers[0].frames.length,
                border: getComputedStyle(layer).borderTopWidth, background: getComputedStyle(layer).backgroundColor };
        });
        assert.ok(phases.frameCount > 1);
        assert.equal(phases.seen, phases.frameCount);
        assert.equal(phases.border, '0px');
        assert.equal(phases.background, 'rgba(0, 0, 0, 0)');

        // Exercise the material slot with the same production layered representation.
        await page.evaluate(() => { MATS[0].icon = RECIPES['武器合成'][1].output.icon; });
        await rifle.click();
        // 选中后 preview 回包会整块重建右栏；等清单落地再取图标，避免拿到已被替换的节点。
        await page.waitForSelector('.arm-doc-list .arm-req');
        await iconBox(page.locator('.arm-bp-fg .arm-iconwrap.loaded > .cfn-layered-icon'), 64);
        await page.waitForFunction(() => {
            const drawing = document.querySelector('.arm-bp-art');
            return drawing && drawing.complete && drawing.naturalWidth > 0;
        });
        await iconBox(page.locator('.arm-req-icon .arm-iconwrap.loaded > .cfn-layered-icon'), 20);
        await iconBox(page.locator('.arm-req-icon .arm-iconwrap.loaded > img').first(), 20);
        await sword.click();
        await page.waitForSelector('.arm-doc-list .arm-req');
        await iconBox(page.locator('.arm-bp-fg .arm-iconwrap.loaded > img'), 64);

        // #366 Armory geometry protection assertions:
        // 5-column left catalog, ~500px left col, ~507px body height, zero outer .arm-doc scroll,
        // internal .arm-doc-list scroll on material overflow, and sticky visible .arm-doc-foot.
        const geoBase = await page.evaluate(() => {
            const list = document.querySelector('.arm-list');
            const body = document.querySelector('.arm-body');
            const items = document.querySelector('.arm-items');
            const cards = Array.from(document.querySelectorAll('.arm-item'));
            const doc = document.querySelector('.arm-doc');
            const docList = document.querySelector('.arm-doc-list');
            const foot = document.querySelector('.arm-doc-foot');
            const cols = getComputedStyle(items).gridTemplateColumns.trim().split(/\s+/).filter(Boolean).length;
            const listRect = list.getBoundingClientRect();
            const bodyRect = body.getBoundingClientRect();
            const docRect = doc.getBoundingClientRect();
            const footRect = foot.getBoundingClientRect();
            const row0Top = cards.length ? Math.round(cards[0].getBoundingClientRect().top) : -1;
            const firstFiveSameRow = cards.length >= 5
                && cards.slice(0, 5).every(c => Math.abs(Math.round(c.getBoundingClientRect().top) - row0Top) <= 1);
            const sixthOnNextRow = cards.length >= 6
                && Math.round(cards[5].getBoundingClientRect().top) > row0Top + 20;
            return {
                cols,
                firstFiveSameRow,
                sixthOnNextRow,
                listWidth: Math.round(listRect.width),
                bodyHeight: Math.round(bodyRect.height),
                docScrollHeight: doc.scrollHeight,
                docClientHeight: doc.clientHeight,
                footInsideDoc: footRect.bottom <= docRect.bottom + 1 && footRect.top >= docRect.top,
                docListExists: !!docList
            };
        });
        assert.equal(geoBase.cols, 5, '#366: armory catalog must stay 5 columns');
        assert.equal(geoBase.firstFiveSameRow, true, '#366: first 5 armory cards must sit on row 0');
        assert.equal(geoBase.sixthOnNextRow, true, '#366: 6th armory card must wrap to row 1');
        assert.ok(Math.abs(geoBase.listWidth - 500) <= 2, '#366: .arm-list width must stay ~500px, got ' + geoBase.listWidth);
        assert.ok(geoBase.bodyHeight >= 490 && geoBase.bodyHeight <= 520, '#366: .arm-body height must stay ~507px, got ' + geoBase.bodyHeight);
        assert.ok(geoBase.docScrollHeight <= geoBase.docClientHeight + 1,
            '#366: .arm-doc must have zero outer vertical scroll, got ' + geoBase.docScrollHeight + '/' + geoBase.docClientHeight);
        assert.equal(geoBase.footInsideDoc, true, '#366: .arm-doc-foot must stay visible inside .arm-doc');

        // Stress-test material overflow: only .arm-doc-list scrolls internally; .arm-doc stays unclipped and .arm-doc-foot stays anchored.
        await page.evaluate(() => {
            const extra = [];
            for (let i = 0; i < 14; i++) {
                extra.push({
                    name: '测试合金_' + i,
                    displayName: '军工合金材料 #' + (i + 1),
                    icon: MATS[0].icon,
                    required: i + 1,
                    owned: 1,
                    consumed: true,
                    enough: i === 0
                });
            }
            MATS.splice(0, MATS.length, ...extra);
        });
        await rifle.click();
        await page.waitForFunction(() => document.querySelectorAll('.arm-doc-list .arm-req').length >= 14);
        const geoOverflow = await page.evaluate(() => {
            const doc = document.querySelector('.arm-doc');
            const docList = document.querySelector('.arm-doc-list');
            const foot = document.querySelector('.arm-doc-foot');
            const docRect = doc.getBoundingClientRect();
            const listRect = docList.getBoundingClientRect();
            const footRectBefore = foot.getBoundingClientRect();
            const footStyle = getComputedStyle(foot);
            const listStyle = getComputedStyle(docList);
            docList.scrollTop = 120;
            const listScrolledTo = docList.scrollTop;
            const docScrolledTo = doc.scrollTop;
            const footRectAfter = foot.getBoundingClientRect();
            return {
                docScrollHeight: doc.scrollHeight,
                docClientHeight: doc.clientHeight,
                listScrollHeight: docList.scrollHeight,
                listClientHeight: docList.clientHeight,
                listOverflowY: listStyle.overflowY,
                listScrolledTo,
                docScrolledTo,
                footVisible: footStyle.display !== 'none' && footStyle.visibility === 'visible'
                    && parseFloat(footStyle.opacity) > 0.5 && footRectBefore.height >= 24,
                footInsideDoc: footRectAfter.bottom <= docRect.bottom + 1,
                footBelowList: footRectAfter.top >= listRect.bottom - 1,
                footPinnedWhileScrolling: Math.abs(footRectAfter.top - footRectBefore.top) <= 1
            };
        });
        assert.ok(geoOverflow.docScrollHeight <= geoOverflow.docClientHeight + 1,
            '#366 overflow: .arm-doc must still have zero outer vertical scroll, got ' + geoOverflow.docScrollHeight + '/' + geoOverflow.docClientHeight);
        assert.ok(geoOverflow.listScrollHeight > geoOverflow.listClientHeight + 20,
            '#366 overflow: .arm-doc-list must scroll internally when materials overflow');
        assert.ok(geoOverflow.listOverflowY === 'auto' || geoOverflow.listOverflowY === 'scroll',
            '#366 overflow: .arm-doc-list must allow vertical scroll, got ' + geoOverflow.listOverflowY);
        assert.ok(geoOverflow.listScrolledTo > 0 && geoOverflow.docScrolledTo === 0,
            '#366 overflow: .arm-doc-list must actually scroll while .arm-doc stays at 0, got list=' + geoOverflow.listScrolledTo + ', doc=' + geoOverflow.docScrolledTo);
        assert.equal(geoOverflow.footVisible, true, '#366 overflow: .arm-doc-foot must be visible and non-zero height');
        assert.equal(geoOverflow.footInsideDoc, true, '#366 overflow: .arm-doc-foot must remain visible at bottom of .arm-doc');
        assert.equal(geoOverflow.footBelowList, true, '#366 overflow: .arm-doc-foot must not overlap .arm-doc-list');
        assert.equal(geoOverflow.footPinnedWhileScrolling, true, '#366 overflow: .arm-doc-foot must stay fixed while .arm-doc-list scrolls');

        // V3 P1a: in-place right-pane updates preserve stepper DOM node & input focus,
        // CTA shows action + count, and search filtering clears an invisible selected recipe.
        await page.click('.arm-item:nth-child(1)');
        await page.waitForSelector('.arm-count-input');
        await page.waitForFunction(() => {
            const btn = document.querySelector('.arm-confirm');
            return btn && !btn.disabled && btn.textContent.includes('投产 1 件');
        });
        const continuity = await page.evaluate(async () => {
            const inputBefore = document.querySelector('.arm-count-input');
            const confirmBefore = document.querySelector('.arm-confirm');
            inputBefore.focus();
            inputBefore.value = '3';
            inputBefore.dispatchEvent(new Event('change', { bubbles: true }));
            await new Promise(r => setTimeout(r, 220));
            const inputAfter = document.querySelector('.arm-count-input');
            const confirmAfter = document.querySelector('.arm-confirm');
            const sameInputNode = inputBefore === inputAfter;
            const sameConfirmNode = confirmBefore === confirmAfter;
            const keptFocus = document.activeElement === inputAfter;
            const ctaText = confirmAfter ? confirmAfter.textContent.trim() : '';

            // Filtering out the currently selected recipe must clear execution target.
            const search = document.querySelector('.arm-search-input');
            search.value = '輪舞';
            search.dispatchEvent(new Event('input', { bubbles: true }));
            await new Promise(r => setTimeout(r, 40));
            const clearedCta = !document.querySelector('.arm-confirm');
            const idleMsg = document.querySelector('.arm-doc-idle') ? document.querySelector('.arm-doc-idle').textContent : '';
            search.value = '';
            search.dispatchEvent(new Event('input', { bubbles: true }));
            return { sameInputNode, sameConfirmNode, keptFocus, ctaText, clearedCta, idleMsg };
        });
        assert.equal(continuity.sameInputNode, true, 'V3 P1a: armory count input DOM node must stay stable across preview updates');
        assert.equal(continuity.sameConfirmNode, true, 'V3 P1a: armory confirm CTA node must stay stable across preview updates');
        assert.equal(continuity.keptFocus, true, 'V3 P1a: editing armory count must not lose input focus');
        assert.ok(continuity.ctaText.includes('投产 3 件'), 'V3 P1a: armory CTA must show count, got ' + continuity.ctaText);
        assert.equal(continuity.clearedCta, true, 'V3 P1a: filtering out selected recipe must clear commit target');
        assert.ok(continuity.idleMsg.includes('重新选择'), 'V3 P1a: idle state should explain filtered target reset, got ' + continuity.idleMsg);

        // #410: render the reported recipe and a frozen quote for its seven M4A1 vendors.
        const catalog = require('../data/crafting/武器合成.json');
        const recipeIndex = catalog.findIndex(recipe => recipe.name === 'M4A1战术版');
        assert.ok(recipeIndex >= 0);
        const recipe = catalog[recipeIndex];
        const items = loadItemMeta(path.resolve(__dirname, '..'), assert.fail);
        const vendors = [['Shop Girl',18], ['书中-CF6毒刺-35级',10], ['书中-CF6毒刺-40级',10], ['书中-CF6毒刺-45级',10],
            ['书中-CF6毒刺-55级',10], ['书中-CF6毒刺-60级',10], ['书中-迷之盔甲君',24]];
        const materials = recipe.materials.map(entry => {
            const [name, amount] = entry.split('#');
            const required = Number(amount);
            const sources = name === 'M4A1' ? vendors.map(([shopId, catalogIndex]) => ({kind:'npcshop', shopId, label:shopId, catalogIndex})) : [];
            return {name, displayName:items[name].displayname || name, icon:items[name].icon, required,
                owned:0, enough:false, consumed:true, procurement:{obtainMissing:required, relocateMissing:0, sources}};
        });
        await page.setViewportSize({width:1024, height:576});
        await page.addScriptTag({url:origin + '/modules/crafting-workshop-session.js'});
        await page.evaluate(({entry, materials}) => {
            ArmoryPanel.unmount();
            const shell = document.querySelector('#stage');
            Object.assign(shell.style, {margin:'0',border:'0',width:'1024px',height:'576px'});
            document.querySelector('#toolbar').hidden = true;
            ArmoryPanel.mount(shell, Object.assign({}, host, {
                hasDirectShopNavigation:() => true,
                openProcurementShop:() => false,
                request(cmd, payload, reply) {
                    if (cmd === 'snapshot') reply({success:true, recipes:[entry], balance:{money:100000,kpoints:4000}});
                    if (cmd === 'preview') reply({success:true, canCommit:false, craftCount:1, infrastructure:[],
                        materials, blockingError:'material_missing', cost:{money:60000,kpoints:3000}});
                    return 1;
                }
            }));
        }, {entry:{recipeIndex, title:recipe.title, output:{name:recipe.name, displayName:items[recipe.name].displayname || recipe.name,
            icon:items[recipe.name].icon}, availability:'material_missing', canCraftOne:false, batchEligible:false}, materials});
        await page.locator('.arm-item').click();
        await page.waitForSelector('.arm-req-actions button');
        await page.evaluate(() => document.fonts.ready);
        const multiProc = await page.evaluate(() => {
            const list = document.querySelector('.arm-doc-list');
            const rows = Array.from(list.querySelectorAll('.arm-req.unmet'));
            const row = rows.find(node => node.querySelector('.arm-req-name').textContent.startsWith('M4A1 ×'));
            const name = row.querySelector('.arm-req-name');
            const actions = row.querySelector('.arm-req-actions');
            const rowRect = row.getBoundingClientRect();
            const nameRect = name.getBoundingClientRect();
            const actionsRect = actions.getBoundingClientRect();
            const btns = Array.from(actions.querySelectorAll('button'));
            const maxBtnRight = Math.max(...btns.map(b => b.getBoundingClientRect().right));
            return {
                materialCount: rows.length,
                listScrollWidth: list.scrollWidth,
                listClientWidth: list.clientWidth,
                nameWidth: Math.round(nameRect.width),
                actionsBelowName: actionsRect.top >= nameRect.bottom - 1,
                allButtonsInsideRow: maxBtnRight <= rowRect.right + 1,
                buttonCount: btns.length
            };
        });
        assert.equal(multiProc.materialCount, materials.length);
        assert.equal(multiProc.buttonCount, vendors.length);
        assert.ok(multiProc.listScrollWidth <= multiProc.listClientWidth + 1,
            '#410: the M4A1 vendor quote must fit the list, got ' + multiProc.listScrollWidth + '/' + multiProc.listClientWidth);
        assert.ok(multiProc.nameWidth >= 140,
            '#410: .arm-req-name must not be squeezed, got width=' + multiProc.nameWidth);
        assert.equal(multiProc.actionsBelowName, true,
            '#410: .arm-req-actions must wrap cleanly below .arm-req-name');
        assert.equal(multiProc.allButtonsInsideRow, true,
            '#410: all procurement buttons must stay inside row right edge');

        // #423: multi-unit Armory recipe (基础防具 Andy套装碎片 value=5) must display per-batch & total output,
        // distinguish batches from output items on CTA, guard against stale preview counts, keep footer unclipped,
        // and include authoritative crafted quantity in commit toast.
        const basicArmor = require('../data/crafting/基础防具.json');
        const andyIndex = basicArmor.findIndex(r => r.recipeId === 'craft.basic-armor.033');
        assert.ok(andyIndex >= 0, '#423: craft.basic-armor.033 must exist in 基础防具.json');
        const andyRecipe = basicArmor[andyIndex];
        const andyMeta = items[andyRecipe.name];
        const bladeMeta = items['剑圣碎片'];
        const andyEntry = {
            recipeIndex: andyIndex,
            recipeId: andyRecipe.recipeId,
            title: andyRecipe.title,
            output: {
                name: andyRecipe.name,
                displayName: (andyMeta && andyMeta.displayname) || andyRecipe.name,
                icon: (andyMeta && andyMeta.icon) || andyRecipe.name,
                itemKind: 'stack',
                value: andyRecipe.value,
                quantity: andyRecipe.value,
                enhancementLevel: 0
            },
            owned: { total: 12 },
            baseCost: { money: andyRecipe.price, kpoints: andyRecipe.kprice },
            availability: 'ready',
            canCraftOne: true,
            batchEligible: true
        };
        const armory423 = await page.evaluate(async ({ entry, bladeIcon }) => {
            ArmoryPanel.unmount();
            const shell = document.querySelector('#stage');
            const toasts = [];
            let previewDelayMs = 20;
            let forceBlocked = false;
            ArmoryPanel.mount(shell, Object.assign({}, host, {
                category: '基础防具',
                toast(msg) { toasts.push(String(msg)); },
                request(cmd, payload, reply) {
                    if (cmd === 'snapshot') {
                        reply({ success: true, note: '产线就绪', recipes: [entry], balance: { money: 50000, kpoints: 0 } });
                        return 1;
                    }
                    if (cmd === 'preview') {
                        const count = Number(payload.craftCount) || 1;
                        const totalQty = entry.output.quantity * count;
                        setTimeout(() => {
                            reply({
                                success: true,
                                category: '基础防具',
                                recipeIndex: entry.recipeIndex,
                                craftCount: count,
                                maxCraftCount: 6,
                                canCommit: !forceBlocked,
                                blockingError: forceBlocked ? 'material_missing' : '',
                                craftToken: forceBlocked ? '' : ('tk-andy-' + count),
                                output: Object.assign({}, entry.output, { value: totalQty, quantity: totalQty }),
                                outputDelivery: { available: true, storageKind: 'material_collection', mode: 'increment', physicalSlot: -1, quantity: totalQty },
                                infrastructure: [],
                                materials: [{
                                    name: '剑圣碎片',
                                    displayName: '剑圣碎片',
                                    icon: bladeIcon,
                                    required: 5 * count,
                                    owned: forceBlocked ? 5 : 30,
                                    consumed: true,
                                    enough: !forceBlocked
                                }],
                                cost: { money: 100 * count, kpoints: 0 }
                            });
                        }, previewDelayMs);
                        return 2;
                    }
                    if (cmd === 'commit') {
                        const match = /-(\d+)$/.exec(String(payload.expectedCraftToken || ''));
                        const count = match ? Number(match[1]) : 1;
                        const totalQty = entry.output.quantity * count;
                        reply({
                            success: true,
                            crafted: Object.assign({}, entry.output, { value: totalQty, quantity: totalQty })
                        });
                        return 3;
                    }
                    return 0;
                }
            }));
            await new Promise(r => setTimeout(r, 40));
            const leftQty = document.querySelector('.arm-item-qty') ? document.querySelector('.arm-item-qty').textContent.trim() : '';
            document.querySelector('.arm-item').click();
            await new Promise(r => setTimeout(r, 80));
            const yield1 = document.querySelector('.arm-yield-main') ? document.querySelector('.arm-yield-main').textContent.trim() : '';
            const owned1 = document.querySelector('.arm-yield-owned') ? document.querySelector('.arm-yield-owned').textContent.trim() : '';
            const bpQty1 = document.querySelector('.arm-bp-qty') ? document.querySelector('.arm-bp-qty').textContent.trim() : '';
            const cta1 = document.querySelector('.arm-confirm') ? document.querySelector('.arm-confirm').textContent.trim() : '';

            // Delay preview to verify stale craftCount=1 preview never leaks old totalQuantity=5 during edit.
            previewDelayMs = 160;
            const inputBefore = document.querySelector('.arm-count-input');
            const confirmBefore = document.querySelector('.arm-confirm');
            inputBefore.focus();
            inputBefore.value = '3';
            inputBefore.dispatchEvent(new Event('change', { bubbles: true }));
            await new Promise(r => setTimeout(r, 20));
            const yieldWhilePending = document.querySelector('.arm-yield-main').textContent.trim();
            const bpQtyWhilePending = document.querySelector('.arm-bp-qty').textContent.trim();
            const ctaWhilePending = document.querySelector('.arm-confirm').textContent.trim();
            await new Promise(r => setTimeout(r, 200));
            const yield3 = document.querySelector('.arm-yield-main').textContent.trim();
            const bpQty3 = document.querySelector('.arm-bp-qty').textContent.trim();
            const cta3 = document.querySelector('.arm-confirm').textContent.trim();
            const sameNodes = inputBefore === document.querySelector('.arm-count-input')
                && confirmBefore === document.querySelector('.arm-confirm')
                && document.activeElement === inputBefore;
            const doc = document.querySelector('.arm-doc');
            const foot = document.querySelector('.arm-doc-foot');
            const confirmBtn = document.querySelector('.arm-confirm');
            const docRect = doc.getBoundingClientRect();
            const footRect = foot.getBoundingClientRect();
            const confirmRect = confirmBtn.getBoundingClientRect();
            const footFits = confirmRect.right <= docRect.right + 1
                && footRect.bottom <= docRect.bottom + 1
                && doc.scrollWidth <= doc.clientWidth + 1;

            // Commit and check authoritative ×15 toast
            confirmBtn.click();
            await new Promise(r => setTimeout(r, 60));
            const commitToast = toasts.find(t => t.includes('已下线')) || '';

            // Blocked preview must still display expected yield, never 0
            forceBlocked = true;
            previewDelayMs = 10;
            inputBefore.value = '2';
            inputBefore.dispatchEvent(new Event('change', { bubbles: true }));
            await new Promise(r => setTimeout(r, 80));
            const blockedYield = document.querySelector('.arm-yield-main').textContent.trim();
            const blockedDisabled = document.querySelector('.arm-confirm').disabled;

            return {
                leftQty, yield1, owned1, bpQty1, cta1,
                yieldWhilePending, bpQtyWhilePending, ctaWhilePending,
                yield3, bpQty3, cta3, sameNodes, footFits,
                commitToast, blockedYield, blockedDisabled
            };
        }, { entry: andyEntry, bladeIcon: (bladeMeta && bladeMeta.icon) || '剑圣碎片' });

        assert.equal(armory423.leftQty, '×5', '#423: left armory card must show ×5 badge');
        assert.match(armory423.yield1, /单次产出 ×5.*5 件/, '#423: armory yield bar must show per-batch and total');
        assert.equal(armory423.owned1, '现存 12 件', '#423: armory must display owned count');
        assert.equal(armory423.bpQty1, '×5', '#423: blueprint icon badge must show ×5');
        assert.equal(armory423.cta1, '投产 1 批·得 5 件', '#423: armory CTA must not say misleading 投产 1 件');
        assert.match(armory423.yieldWhilePending, /15 件（3 批）/, '#423: pending edit must not show stale 5 件');
        assert.equal(armory423.bpQtyWhilePending, '×15', '#423: blueprint badge must not show stale ×5');
        assert.equal(armory423.ctaWhilePending, '核算中…', '#423: CTA must show pending label while awaiting preview');
        assert.match(armory423.yield3, /15 件（3 批）/, '#423: settled 3-batch yield must show 15 件');
        assert.equal(armory423.bpQty3, '×15');
        assert.equal(armory423.cta3, '投产 3 批·得 15 件');
        assert.equal(armory423.sameNodes, true, '#423: in-place update must preserve stepper/CTA DOM nodes and focus');
        assert.equal(armory423.footFits, true, '#423: multi-batch CTA must fit cleanly inside .arm-doc without overflow');
        assert.equal(armory423.commitToast, '已下线 Andy套装碎片 ×15', '#423: commit toast must include authoritative quantity');
        assert.match(armory423.blockedYield, /10 件（2 批）/, '#423: blocked state must still show expected yield, not 0');
        assert.equal(armory423.blockedDisabled, true);

        assert.deepEqual(errors, []);
        console.log('Armory icons + #366 geometry + #423 multi-unit yield passed: 36/64/20 px, 5 cols, list=' + geoBase.listWidth + 'px, body=' + geoBase.bodyHeight + 'px, ' + phases.seen + ' animation frames.');
    } finally {
        try { if (browser) await browser.close(); }
        finally { server.close(); }
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
