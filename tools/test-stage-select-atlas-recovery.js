'use strict';
// Real Web modules / synthetic progress. Exercise cancellation, integrity failures and per-snapshot access.
const assert = require('node:assert/strict'),
    path = require('node:path');
const root = path.resolve(__dirname, '..');
const { chromium } = require(path.join(root, 'launcher/perf/node_modules/playwright'));
const { startServer } = require('./lib/stage-select-dev-server');
(async () => {
    const { server, origin } = await startServer(path.join(root, 'launcher/web'));
    let browser;
    try {
        browser = await chromium.launch({ channel: 'msedge', headless: true });
        const page = await browser.newPage({ viewport: { width: 1024, height: 576 }, reducedMotion: 'no-preference' });
        const errors = [],
            requests = [];
        page.on('pageerror', (e) => errors.push(e.message));
        page.on('request', (r) => requests.push(new URL(r.url()).pathname));
        page.setDefaultTimeout(18000);
        await page.route('https://cfn-fonts.local/**', (r) => r.fulfill({ status: 204, body: '' }));
        const pattern = '**/atlas/manifest.json',
            room = '**/interiors/Attack6.glb.gz*';
        let missing = true,
            badRoom = true;
        await page.route(pattern, (r) => (missing ? r.fulfill({ status: 404, body: '' }) : r.continue()));
        await page.route(room, async (r) => {
            if (!badRoom) return r.continue();
            const response = await r.fetch();
            const buffer = Buffer.from(await response.body());
            buffer[25] ^= 1;
            await r.fulfill({ response, body: buffer });
        });
        const ready = async () =>
            page.waitForFunction(() => {
                let s = StageSelectDiorama.stats();
                return (
                    s.state === 'ready' &&
                    s.observation?.ready &&
                    !s.pending &&
                    !s.moving &&
                    !s.observation.busy &&
                    s.observation.ratio === 1
                );
            });
        const state = () => page.evaluate(() => StageSelectDiorama.stats().observation);
        const focus = (id) => page.evaluate((id) => StageSelectQuick.openDetail(id), id);
        const progress = async (level) =>
            page.evaluate((level) => {
                const id = 'stage_34_3',
                    name = StageSelectViewModel.findStageButtonById(id).stageName;
                const snap = structuredClone(StageSelectCore.state._runtimeSnapshot);
                snap.unlockedStages[name] = level > 0;
                snap.stageDetails[name] = {
                    ...snap.stageDetails[name],
                    clearHistory: { cleared: level === 2, difficulties: level === 2 ? ['简单'] : [] }
                };
                StageSelectPanel._debugApplySnapshot(snap);
            }, level);
        await page.goto(
            origin +
                '/modules/stage-select/dev/harness.html?viewport=1024x576&fixture=allUnlocked&player=1&frame=' +
                encodeURIComponent('基地房顶')
        );
        await page.waitForFunction(() => StageSelectDiorama.stats().state === 'fallback');
        assert.equal(await page.locator('.stage-select-stage-button').count(), 11);
        missing = false;
        await page.locator('.stage-select-diorama-status button').click();
        await ready();
        console.log('Manifest unavailable: map status and same-session retry OK');
        await progress(1);
        await focus('stage_34_3');
        await ready();
        await page.waitForTimeout(1400);
        assert.equal((await state()).count, 0);
        assert.match(await page.locator('.obs-info').innerText(), /通关/);
        assert(!requests.some((r) => r.endsWith('/Attack6.glb.gz')));
        await progress(2);
        const select = page.locator('.obs-window select');
        await select.selectOption('crash');
        await page.locator('.stage-detail-retry button').waitFor();
        assert.match((await state()).error, /fingerprint/);
        assert.equal((await state()).way, '');
        badRoom = false;
        await page.locator('.stage-detail-retry button').click();
        await page.waitForFunction(() => StageSelectDiorama.stats().observation.way === 'crash');
        assert.equal((await state()).error, '');
        console.log('Uncleared save withheld interior, bad model rejected, explicit retry OK');
        await progress(1);
        await ready();
        assert.equal((await state()).way, '');
        assert.equal((await state()).count, 0);
        assert.equal(await select.isVisible(), false);
        await progress(2);
        await ready();
        await select.selectOption('tiers');
        await select.selectOption('roof');
        await page.waitForFunction(
            () =>
                StageSelectDiorama.stats().observation.way === 'roof' && !StageSelectDiorama.stats().observation.pending
        );
        await page.waitForTimeout(420);
        assert.equal((await state()).way, 'roof');
        assert.deepEqual((await state()).episodes, ['DRoof']);
        await progress(0);
        await ready();
        assert.deepEqual((await state()).episodes, []);
        assert.equal((await state()).count, 0);
        console.log('Rapid room changes and revoked access OK');
        await page.evaluate(() => StageSelectInspector.clearSelection());
        await ready();
        await focus('stage_34_10');
        await ready();
        await select.selectOption('tent');
        await ready();
        await page.getByRole('button', { name: '游览地点', exact: true }).click();
        await page.waitForFunction(() => StageSelectDiorama.stats().editing);
        await page.getByRole('button', { name: '结束游览', exact: true }).first().click();
        await ready();
        assert.equal((await state()).way, 'tent');
        await page.evaluate(() => StageSelectInspector.clearSelection());
        await page.evaluate(() => StageSelectRenderer.setFrame('基地车库', 'qa'));
        await page.waitForFunction(() => StageSelectDiorama.stats().pending);
        await page.evaluate(() => StageSelectRenderer.setFrame('基地门口', 'qa'));
        await ready();
        assert.equal(await page.evaluate(() => StageSelectDiorama.stats().frameLabel), '基地门口');
        assert.equal(await page.locator('.stage-select-diorama-canvas').count(), 1);
        assert.equal(await page.evaluate(() => StageSelectHarnessHost.enterMessages.length), 0);
        await page.evaluate(() => StageSelectHarnessHost.close());
        assert.equal(await page.locator('.stage-select-diorama-canvas').count(), 0);
        assert.deepEqual(errors, []);
        console.log('Tour, late scene disposal and zero accidental entry OK');
    } finally {
        if (browser) await browser.close();
        server.close();
    }
})().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
