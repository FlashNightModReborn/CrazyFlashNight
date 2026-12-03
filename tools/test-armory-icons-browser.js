'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { startServer } = require('./lib/stage-select-dev-server');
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

        // #410: multi-procurement material rows must wrap actions cleanly onto a sub-row
        // without squeezing material names or causing horizontal overflow.
        await page.click('.arm-item:nth-child(1)');
        await page.waitForSelector('.arm-doc-list');
        const multiProc = await page.evaluate(() => {
            const list = document.querySelector('.arm-doc-list');
            const row = document.createElement('div');
            row.className = 'arm-req unmet';
            const icon = document.createElement('span');
            icon.className = 'arm-req-icon';
            const wrap = document.createElement('span');
            wrap.className = 'arm-iconwrap empty';
            icon.appendChild(wrap);
            const name = document.createElement('span');
            name.className = 'arm-req-name';
            name.textContent = 'M4A1 战术版（精铸枪机组件） · 0 / 2';
            const actions = document.createElement('span');
            actions.className = 'arm-req-actions';
            const shops = ['军火商安娜', '后勤补给官', '黑市商人', '铁枪会工坊', 'K点商城', '公社军需处'];
            for (const s of shops) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'arm-proc-btn';
                btn.textContent = '前往·' + s;
                actions.appendChild(btn);
            }
            const mark = document.createElement('span');
            mark.className = 'arm-req-mark';
            mark.textContent = '缺口';
            row.appendChild(icon);
            row.appendChild(name);
            row.appendChild(actions);
            row.appendChild(mark);
            list.appendChild(row);
            const rowRect = row.getBoundingClientRect();
            const nameRect = name.getBoundingClientRect();
            const actionsRect = actions.getBoundingClientRect();
            const btns = Array.from(actions.querySelectorAll('.arm-proc-btn'));
            const maxBtnRight = Math.max(...btns.map(b => b.getBoundingClientRect().right));
            return {
                listScrollWidth: list.scrollWidth,
                listClientWidth: list.clientWidth,
                nameWidth: Math.round(nameRect.width),
                actionsBelowName: actionsRect.top >= nameRect.bottom - 1,
                allButtonsInsideRow: maxBtnRight <= rowRect.right + 1,
                buttonCount: btns.length
            };
        });
        assert.ok(multiProc.listScrollWidth <= multiProc.listClientWidth + 1,
            '#410: .arm-doc-list must have zero horizontal overflow with 6 shop buttons, got ' + multiProc.listScrollWidth + '/' + multiProc.listClientWidth);
        assert.ok(multiProc.nameWidth >= 140,
            '#410: .arm-req-name must not be squeezed, got width=' + multiProc.nameWidth);
        assert.equal(multiProc.actionsBelowName, true,
            '#410: .arm-req-actions must wrap cleanly below .arm-req-name');
        assert.equal(multiProc.allButtonsInsideRow, true,
            '#410: all procurement buttons must stay inside row right edge');

        assert.deepEqual(errors, []);
        console.log('Armory icons + #366 geometry passed: 36/64/20 px, 5 cols, list=' + geoBase.listWidth + 'px, body=' + geoBase.bodyHeight + 'px, ' + phases.seen + ' animation frames.');
    } finally {
        try { if (browser) await browser.close(); }
        finally { server.close(); }
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
