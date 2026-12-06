'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { startServer } = require('./lib/stage-select-dev-server');
const { loadItemMeta } = require('./lib/item-icons');
const perfRoot = path.resolve(__dirname, '../launcher/perf');
const { chromium } = require(require.resolve('playwright', { paths: [perfRoot, __dirname] }));

async function main() {
    const repoRoot = path.resolve(__dirname, '..');
    const webRoot = path.join(repoRoot, 'launcher', 'web');
    const items = loadItemMeta(repoRoot, assert.fail);
    const chemData = require('../data/crafting/化学生产.json');
    const { server, origin } = await startServer(webRoot);
    let browser;
    try {
        browser = await chromium.launch({ channel: 'chrome' });
        const page = await browser.newPage({ viewport: { width: 1024, height: 576 } });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));

        await page.route(origin + '/__test-423-yield.html', route => route.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            body: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <link rel="stylesheet" href="${origin}/css/overlay.css">
  <link rel="stylesheet" href="${origin}/css/panels.css">
  <style>html,body{margin:0;width:1024px;height:576px;overflow:hidden;background:#0a0c10;pointer-events:auto}#stage{width:1024px;height:576px;position:relative}</style>
</head>
<body><div id="stage"></div></body>
</html>`
        }));
        await page.goto(origin + '/__test-423-yield.html');
        await page.addScriptTag({ content: `window.CF7_ICON_ROOT = '${origin}/icons/';` });
        for (const script of [
            'asset-timeline.js', 'icons.js', 'panel-runtime.js', 'inventory-runtime.js', 'crafting-runtime.js',
            'crafting-workshop-session.js', 'chemistry.js', 'cooking.js', 'commune.js', 'ironspear.js', 'bartending.js'
        ]) {
            await page.addScriptTag({ url: `${origin}/modules/${script}` });
        }
        await page.evaluate(() => new Promise(resolve => Icons.load(resolve)));

        // 1. ChemistryPanel with real 化学生产.json recipes (#1 稀释的毒 x5, #2 合成纳米毒 x5, #3 抗生素 x1)
        const chemRecipes = chemData.slice(0, 3).map((r, idx) => {
            const meta = items[r.name] || {};
            return {
                recipeIndex: idx,
                recipeId: r.recipeId,
                title: r.title,
                output: {
                    name: r.name,
                    displayName: meta.displayname || r.name,
                    icon: meta.icon || r.name,
                    itemKind: 'stack',
                    value: r.value || 1,
                    quantity: r.value || 1,
                    enhancementLevel: 0
                },
                owned: { total: idx === 1 ? 50 : 20 },
                baseCost: { money: r.price || 0, kpoints: r.kprice || 0 },
                availability: 'ready',
                canCraftOne: true,
                batchEligible: true,
                materialsRaw: r.materials.map(entry => {
                    const [mName, amt] = entry.split('#');
                    const mMeta = items[mName] || {};
                    return { name: mName, displayName: mMeta.displayname || mName, icon: mMeta.icon || mName, unitReq: Number(amt) || 1 };
                })
            };
        });

        const chemResult = await page.evaluate(async (recipes) => {
            const stage = document.getElementById('stage');
            const toasts = [];
            let previewDelay = 15;
            const host = {
                toast(msg) { toasts.push(String(msg)); },
                cue() {},
                bindTooltip() {},
                releaseTooltipTree() {},
                iconHtml: Icons.html,
                formatNumber(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); },
                requestClose() {},
                request(cmd, payload, cb) {
                    if (cmd === 'snapshot') {
                        setTimeout(() => cb({ success: true, note: '就绪', balance: { money: 999999, kpoints: 9999 }, recipes }), 10);
                        return 1;
                    }
                    if (cmd === 'preview') {
                        const r = recipes.find(x => x.recipeIndex === Number(payload.recipeIndex));
                        const count = Number(payload.craftCount) || 1;
                        const totalQty = r.output.quantity * count;
                        setTimeout(() => cb({
                            success: true,
                            category: '化学生产',
                            recipeIndex: r.recipeIndex,
                            craftCount: count,
                            maxCraftCount: 10,
                            canCommit: true,
                            blockingError: '',
                            craftToken: 'chem-tk-' + r.recipeIndex + '-' + count,
                            output: Object.assign({}, r.output, { value: totalQty, quantity: totalQty }),
                            outputDelivery: { available: true, storageKind: 'drug', mode: 'merge', physicalSlot: 0, quantity: totalQty },
                            infrastructure: [],
                            materials: r.materialsRaw.map(m => ({
                                name: m.name,
                                displayName: m.displayName,
                                icon: m.icon,
                                required: m.unitReq * count,
                                owned: 999,
                                consumed: true,
                                enough: true,
                                storageKind: 'material_collection'
                            })),
                            cost: { money: r.baseCost.money * count, kpoints: r.baseCost.kpoints * count }
                        }), previewDelay);
                        return 2;
                    }
                    if (cmd === 'commit') {
                        const m = /^chem-tk-(\d+)-(\d+)$/.exec(String(payload.expectedCraftToken || ''));
                        const r = recipes[Number(m[1])];
                        const count = Number(m[2]);
                        const totalQty = r.output.quantity * count;
                        setTimeout(() => cb({
                            success: true,
                            crafted: Object.assign({}, r.output, { value: totalQty, quantity: totalQty })
                        }), 10);
                        return 3;
                    }
                    return 0;
                }
            };
            ChemistryPanel.mount(stage, host);
            await new Promise(r => setTimeout(r, 80));

            const cellNames = Array.from(document.querySelectorAll('.chem-cell-name')).map(n => n.textContent.trim());
            const cellQtys = Array.from(document.querySelectorAll('.chem-cell-qty')).map(n => n.textContent.trim());

            // Select #1 基础毒理化改造 -> real output 稀释的毒 x5
            document.querySelectorAll('.chem-cell')[0].click();
            await new Promise(r => setTimeout(r, 80));
            const r1Name = document.querySelector('.chem-result-name').textContent.trim();
            const r1Sub = document.querySelector('.chem-result-recipe') ? document.querySelector('.chem-result-recipe').textContent.trim() : '';
            const r1Qty = document.querySelector('.chem-result-qty').textContent.trim();
            const r1Yield = document.querySelector('.chem-result-yield').textContent.trim();
            const r1Owned = document.querySelector('.chem-result-owned').textContent.trim();
            const r1Cta = document.querySelector('.chem-confirm').textContent.trim();

            // Select #3 普通hp药剂升级 -> real output 抗生素 x1
            document.querySelectorAll('.chem-cell')[2].click();
            await new Promise(r => setTimeout(r, 80));
            const r3Name = document.querySelector('.chem-result-name').textContent.trim();
            const r3Sub = document.querySelector('.chem-result-recipe') ? document.querySelector('.chem-result-recipe').textContent.trim() : '';
            const r3Qty = document.querySelector('.chem-result-qty').textContent.trim();
            const r3Yield = document.querySelector('.chem-result-yield').textContent.trim();

            // Select #2 合成纳米毒 x5, set craftCount = 3 with delayed preview to verify stale guard & geometry
            document.querySelectorAll('.chem-cell')[1].click();
            await new Promise(r => setTimeout(r, 80));
            const r2Sub = document.querySelector('.chem-result-recipe') ? document.querySelector('.chem-result-recipe').textContent.trim() : '';
            previewDelay = 160;
            const input = document.querySelector('.chem-count-input');
            input.value = '3';
            input.dispatchEvent(new Event('change', { bubbles: true }));
            await new Promise(r => setTimeout(r, 20));
            const r2YieldPending = document.querySelector('.chem-result-yield').textContent.trim();
            const r2QtyPending = document.querySelector('.chem-result-qty').textContent.trim();
            await new Promise(r => setTimeout(r, 520)); // wait for preview + 320ms drawWires
            const r2YieldSettled = document.querySelector('.chem-result-yield').textContent.trim();
            const r2CtaSettled = document.querySelector('.chem-confirm').textContent.trim();
            const bpRect = document.querySelector('.chem-blueprint').getBoundingClientRect();
            const resRect = document.querySelector('.chem-result').getBoundingClientRect();
            const footRect = document.querySelector('.chem-foot').getBoundingClientRect();
            const wireCount = document.querySelectorAll('.chem-wire').length;
            const noOverlap = resRect.bottom <= footRect.top + 1
                && footRect.right <= bpRect.right + 1
                && footRect.left >= bpRect.left - 1;

            document.querySelector('.chem-confirm').click();
            await new Promise(r => setTimeout(r, 80));
            const commitToast = toasts.find(t => t.includes('已合成')) || '';

            ChemistryPanel.unmount();
            stage.innerHTML = '';
            return {
                cellNames, cellQtys,
                r1Name, r1Sub, r1Qty, r1Yield, r1Owned, r1Cta,
                r3Name, r3Sub, r3Qty, r3Yield,
                r2Sub, r2YieldPending, r2QtyPending, r2YieldSettled, r2CtaSettled,
                wireCount, noOverlap, commitToast
            };
        }, chemRecipes);

        assert.deepEqual(chemResult.cellNames, ['稀释的毒', '合成纳米毒', '抗生素'], '#423: chemistry left catalog must show real product names');
        assert.deepEqual(chemResult.cellQtys, ['×5', '×5'], '#423: chemistry multi-unit cells must show ×5 badge');
        assert.equal(chemResult.r1Name, '稀释的毒', '#423: chemistry result must not show recipe title 基础毒理化改造 as product name');
        assert.equal(chemResult.r1Sub, '基础毒理化改造', '#423: chemistry result keeps distinct recipe title as subtitle');
        assert.equal(chemResult.r1Qty, '×5');
        assert.equal(chemResult.r1Yield, '本次产出 5 份（5 份/次）');
        assert.equal(chemResult.r1Owned, '现有 20 份');
        assert.equal(chemResult.r1Cta, '确认合成（得 5 份）');
        assert.equal(chemResult.r3Name, '抗生素');
        assert.equal(chemResult.r3Sub, '普通hp药剂升级');
        assert.equal(chemResult.r3Qty, '×1');
        assert.equal(chemResult.r3Yield, '本次产出 1 份');
        assert.equal(chemResult.r2Sub, '', 'identical recipe title and displayName should not duplicate subtitle');
        assert.equal(chemResult.r2YieldPending, '本次产出 15 份（5 份/次 × 3）', '#423: chemistry must not show stale 5 份 during preview fetch');
        assert.equal(chemResult.r2QtyPending, '×15');
        assert.equal(chemResult.r2YieldSettled, '本次产出 15 份（5 份/次 × 3）');
        assert.equal(chemResult.r2CtaSettled, '确认合成（得 15 份）');
        assert.equal(chemResult.wireCount, 5, '#423: chemistry SVG wires must draw for all 5 materials');
        assert.equal(chemResult.noOverlap, true, '#423: chemistry result card must not overlap footer at 1024x576');
        assert.equal(chemResult.commitToast, '已合成 合成纳米毒 ×15');

        // 2. CookingPanel, CommunePanel (equipment value=13), IronspearPanel (batch stackable), BartendingPanel
        const others = await page.evaluate(async () => {
            const stage = document.getElementById('stage');
            const baseHost = (extra) => Object.assign({
                toast() {}, cue() {}, bindTooltip() {}, releaseTooltipTree() {},
                iconHtml: Icons.html,
                formatNumber(n) { return String(n); },
                requestClose() {}
            }, extra);

            // CookingPanel
            const cookToasts = [];
            CookingPanel.mount(stage, baseHost({
                toast(m) { cookToasts.push(String(m)); },
                request(cmd, payload, cb) {
                    const recipe = {
                        recipeIndex: 0, recipeId: 'craft.cook.1', title: '番茄炒蛋', book: '家常菜',
                        output: { name: '番茄炒蛋', displayName: '番茄炒蛋', icon: '番茄炒蛋', itemKind: 'stack', value: 1, quantity: 1, enhancementLevel: 0 },
                        owned: { total: 4 }, baseCost: { money: 0, kpoints: 0 }, availability: 'ready', canCraftOne: true, batchEligible: true
                    };
                    if (cmd === 'snapshot') setTimeout(() => cb({ success: true, note: '就绪', balance: { money: 1000, kpoints: 0 }, recipes: [recipe] }), 5);
                    if (cmd === 'preview') {
                        const c = Number(payload.craftCount) || 1;
                        setTimeout(() => cb({
                            success: true, recipeIndex: 0, craftCount: c, maxCraftCount: 9, canCommit: true, craftToken: 'ck-' + c,
                            output: Object.assign({}, recipe.output, { value: c, quantity: c }),
                            outputDelivery: { available: true, quantity: c }, infrastructure: [], materials: [], cost: { money: 0, kpoints: 0 }
                        }), 5);
                    }
                    if (cmd === 'commit') setTimeout(() => cb({ success: true, crafted: Object.assign({}, recipe.output, { value: 3, quantity: 3 }) }), 5);
                    return 1;
                }
            }));
            await new Promise(r => setTimeout(r, 60));
            const cookSlip = document.querySelector('.cooking-slip');
            if (cookSlip) cookSlip.click();
            await new Promise(r => setTimeout(r, 40));
            document.querySelector('.cooking-dish-photo').click();
            await new Promise(r => setTimeout(r, 60));
            const cookInput = document.querySelector('.cooking-count-input');
            cookInput.value = '3';
            cookInput.dispatchEvent(new Event('change', { bubbles: true }));
            await new Promise(r => setTimeout(r, 60));
            const cookMeta = document.querySelector('.cooking-recipe-title small').textContent.trim();
            const cookCta = document.querySelector('.cooking-confirm').textContent.trim();
            document.querySelector('.cooking-confirm').click();
            await new Promise(r => setTimeout(r, 40));
            CookingPanel.unmount(); stage.innerHTML = '';

            // CommunePanel (equipment with enhancementLevel=13 must NEVER show ×13)
            const commToasts = [];
            CommunePanel.mount(stage, baseHost({
                toast(m) { commToasts.push(String(m)); },
                request(cmd, payload, cb) {
                    const recipe = {
                        recipeIndex: 0, recipeId: 'craft.comm.1', title: '3XF制式头盔制造图纸',
                        output: { name: '3XF士兵头盔', displayName: '3XF士兵头盔', icon: '3XF士兵头盔', itemKind: 'equipment', value: 13, quantity: 1, enhancementLevel: 13 },
                        owned: { total: 2 }, baseCost: { money: 1000, kpoints: 0 }, availability: 'ready', canCraftOne: true, batchEligible: false
                    };
                    if (cmd === 'snapshot') setTimeout(() => cb({ success: true, note: '就绪', balance: { money: 10000, kpoints: 0 }, recipes: [recipe] }), 5);
                    if (cmd === 'preview') setTimeout(() => cb({
                        success: true, recipeIndex: 0, craftCount: 1, maxCraftCount: 1, canCommit: true, craftToken: 'cm-1',
                        output: recipe.output, outputDelivery: { available: true, quantity: 1 }, infrastructure: [], materials: [], cost: { money: 1000, kpoints: 0 }
                    }), 5);
                    if (cmd === 'commit') setTimeout(() => cb({ success: true, crafted: recipe.output }), 5);
                    return 1;
                }
            }));
            await new Promise(r => setTimeout(r, 60));
            document.querySelector('.comm-item').click();
            await new Promise(r => setTimeout(r, 60));
            const commYield = document.querySelector('.comm-yield-main').textContent.trim();
            const commOwned = document.querySelector('.comm-yield-owned').textContent.trim();
            document.querySelector('.comm-confirm').click();
            await new Promise(r => setTimeout(r, 40));
            CommunePanel.unmount(); stage.innerHTML = '';

            // IronspearPanel (batch stackable 铁枪核心)
            const ispToasts = [];
            IronspearPanel.mount(stage, baseHost({
                toast(m) { ispToasts.push(String(m)); },
                request(cmd, payload, cb) {
                    const recipe = {
                        recipeIndex: 0, recipeId: 'craft.isp.1', title: '铁枪核心',
                        output: { name: '铁枪核心', displayName: '铁枪核心', icon: '铁枪核心', itemKind: 'stack', value: 1, quantity: 1, enhancementLevel: 0 },
                        owned: { total: 7 }, baseCost: { money: 500, kpoints: 0 }, availability: 'ready', canCraftOne: true, batchEligible: true
                    };
                    if (cmd === 'snapshot') setTimeout(() => cb({ success: true, note: '就绪', balance: { money: 10000, kpoints: 0 }, recipes: [recipe] }), 5);
                    if (cmd === 'preview') {
                        const c = Number(payload.craftCount) || 1;
                        setTimeout(() => cb({
                            success: true, recipeIndex: 0, craftCount: c, maxCraftCount: 5, canCommit: true, craftToken: 'isp-' + c,
                            output: Object.assign({}, recipe.output, { value: c, quantity: c }),
                            outputDelivery: { available: true, quantity: c }, infrastructure: [], materials: [], cost: { money: 500 * c, kpoints: 0 }
                        }), 5);
                    }
                    if (cmd === 'commit') setTimeout(() => cb({ success: true, crafted: Object.assign({}, recipe.output, { value: 3, quantity: 3 }) }), 5);
                    return 1;
                }
            }));
            await new Promise(r => setTimeout(r, 60));
            document.querySelector('.isp-item').click();
            await new Promise(r => setTimeout(r, 60));
            const ispInput = document.querySelector('.isp-count-input');
            ispInput.value = '3';
            ispInput.dispatchEvent(new Event('change', { bubbles: true }));
            await new Promise(r => setTimeout(r, 60));
            const ispYield = document.querySelector('.isp-yield-main').textContent.trim();
            const ispOwned = document.querySelector('.isp-yield-owned').textContent.trim();
            const ispCta = document.querySelector('.isp-confirm').textContent.trim();
            document.querySelector('.isp-confirm').click();
            await new Promise(r => setTimeout(r, 40));
            IronspearPanel.unmount(); stage.innerHTML = '';

            // BartendingPanel handbook detail badges (single-cup yield + owned)
            BartendingPanel.mount(stage, baseHost({
                request(cmd, payload, cb) {
                    if (cmd === 'snapshot') {
                        setTimeout(() => cb({
                            success: true,
                            note: '就绪',
                            balance: { money: 5000, kpoints: 0 },
                            recipes: [{
                                recipeIndex: 0,
                                recipeId: 'craft.bartending.001',
                                title: '劣质啤酒',
                                output: { name: '劣质啤酒', displayName: '劣质啤酒', icon: '劣质啤酒', itemKind: 'stack', value: 1, quantity: 1, enhancementLevel: 0 },
                                owned: { total: 6 },
                                baseCost: { money: 0, kpoints: 0 },
                                availability: 'ready',
                                canCraftOne: true,
                                batchEligible: true
                            }]
                        }), 5);
                    }
                    if (cmd === 'materials') setTimeout(() => cb({ success: true, materials: [] }), 5);
                    return 1;
                }
            }));
            await new Promise(r => setTimeout(r, 150));
            const firstDrink = document.querySelector('.bart-drink');
            if (firstDrink) firstDrink.click();
            await new Promise(r => setTimeout(r, 80));
            const bartBadges = Array.from(document.querySelectorAll('.bart-detail-badges .bart-badge')).map(b => b.textContent.trim());
            BartendingPanel.unmount();

            return {
                cookMeta, cookCta, cookToast: cookToasts[0] || '',
                commYield, commOwned, commToast: commToasts[0] || '',
                ispYield, ispOwned, ispCta, ispToast: ispToasts[0] || '',
                bartBadges
            };
        });

        assert.equal(others.cookMeta, '本次产出 3 份 · 现有 4 份');
        assert.equal(others.cookCta, '确认烹饪 3 份');
        assert.equal(others.cookToast, '已烹饪 番茄炒蛋 ×3');
        assert.equal(others.commYield, '本次产出 1 件（强化 +13）');
        assert.equal(others.commOwned, '现存 2 件');
        assert.equal(others.commToast, '已下线 3XF士兵头盔');
        assert.equal(others.ispYield, '本次产出 3 件');
        assert.equal(others.ispOwned, '现存 7 件');
        assert.equal(others.ispCta, '落印交付 3 件');
        assert.equal(others.ispToast, '已交付 铁枪核心 ×3');
        assert.ok(others.bartBadges.includes('本次产出 1 杯'), 'bartending handbook must display single-cup yield, got ' + JSON.stringify(others.bartBadges));
        assert.ok(others.bartBadges.includes('现存 6 杯'), 'bartending handbook must display owned count, got ' + JSON.stringify(others.bartBadges));

        assert.deepEqual(errors, []);
        console.log('Crafting output yield browser tests passed: chemistry (5-unit + title fix + wires), cooking, commune (equip enh), ironspear, bartending.');
    } finally {
        try { if (browser) await browser.close(); }
        finally { server.close(); }
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
