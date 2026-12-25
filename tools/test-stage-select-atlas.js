'use strict';
const fs = require('node:fs'),
    path = require('node:path'),
    assert = require('node:assert/strict');
const repo = path.resolve(__dirname, '..');
const web = path.join(repo, 'launcher/web');
const manifest = JSON.parse(fs.readFileSync(path.join(web, 'assets/stage-diorama/atlas/manifest.json'), 'utf8'));
const { chromium } = require(path.join(repo, 'launcher/perf/node_modules/playwright'));
const { startServer } = require(path.join(repo, 'tools/lib/stage-select-dev-server'));
const output = process.argv.includes('--capture') ? path.join(repo, 'tmp/stage-select-atlas') : null;
if (output) fs.mkdirSync(output, { recursive: true });
const codes = { B: ['基地门口', 0], D: ['基地房顶', 34], F: ['基地车库', 10], I: ['黑铁会总部', 18] };
const stats = () => StageSelectDiorama.stats();
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
    const { server, origin } = await startServer(web);
    let b;
    const failures = [];
    const records = [];
    try {
        b = await chromium.launch({ channel: 'msedge', headless: true });
        for (const code of 'BDFI') {
            const p = await b.newPage({ viewport: { width: 1024, height: 576 }, reducedMotion: 'reduce' });
            p.setDefaultTimeout(15000);
            try {
                const [name, num] = codes[code];
                p.on('pageerror', (e) => {
                    failures.push(e.message);
                    console.log('pageerror', String(e.stack).slice(0, 540));
                });
                p.on('console', (m) => {
                    if (m.type() === 'error' || /diorama:|Detail request|Observation load/.test(m.text()))
                        console.log(m.type(), m.text().slice(0, 380));
                });
                await p.route('https://cfn-fonts.local/**', (r) => r.fulfill({ status: 204, body: '' }));
                await p.goto(
                    origin +
                        '/modules/stage-select/dev/harness.html?viewport=1024x576&fixture=allUnlocked&player=1&frame=' +
                        encodeURIComponent(name)
                );
                await p.waitForFunction(
                    () => {
                        let s = window.StageSelectDiorama?.stats();
                        return s?.failed || (s?.state === 'ready' && !s.pending && !s.moving);
                    },
                    null,
                    { timeout: 45000 }
                );
                const s = await p.evaluate(stats);
                console.log(code, s.state, s.loadMs, JSON.stringify(s.observation));
                assert(s.observation?.ready);
                if (output) await p.screenshot({ path: path.join(output, code + '-overview.png') });
                const ids = Object.keys(manifest.cameras).filter((id) => id.startsWith('stage_' + num + '_'));
                // First look at the uncompleted state. All access changes travel through the snapshot consumer.
                if (code === 'D') {
                    const baseId = 'stage_34_3';
                    await p.evaluate((id) => {
                        const n = StageSelectViewModel.findStageButtonById(id).stageName;
                        const s = structuredClone(StageSelectCore.state._runtimeSnapshot);
                        s.unlockedStages[n] = true;
                        delete s.stageDetails[n].clearHistory;
                        StageSelectPanel._debugApplySnapshot(s);
                        StageSelectQuick.openDetail(id);
                    }, baseId);
                    assert.equal(await p.locator('.obs-window select:visible').count(), 0);
                    assert.match(await p.locator('.obs-info').innerText(), /通关/);
                    assert.equal(await p.evaluate(() => StageSelectDiorama.stats().observation.count), 0);
                    await p.evaluate(() => StageSelectInspector.clearSelection());
                }
                await p.evaluate((ids) => {
                    const snap = structuredClone(StageSelectCore.state._runtimeSnapshot);
                    snap.stageDetails = snap.stageDetails || {};
                    snap.unlockedStages = snap.unlockedStages || {};
                    for (const id of ids) {
                        const button = StageSelectViewModel.findStageButtonById(id),
                            n = button.stageName;
                        snap.unlockedStages[n] = true;
                        snap.stageDetails[n] = {
                            ...snap.stageDetails[n],
                            clearHistory: { cleared: true, difficulties: ['简单'] }
                        };
                    }
                    StageSelectPanel._debugApplySnapshot(snap);
                }, ids);
                const steady = async () => {
                    await p.waitForFunction(
                        () => {
                            const s = StageSelectDiorama.stats(),
                                a = s.observation;
                            return !!a && !s.moving && !a.pending && !a.busy && a.ratio === 1;
                        },
                        null,
                        { polling: 30 }
                    );
                    await delay(60);
                };
                for (const id of ids) {
                    const rows = manifest.routes[id] || [];
                    const idx = code + id.split('_')[2];
                    await p.evaluate((id) => StageSelectQuick.openDetail(id), id);
                    await steady();
                    const s = await p.evaluate(stats);
                    assert.equal(s.focusId, id, idx);
                    assert(!s.observation.faults.length, JSON.stringify(s.observation.faults));
                    const bar = p.locator('.obs-window select');
                    const options = await bar.locator('option').evaluateAll((os) => os.slice(1).map((o) => o.value));
                    assert.deepEqual(
                        options,
                        rows.map((x) => x.id),
                        idx
                    );
                    const shot = async (suffix) => {
                        if (output) await p.screenshot({ path: path.join(output, idx + suffix + '.png') });
                    };
                    if (['B12', 'F9', 'D10', 'I9', 'D3', 'F8', 'B11'].includes(idx)) await shot('');
                    const visits = [];
                    const camera = await p.evaluate(() => StageSelectDiorama.snapshotCamera());
                    const expected = manifest.entry[id] || manifest.cameras[id];
                    assert(
                        camera.target.every((v, i) => Math.abs(v - expected.target[i]) < 1e-6),
                        idx + ' target'
                    );
                    assert(
                        camera.position.every((v, i) => Math.abs(v - expected.position[i]) < 1e-6),
                        idx + ' position'
                    );
                    if (rows.length) {
                        const barFits = await p.locator('.obs-window').evaluate((node) => {
                            const canvas = node.parentElement.querySelector('canvas').getBoundingClientRect();
                            return (
                                node.clientWidth >= node.scrollWidth - 1 &&
                                canvas.bottom <= node.getBoundingClientRect().top + 1
                            );
                        });
                        assert(barFits, idx + ' observation overlaps');
                    }
                    for (const row of rows) {
                        await bar.selectOption(row.id);
                        await steady();
                        const state = await p.evaluate(stats);
                        const a = state.observation;
                        assert.equal(state.focusId, id);
                        assert.equal(a.error, '');
                        assert(!a.faults.length);
                        assert.equal(a.way, row.id, idx);
                        assert.equal(await p.evaluate(() => StageSelectCore.state._selectedStageId), id);
                        assert(a.roomCount <= 2);
                        if (['taproom', 'tent', 'crash', 'camp', 'range', 'armour', 'practice'].includes(row.id))
                            await shot('-' + row.id);
                        visits.push(row.id);
                    }
                    if (rows.length) {
                        await p.locator('[data-obs=home]').click();
                        await steady();
                        assert.equal((await p.evaluate(stats)).observation.way, '');
                        const back = await p.evaluate(() => StageSelectDiorama.snapshotCamera());
                        assert(
                            Math.abs(back.span - camera.span) < 1e-6 &&
                                back.target.every((v, i) => Math.abs(v - camera.target[i]) < 1e-6),
                            idx + ' return'
                        );
                        assert.equal(await p.evaluate(() => StageSelectHarnessHost.enterMessages.length), 0);
                    }
                    await p.evaluate(() => StageSelectInspector.clearSelection());
                    await steady();
                    assert.equal(await p.locator('.obs-window').count(), 0);
                    records.push([idx, visits.length]);
                    console.log(idx, 'ok', visits.length);
                }
                await p.evaluate(() => StageSelectHarnessHost.close());
                assert.equal(await p.locator('.stage-select-diorama-canvas').count(), 0);
            } catch (e) {
                console.log(
                    'FAIL',
                    code,
                    e.stack?.slice(0, 690),
                    (await p.evaluate(stats).catch(() => ({}))).observation
                );
                failures.push(code + ' ' + e.message);
                if (output) await p.screenshot({ path: path.join(output, code + '-fail.png') });
            } finally {
                await p.close();
            }
        }
        console.log(
            'TOTAL',
            records.length,
            records.reduce((n, r) => n + r[1], 0),
            'fail',
            failures.length
        );
        assert.deepEqual(failures, []);
        assert.equal(records.length, 56);
        assert.equal(
            records.reduce((n, r) => n + r[1], 0),
            133
        );
    } finally {
        if (b) await b.close();
        server.close();
    }
})().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
});
