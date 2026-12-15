#!/usr/bin/env node
'use strict';

const assert = require('assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'launcher/web');
const { chromium } = require(path.join(ROOT, 'launcher/perf/node_modules/playwright'));
const edge = [
    path.join(process.env['ProgramFiles(x86)'] || '', 'Microsoft/Edge/Application/msedge.exe'),
    path.join(process.env.ProgramFiles || '', 'Microsoft/Edge/Application/msedge.exe')
].find(p => p && fs.existsSync(p));
assert.ok(edge, 'Edge executable not found');

const ARTIFACTS = path.resolve(ROOT, process.env.CF7_U12_OUTPUT_DIRECTORY || 'tmp/u12-scene-transition');
fs.mkdirSync(ARTIFACTS, { recursive: true });

// Strictly enforce clean CSS ratchet on scene-transition.css
assert.deepEqual(
    require('./lib/workbench-ui-ratchet.js').scanCss(
        fs.readFileSync(path.join(WEB, 'css/scene-transition.css'), 'utf8'),
        'launcher/web/css/scene-transition.css'
    ).findings,
    [],
    'scene-transition.css must have zero workbench CSS ratchet findings'
);

const MIME = {
    '.html': 'text/html;charset=utf-8',
    '.js': 'application/javascript;charset=utf-8',
    '.css': 'text/css;charset=utf-8',
    '.json': 'application/json;charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.webp': 'image/webp',
    '.woff2': 'font/woff2'
};

const server = http.createServer((req, res) => {
    const filePath = path.resolve(WEB, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
    if (!filePath.startsWith(WEB + path.sep)) {
        res.writeHead(403);
        res.end();
        return;
    }
    fs.readFile(filePath, (err, data) => {
        res.writeHead(err ? 404 : 200, {
            'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream'
        });
        res.end(err ? 'missing' : data);
    });
});

function snapshot(phase = 'cover', revision = 1, extra = {}) {
    return {
        type: 'scene_transition',
        version: 1,
        requestId: 'tr:1',
        revision,
        phase,
        imageId: '黑铁众',
        tip: '黑铁会的体制设计并非一蹴而就，而是在历史演化中不断革新与妥协而产生的。',
        targetScene: 2,
        actionPending: false,
        connected: true,
        generation: 0,
        revealAllowed: false,
        rewardReady: false,
        ...extra
    };
}

async function setupPage(browser, options = {}) {
    const page = await browser.newPage({
        viewport: options.viewport || { width: 1024, height: 576 },
        reducedMotion: options.reducedMotion ? 'reduce' : 'no-preference'
    });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await page.addInitScript(init => {
        window.outbox = [];
        window.hostListeners = [];
        window.__BREATHING_ROLL__ = () => (init.breathing ? 0 : 1);
        window.__CINEMA_ROLL__ = () => (init.disableCinema ? 1 : 0);
        if (init.timing) window.__CINEMA_TIMING__ = init.timing;
        window.chrome = {
            webview: {
                postMessage: m => outbox.push(m),
                addEventListener: (type, cb) => { if (type === 'message') hostListeners.push(cb); }
            }
        };
        window.host = p => hostListeners.forEach(cb => cb({ data: p }));
    }, options.init || {});
    await page.goto(`http://127.0.0.1:${server.address().port}/scene-transition.html`);
    return { page, errors, post: p => page.evaluate(x => window.host(x), p) };
}

(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const browser = await chromium.launch({ executablePath: edge, headless: true });
    let checks = 0;

    try {
        // 1. Default Cinema Presentation, Clean UI Chrome, Z-Index Order & Auto-Cycle ("条满则换图")
        {
            const { page, errors, post } = await setupPage(browser, {
                init: { timing: { total: 12, stepMs: 32, holdFullMs: 55, switchFadeMs: 25 } }
            });
            await post(snapshot('cover', 1, { imageId: '黑铁众' }));
            await page.waitForFunction(() => window.TransitionCinema && window.TransitionCinema.status().visible, null, { timeout: 10000 });
            checks++;

            // Verify fallback #transition-image remains intact & untouched
            const imgStyle = await page.locator('#transition-image').evaluate(el => ({
                filter: getComputedStyle(el).filter,
                opacity: getComputedStyle(el).opacity,
                width: el.getBoundingClientRect().width
            }));
            assert.deepEqual(imgStyle, { filter: 'none', opacity: '1', width: 1024 });
            checks++;

            // Verify pure matte-black letterbox bars (zero border accent) & portrait above bars
            const domCheck = await page.evaluate(() => {
                const shell = document.querySelector('.transition-shell');
                const topBar = document.querySelector('.tc-bar-top');
                const botBar = document.querySelector('.tc-bar-bottom');
                const pStage = document.querySelector('.tc-portrait-stage');
                const pWrap = document.querySelector('.tc-portrait-wrap');
                const pCanvas = document.querySelector('.tc-portrait-canvas');
                const copy = document.querySelector('.transition-copy');
                const segs = document.querySelectorAll('#transition-activity .tc-seg');
                const ctx = pCanvas.getContext('2d');
                const sample = ctx.getImageData(0, 0, Math.min(200, pCanvas.width), Math.min(200, pCanvas.height)).data;
                const allPixels = ctx.getImageData(0, 0, pCanvas.width, pCanvas.height).data;
                let alphaPixels = 0;
                for (let i = 3; i < allPixels.length; i += 64) {
                    if (allPixels[i] > 16) alphaPixels++;
                }
                const shellRect = shell.getBoundingClientRect();
                const wrapRect = pWrap.getBoundingClientRect();
                return {
                    isCinema: shell.classList.contains('is-cinema'),
                    topBorderWidth: getComputedStyle(topBar).borderBottomWidth,
                    botBorderWidth: getComputedStyle(botBar).borderTopWidth,
                    barZ: Number(getComputedStyle(topBar).zIndex),
                    portraitZ: Number(getComputedStyle(pStage).zIndex),
                    copyZ: Number(getComputedStyle(copy).zIndex),
                    segCount: segs.length,
                    titleText: document.getElementById('transition-title').textContent,
                    tipText: document.getElementById('transition-tip').textContent,
                    portraitRelTop: wrapRect.top - shellRect.top,
                    alphaPixels,
                    sampleLen: sample.length
                };
            });

            assert.equal(domCheck.isCinema, true); checks++;
            assert.equal(domCheck.topBorderWidth, '0px', 'Top bar must have no accent border'); checks++;
            assert.equal(domCheck.botBorderWidth, '0px', 'Bottom bar must have no accent border'); checks++;
            assert.ok(domCheck.portraitZ > domCheck.barZ, 'Portrait layer must render above letterbox bars'); checks++;
            assert.ok(domCheck.copyZ > domCheck.portraitZ, 'Copy block must remain above portrait'); checks++;
            assert.equal(domCheck.segCount, 12, 'Must render 12 white rectangular progress cells'); checks++;
            assert.ok(!/[A-Za-z]{3,}/.test(domCheck.titleText), 'Title must not show English kicker: ' + domCheck.titleText); checks++;
            assert.ok(domCheck.titleText.includes('黑铁会'), 'blackiron imageId must route to blackiron sector: ' + domCheck.titleText); checks++;
            assert.equal(domCheck.tipText, '黑铁会的体制设计并非一蹴而就，而是在历史演化中不断革新与妥协而产生的。'); checks++;
            assert.ok(domCheck.alphaPixels > 20, 'Portrait canvas must contain painted pixels'); checks++;

            // Capture Blackiron visual screenshot once partially filled
            await page.waitForFunction(() => window.TransitionCinema.status().filled >= 4);
            await page.screenshot({ path: path.join(ARTIFACTS, 'cinema-blackiron.png') });
            const st1 = await page.evaluate(() => window.TransitionCinema.status());
            const cellCounts = await page.evaluate(() => ({
                filled: document.querySelectorAll('#transition-activity .tc-seg.is-filled').length,
                head: document.querySelectorAll('#transition-activity .tc-seg.is-head').length
            }));
            assert.equal(cellCounts.filled, st1.filled);
            if (st1.filled < 12) assert.equal(cellCounts.head, 1);
            checks++;

            // Wait for 12/12 full bar -> auto-switch ("条满则换图")
            await post(snapshot('loading', 2, { imageId: '黑铁众' }));
            await page.waitForFunction(
                () => window.TransitionCinema.status().switchCount >= 1
                    && !document.getElementById('transition-cinema').classList.contains('is-switching'),
                null,
                { timeout: 10000 }
            );
            const st2 = await page.evaluate(() => window.TransitionCinema.status());
            assert.notEqual(st2.bgId, st1.bgId, 'Full progress bar must switch to a different background'); checks++;
            assert.notEqual(st2.portraitKey, st1.portraitKey, 'Full progress bar must switch portrait cleanly'); checks++;
            assert.ok(st2.filled < 12, 'Progress bar must reset after switching slide, got ' + st2.filled); checks++;
            assert.equal(await page.locator('#transition-title').textContent(), st2.title); checks++;

            // Test error phase: pauses cycle, restores failure title, hides activity bar, shows Retry/Return
            const switchBeforeErr = st2.switchCount;
            await post(snapshot('error', 3, { imageId: '黑铁众' }));
            await page.locator('#transition-actions').waitFor({ state: 'visible' });
            await page.waitForTimeout(260);
            const stErr = await page.evaluate(() => ({
                status: window.TransitionCinema.status(),
                title: document.getElementById('transition-title').textContent,
                activityVisible: getComputedStyle(document.getElementById('transition-activity')).display !== 'none',
                retryBox: document.querySelector('[data-transition-action=retry]').getBoundingClientRect(),
                returnBox: document.querySelector('[data-transition-action=return]').getBoundingClientRect()
            }));
            assert.equal(stErr.title, '场景加载失败'); checks++;
            assert.equal(stErr.activityVisible, false, 'Segmented bar must hide during error phase'); checks++;
            assert.equal(stErr.status.switchCount, switchBeforeErr, 'Auto-cycle must pause on error phase'); checks++;
            assert.ok(stErr.retryBox.bottom <= 576 && stErr.returnBox.bottom <= 576, 'Error buttons must stay inside 576px canvas'); checks++;
            await page.screenshot({ path: path.join(ARTIFACTS, 'cinema-error.png') });

            // Test reveal fade completes cleanly and deactivates cinema
            await post(snapshot('reveal', 4, { imageId: '黑铁众', revealAllowed: true }));
            await page.waitForFunction(() => outbox.some(m => m.kind === 'revealed'));
            assert.equal(await page.evaluate(() => window.TransitionCinema.status().active), false);
            assert.equal(await page.locator('#transition-cinema').isVisible(), false);
            assert.equal(await page.locator('#transition').isVisible(), false);
            checks++;

            assert.deepEqual(errors, []);
            await page.close();
        }

        // 2. Deterministic Pick Visual Captures (A-Corps Andy Law + Fallen City + Desert Polities guest)
        {
            const { page, errors, post } = await setupPage(browser, {
                init: { timing: { total: 12, stepMs: 4000, holdFullMs: 200, switchFadeMs: 100 } }
            });
            const cases = [
                { file: 'cinema-acorp.png', reqId: 'tr:10', imageId: 'Andy', bgId: 'acorp_trial_plant', portraitKey: 'Andy Law', tip: 'A兵团地下设施与试炼区守备严密，常年由主力长官与精英雇佣兵轮值驻防。' },
                { file: 'cinema-fallen.png', reqId: 'tr:11', imageId: '过场1', bgId: 'fallen_street', portraitKey: 'Singer', tip: '堕落城的霓虹之下既有黑市商人与雇佣兵，也活跃着摇滚公园的乐手们。' },
                { file: 'cinema-commune.png', reqId: 'tr:12', imageId: '过场2', bgId: 'commune_fort', portraitKey: '前治安官', tip: '荒漠边缘的蓉都公社环形堡垒扼守要道，常有各路老兵与巡逻者驻留。' }
            ];
            for (let i = 0; i < cases.length; i++) {
                const c = cases[i];
                await page.evaluate(cfg => {
                    window.__CINEMA_PICK__ = () => ({ bgId: cfg.bgId, portraitKey: cfg.portraitKey });
                }, c);
                await post(snapshot('cover', 1, { requestId: c.reqId, imageId: c.imageId, tip: c.tip }));
                await page.waitForFunction(bg => {
                    const st = window.TransitionCinema && window.TransitionCinema.status();
                    return st && st.visible && st.bgId === bg;
                }, c.bgId, { timeout: 10000 });
                await page.waitForTimeout(80);
                await page.screenshot({ path: path.join(ARTIFACTS, c.file) });
                checks++;
            }
            assert.deepEqual(errors, []);
            await page.close();
        }

        // 3. Mutual Exclusivity with Breathing + Opt-Out Hook + Settlement Report Suppression
        {
            // Breathing wins when __BREATHING_ROLL__ returns 0
            const b = await setupPage(browser, { init: { breathing: true } });
            await b.post(snapshot('cover', 1));
            await b.page.waitForFunction(() => window.TransitionBreathing && window.TransitionBreathing.status().ready, null, { timeout: 10000 });
            assert.equal(await b.page.locator('#transition-figure').isVisible(), true);
            assert.equal(await b.page.evaluate(() => window.TransitionCinema.status().active), false);
            assert.equal(await b.page.locator('#transition-cinema').isVisible(), false);
            assert.deepEqual(b.errors, []);
            checks++;
            await b.page.close();

            // Opt-out via __CINEMA_ROLL__ = () => 1
            const optOut = await setupPage(browser, { init: { disableCinema: true } });
            await optOut.post(snapshot('cover', 1));
            await optOut.page.waitForFunction(() => outbox.some(m => m.kind === 'covered'));
            await optOut.page.waitForTimeout(250);
            assert.equal(await optOut.page.evaluate(() => window.TransitionCinema.status().active), false);
            assert.equal(await optOut.page.locator('#transition-cinema').isVisible(), false);
            assert.deepEqual(optOut.errors, []);
            checks++;
            await optOut.page.close();

            // Settlement report hides cinema cleanly & report occupies top layer
            const rep = await setupPage(browser, { init: {} });
            const frozen = {
                v: 1, runId: 'run:cinema', stageName: '黑铁会 · 结算测试', difficulty: '简单', outcome: 'victory',
                activeFrames: 240, totalKills: 1, omittedKillTypes: 0, totalItemGains: 0, totalItemLosses: 0,
                omittedItemFlowTypes: 0, rewardRollOmissions: 0, rewardStashed: true,
                kills: [{ key: 'enemy:1', displayName: '敌人', iconName: '', doll: null, eliteLevel: 0, count: 1 }], itemFlows: []
            };
            await rep.post(snapshot('cover', 1, {
                version: 2, report: frozen, reportVisible: true, reportHandoff: false, reportReady: false
            }));
            await rep.page.waitForFunction(() => outbox.some(m => m.kind === 'covered'));
            assert.equal(await rep.page.locator('#transition-report').isVisible(), true);
            assert.equal(await rep.page.evaluate(() => window.TransitionCinema.status().active), false);
            assert.equal(await rep.page.locator('#transition-cinema').isVisible(), false);
            assert.deepEqual(rep.errors, []);
            checks++;
            await rep.page.close();
        }

        // 4. Prefers-Reduced-Motion keeps static frame without cycling
        {
            const rm = await setupPage(browser, {
                reducedMotion: true,
                init: { timing: { total: 12, stepMs: 25, holdFullMs: 25, switchFadeMs: 20 } }
            });
            await rm.post(snapshot('cover', 1, { imageId: '诺亚方舟1' }));
            await rm.page.waitForFunction(() => window.TransitionCinema && window.TransitionCinema.status().visible, null, { timeout: 10000 });
            const initial = await rm.page.evaluate(() => window.TransitionCinema.status());
            await rm.page.waitForTimeout(600);
            const after = await rm.page.evaluate(() => window.TransitionCinema.status());
            assert.equal(after.reducedMotion, true);
            assert.equal(after.filled, 6, 'reduced-motion keeps static half-bar');
            assert.equal(after.switchCount, 0, 'reduced-motion must not auto-switch');
            assert.equal(after.bgId, initial.bgId);
            assert.deepEqual(rm.errors, []);
            checks++;
            await rm.page.close();
        }

        console.log('Scene transition cinema checks passed: ' + checks + ' (Playwright Edge fixture)');
    } finally {
        await browser.close();
        server.close();
    }
})().catch(e => {
    console.error(e);
    process.exitCode = 1;
    server.close();
});
