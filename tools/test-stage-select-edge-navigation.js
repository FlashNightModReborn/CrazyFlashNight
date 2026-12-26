'use strict';
const assert = require('node:assert/strict'),
    path = require('node:path'),
    fs = require('node:fs');
const root = path.resolve(__dirname, '..');
const { chromium } = require(path.join(root, 'launcher/perf/node_modules/playwright'));
const { startServer } = require(path.join(root, 'tools/lib/stage-select-dev-server'));
const out = path.join(root, 'tmp/stage-select-navigation/edges');
const sizes = [
    [1024, 576],
    [1366, 768],
    [1600, 900]
];
async function main() {
    fs.mkdirSync(out, { recursive: true });
    const { server, origin } = await startServer(path.join(root, 'launcher/web'));
    let browser;
    try {
        browser = await chromium.launch({ channel: 'msedge', headless: true });
        const errors = [],
            log = [];
        for (const [width, height] of sizes) {
            const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
            page.setDefaultTimeout(17000);
            page.on('pageerror', (e) => {
                console.log(e.message);
                errors.push(e.message);
            });
            await page.route('https://cfn-fonts.local/**', (r) => r.fulfill({ status: 204, body: '' }));
            const ready = async (name) => {
                await page.waitForFunction((name) => {
                    const d = window.StageSelectDiorama?.stats();
                    return (
                        d?.frameLabel === name &&
                        d.state === 'ready' &&
                        d.observation?.ready &&
                        !d.moving &&
                        StageSelectCore.state._runtimeSnapshot
                    );
                }, name);
                await page.mouse.move(3, 3);
                await page.waitForTimeout(330);
            };
            const open = async (name) => {
                await page.evaluate((frameLabel) => StageSelectHarnessHost.open({ mode: 'runtime', frameLabel }), name);
                await ready(name);
            };
            async function measure(code, ids) {
                const data = await page.evaluate((ids) => {
                    const stage = document.querySelector('#stage-select-stage').getBoundingClientRect(),
                        sx = stage.width / 1024,
                        sy = stage.height / 576;
                    return ids.map((id) => {
                        const node = document.querySelector('[data-nav-id="' + id + '"]');
                        const r = node.getBoundingClientRect();
                        const blocked = [];
                        const header = document.querySelector('.stage-select-header').getBoundingClientRect();
                        if (r.top < header.bottom + 4) blocked.push('header clearance');
                        for (const k of [0.07, 0.5, 0.93])
                            for (const j of [0.12, 0.5, 0.88]) {
                                const el = document.elementFromPoint(r.left + k * r.width, r.top + j * r.height);
                                if (!node.contains(el)) blocked.push(el?.className);
                            }
                        const intersects = [
                            ...document.querySelectorAll(
                                '.stage-select-hit-zone,.stage-select-stage-name,.stage-select-frame-toggle'
                            )
                        ]
                            .filter((el) => {
                                const b = el.getBoundingClientRect();
                                return (
                                    Math.min(r.right, b.right) > Math.max(r.left, b.left) &&
                                    Math.min(r.bottom, b.bottom) > Math.max(r.top, b.top)
                                );
                            })
                            .map((el) => el.textContent);
                        const text = node.querySelector('.stage-select-nav-target') || node;
                        return {
                            id,
                            left: Math.round((r.left - stage.left) / sx),
                            right: Math.round((stage.right - r.right) / sx),
                            top: Math.round((r.top - stage.top) / sy),
                            bottom: Math.round((stage.bottom - r.bottom) / sy),
                            clipped:
                                text.scrollWidth > text.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1,
                            blocked,
                            intersects
                        };
                    });
                }, ids);

                await page.screenshot({ path: path.join(out, code + '-' + width + '.png') });
                log.push({ width, code, data });
            }
            await page.goto(
                origin +
                    '/modules/stage-select/dev/harness.html?viewport=' +
                    width +
                    'x' +
                    height +
                    '&fixture=allUnlocked&player=1&frame=' +
                    encodeURIComponent('基地门口')
            );
            await ready('基地门口');
            await measure('B', ['nav_0_0']);
            await page.locator('[data-nav-id="nav_0_0"]').click();
            await page.waitForFunction(() => StageSelectHarnessHost.returnMessages.length > 0);
            assert.equal(await page.evaluate(() => StageSelectHarnessHost.returnMessages.at(-1).navId), 'nav_0_0');
            await page.waitForFunction(() => Panels.getActive() === null);
            for (const [id, target] of [
                ['nav_34_2', '雪山'],
                ['nav_34_1', '沙漠虫洞']
            ]) {
                await open('基地房顶');
                if (id === 'nav_34_2') await measure('D', ['nav_34_0', 'nav_34_1', 'nav_34_2']);
                const link = page.locator('[data-nav-id="' + id + '"]');
                if (width === 1600) {
                    await link.focus();
                    await page.keyboard.press('Enter');
                } else await link.click();
                await page.waitForFunction((target) => StageSelectPanel._debugGetState().frameLabel === target, target);
                const msg = await page.evaluate(() => StageSelectHarnessHost.jumpMessages.at(-1));
                assert.equal(msg.navId, id);
                assert.equal(msg.frameLabel, target);
                assert.equal(msg.sourceFrameLabel, '基地房顶');
                await page.waitForTimeout(100);
            }
            await open('基地房顶');
            await page.locator('[data-nav-id="nav_34_0"]').click();
            await page.waitForFunction(() => StageSelectHarnessHost.returnMessages.at(-1)?.navId === 'nav_34_0');
            assert.equal(await page.evaluate(() => StageSelectHarnessHost.enterMessages.length), 0);
            await page.close();
        }
        for (const { data } of log)
            for (const row of data) {
                assert(!row.clipped, row.id + ' text clipped');
                assert.deepEqual(row.blocked, []);
                assert.deepEqual(row.intersects, []);
                assert(Math.min(row.left, row.right, row.bottom) >= 19 && row.top >= 42, row.id);
                if (row.id === 'nav_34_2') assert(row.left <= 21 && row.top >= 60 && row.top <= 68);
                if (row.id === 'nav_34_1') assert(row.right <= 21 && row.bottom < 65);
                if (row.id.endsWith('_0')) assert(row.left <= 21 && row.bottom <= 21);
            }
        assert.deepEqual(errors, []);
        fs.writeFileSync(path.join(out, 'measurements.json'), JSON.stringify(log, null, 2));
        console.log('Edge navigation passed at all sizes.');
    } finally {
        if (browser) await browser.close();
        server.close();
    }
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
