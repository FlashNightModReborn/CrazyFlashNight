#!/usr/bin/env node
'use strict';

// The production Web panel and request mux, with simulated Host/AS2 receipts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const root = fs.realpathSync(path.resolve(__dirname, '..'));
const webRoot = path.join(root, 'launcher', 'web');
const webPrefix = '/launcher/web/';
const fixturePath = webPrefix + 'modules/bookshelf/dev/harness.html';
const prefsKey = 'cf7.bookshelf.ui.v1';
const originalOrigin = 'https://cf7-originals.local';
const viewports = [[640, 360], [1024, 576], [1600, 900]];
const contentTypes = {
    '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8',
    '.mjs':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8',
    '.css':'text/css; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png',
    '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.webp':'image/webp', '.ico':'image/x-icon',
    '.woff2':'font/woff2', '.mp4':'video/mp4'
};

function within(parent, target) {
    const relative = path.relative(parent, target);
    return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

function makeOutputDir(target) {
    target = path.resolve(root, target);
    assert(within(root, target), '--shot-dir must stay within the worktree');
    let existing = target;
    while (!fs.existsSync(existing)) existing = path.dirname(existing);
    assert(within(root, fs.realpathSync(existing)), '--shot-dir cannot resolve outside the worktree');
    fs.mkdirSync(target, {recursive:true});
    return fs.realpathSync(target);
}

async function startServer(port) {
    let archiveEquipment;
    const server = http.createServer(async (request, response) => {
        try {
            const pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
            if (pathname === webPrefix + 'generated/archive-equipment.json') {
                archiveEquipment ??= require('./tooltip-catalog.cjs').compile().archive;
                response.writeHead(200, {'Content-Type':contentTypes['.json']}).end(archiveEquipment);
                return;
            }
            if (!pathname.startsWith(webPrefix)) {
                response.writeHead(404).end();
                return;
            }
            const file = path.resolve(webRoot, pathname.slice(webPrefix.length));
            if (!within(webRoot, file)) {
                response.writeHead(403).end();
                return;
            }
            const actual = await fs.promises.realpath(file);
            if (!within(webRoot, actual)) {
                response.writeHead(403).end();
                return;
            }
            const body = await fs.promises.readFile(actual);
            response.writeHead(200, {
                'Content-Type':contentTypes[path.extname(actual).toLowerCase()] || 'application/octet-stream',
                'Cache-Control':'no-store'
            }).end(body);
        } catch (error) {
            response.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
        }
    });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', resolve);
    });
    return server;
}

const inspector = page => page.locator('#bookshelf-inspector');
const primary = page => inspector(page).locator('.bs-inspector-footer .primary');
const tabs = (page, id) => page.locator('#bookshelf-tabs [data-tab="' + id + '"]');
const adventure = (page, id) => page.locator('[data-adventure="' + id + '"]');
const slot = (page, key) => page.locator('.bs-archive-row[data-slot="' + key + '"]');
const back = page => page.locator('#bookshelf-close');
const banner = page => page.locator('#bookshelf-banner');
const bannerAction = page => page.locator('#bookshelf-banner-action');
const reader = (page, key) => page.locator('[data-reader="' + key + '"]');
const selected = async locator => assert.equal(await locator.getAttribute('aria-pressed'), 'true');
const activeTab = async (page, id) => {
    assert(await tabs(page, id).isVisible(), id + ' tab should be visible');
    assert.equal(await tabs(page, id).getAttribute('aria-selected'), 'true');
    assert.match(await tabs(page, id).textContent(), {books:/藏书/, adventures:/历险/, archives:/角色档案/}[id]);
};
const textOf = async locator => (await locator.textContent()).trim();
const requests = (page, cmd) => page.evaluate(name => __bookQa.sent.filter(m => m.cmd === name), cmd);
const commits = page => page.evaluate(() => __bookQa.sent.filter(m => m.cmd === 'commit')
    .map(m => [m.payload.kind, m.payload.target, m.payload.token]));
const waitRequests = (page, cmd, count) => page.waitForFunction(
    ([name, n]) => __bookQa.sent.filter(m => m.cmd === name).length >= n, [cmd, count]);
const waitText = (locator, expected) => locator.filter({hasText:expected}).waitFor({state:'visible'});

async function open(page, url, scenario, options = '') {
    await page.goto(url + '?scenario=' + scenario + options);
    await page.locator('.bookshelf-panel').waitFor({state:'visible'});
    const ready = options.includes('&defer') ? 'sent' : 'responses';
    await page.waitForFunction(key => __bookQa[key].some(m => m.cmd === 'snapshot'), ready);
    if (!options.includes('&defer') && !['unavailable'].includes(scenario)) {
        await page.waitForFunction(() => window.BookshelfRuntime.books.some(book => book.id === 'sail-twins')
            || document.querySelector('.bookshelf-panel').classList.contains('lee-result-panel'));
    }
}

async function keyEscape(page) {
    await page.keyboard.press('Escape');
}

async function afterFrames(page, n = 3) {
    await page.evaluate(count => new Promise(resolve => {
        const frame = () => --count === 0 ? resolve() : requestAnimationFrame(frame);
        requestAnimationFrame(frame);
    }), n);
}

async function assertGeometry(page, cta = primary(page)) {
    assert(await cta.isVisible(), 'primary action should be visible before any scroll');
    const metrics = await cta.evaluate(node => {
        const panel = node.closest('.bookshelf-panel');
        const rect = element => {
            const {left, top, right, bottom, width, height} = element.getBoundingClientRect();
            return {left, top, right, bottom, width, height};
        };
        const boxes = {panel:rect(panel), primary:rect(node)};
        const viewport = {left:0, top:0, right:innerWidth, bottom:innerHeight};
        const fits = (outer, inner) => inner.left >= outer.left - 1 && inner.top >= outer.top - 1
            && inner.right <= outer.right + 1 && inner.bottom <= outer.bottom + 1;
        const footer = node.closest('.bs-inspector-footer');
        const scroll = panel.querySelector('.bs-inspector-scroll');
        const stage = panel.querySelector('.bs-stage');
        const inspector = panel.querySelector('.bs-inspector');
        const inside = fits(viewport, boxes.panel) && fits(boxes.panel, boxes.primary);
        const inset = footer ? parseFloat(getComputedStyle(inspector).borderBottomWidth)
            * rect(inspector).height / inspector.offsetHeight : 0;
        const pinned = !footer || (!!scroll && !scroll.contains(footer) && fits(rect(inspector), rect(footer))
            && rect(inspector).left >= rect(stage).right - 1
            && Math.abs(rect(footer).bottom - rect(inspector).bottom + inset) <= 1);
        const fullyPainted = document.elementsFromPoint(
            (boxes.primary.left + boxes.primary.right) / 2, (boxes.primary.top + boxes.primary.bottom) / 2)
            .some(hit => node.contains(hit));
        return {inside, pinned, fullyPainted, panel:boxes.panel, primary:boxes.primary,
            ratio:boxes.panel.width / boxes.panel.height, overflow:panel.scrollWidth - panel.clientWidth};
    });
    assert(metrics.inside && metrics.pinned && metrics.fullyPainted && metrics.overflow <= 1
        && Math.abs(metrics.ratio - 1024 / 576) < 0.01, JSON.stringify(metrics));
}

async function assertContrast(button) {
    function luminance(color) {
        const rgb = color.match(/[\d.]+/g).map(Number);
        assert(rgb.length === 3 || rgb[3] === 1, 'contrast requires opaque colors: ' + color);
        const linear = rgb.slice(0, 3).map(value => {
            const component = value / 255;
            return component <= 0.04045 ? component / 12.92 : ((component + 0.055) / 1.055) ** 2.4;
        });
        return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
    }
    const contrasts = [];
    for (const hover of [false, true]) {
        if (hover) await button.hover();
        const style = await button.evaluate(node => {
            const css = getComputedStyle(node);
            return {fg:css.color, bg:css.backgroundColor, opacity:css.opacity};
        });
        const [a, b] = [luminance(style.fg), luminance(style.bg)];
        const contrast = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        assert(Number(style.opacity) === 1 && contrast >= 4.5, 'primary text contrast was ' + contrast.toFixed(2));
        contrasts.push(contrast);
    }
    return Math.min(...contrasts);
}

async function assertNoClose(page) {
    assert(await back(page).isDisabled(), 'close button must be locked');
    await keyEscape(page);
    assert.equal((await requests(page, 'close')).length, 0, 'Esc must respect the panel lock');
    assert(await page.locator('.bookshelf-panel').isVisible());
}

async function assertLeeIsolation(page) {
    assert.equal(await page.locator('#bookshelf-tabs [role="tab"]').count(), 0);
    assert(await page.locator('#bookshelf-hub').isHidden());
    assert(await page.locator('#bookshelf-isolated').isVisible());
    assert.doesNotMatch(await page.locator('.bookshelf-panel').innerText(), /基地收藏室|觉醒|隐藏结局|SP|调试/);
}

async function defaultAndMemory({page, url, shot}) {
    await open(page, url, 'overview');
    await activeTab(page, 'books');
    assert.equal(await page.evaluate(key => localStorage.getItem(key), prefsKey), null);
    assert.deepEqual(await page.locator('.bs-book-card').evaluateAll(nodes => nodes.map(n => n.dataset.book)),
        ['dust','babylon','guardian','sail-twins']);
    assert(await inspector(page).locator('.bs-inspector-cover-frame img').first().isVisible());
    assert.equal(await textOf(inspector(page).locator('h2')), '尘都诡谈');
    assert.match(await textOf(primary(page)), /开始阅读/);
    await assertGeometry(page);
    const contrast = await assertContrast(primary(page));
    await shot('books');

    await tabs(page, 'adventures').click();
    await adventure(page, 'remake:cf6-type61').click();
    assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).selectedAdventureId, prefsKey), 'remake:cf6-type61');
    await back(page).click();
    await open(page, url, 'overview');
    await activeTab(page, 'adventures');
    await selected(adventure(page, 'remake:cf6-type61'));
    await tabs(page, 'archives').click();
    await slot(page, 'fixture_b').click();
    const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), prefsKey);
    assert.equal(saved.tab, 'archives');
    assert.equal(saved.selectedSlotId, 'fixture_b');
    await back(page).click();
    await open(page, url, 'overview');
    await activeTab(page, 'archives');
    await selected(slot(page, 'fixture_b'));
    await assertGeometry(page);
    assert.deepEqual(await commits(page), []);
    return {minimumPrimaryContrast:Number(contrast.toFixed(2))};
}

async function deepLinks({page, url}) {
    await open(page, url, 'overview');
    await tabs(page, 'archives').click();
    await slot(page, 'fixture_b').click();
    const saved = await page.evaluate(key => localStorage.getItem(key), prefsKey);
    const scenarios = [
        ['in-run', 'remake:repair-campus'],
        ['cf6-in-run-historical', 'remake:cf6-historical'],
        ['cf6-in-run-type61', 'remake:cf6-type61'],
        ['cf6-pending-historical', 'remake:cf6-historical'],
        ['cf6-pending-type61', 'remake:cf6-type61']
    ];
    for (const [scenario, id] of scenarios) {
        await open(page, url, scenario, '&defer=1');
        await activeTab(page, 'archives');
        await tabs(page, 'books').click();
        await page.evaluate(() => __bookQa.flushSnapshot());
        await tabs(page, 'adventures').and(page.locator('[aria-selected="true"]')).waitFor();
        await selected(adventure(page, id));
        if (scenario.includes('in-run')) {
            assert(await page.locator('.bs-adv-callout strong').isVisible());
            assert.match(await textOf(page.locator('.bs-adv-callout strong')), /^正在进行历险：/);
        }
        if (scenario.includes('pending')) await selected(page.locator('[data-checkpoint="A10"]'));
        await adventure(page, 'remake:repair-campus').click();
        assert.equal(await page.evaluate(key => localStorage.getItem(key), prefsKey), saved);
        assert.deepEqual(await commits(page), []);
    }
    for (const scenario of ['trial-return', 'trial']) {
        await open(page, url, scenario);
        await assertLeeIsolation(page);
        assert.equal(await page.evaluate(key => localStorage.getItem(key), prefsKey), saved);
    }
    await open(page, url, 'overview');
    await activeTab(page, 'archives');
    await selected(slot(page, 'fixture_b'));
}

async function checkpoints({page, url, shot}) {
    const scenario = 'cf6-pending-historical';
    await open(page, url, scenario);
    const chips = inspector(page).locator('[data-checkpoint] > span:first-child');
    assert.deepEqual(await chips.allTextContents(),
        ['训练房 · 行动前训练','A01 · 外围入口','A04 · 室内第二段','A10 · 第一段升降战']);
    await selected(page.locator('[data-checkpoint="A10"]'));
    assert.match(await textOf(inspector(page).locator('.bs-cp-hint')), /首次入场存档/);
    assert.equal(await textOf(primary(page)), '▸ 从「第一段升降战」继续');
    await assertGeometry(page);
    await shot('checkpoints');
    for (const id of ['remake:cf6-type61','remake:repair-campus']) {
        await adventure(page, id).click();
        assert(await primary(page).isDisabled());
        assert.match(await textOf(inspector(page).locator('.bs-block-reason')), /请前往.*毒刺行动 · 史实路线/);
        await assertGeometry(page);
        await inspector(page).getByRole('button', {name:'前往毒刺行动 · 史实路线', exact:true}).click();
        await selected(adventure(page, 'remake:cf6-historical'));
    }
    await page.locator('[data-checkpoint="A04"]').click();
    assert.equal(await textOf(primary(page)), '▸ 从「室内第二段」继续');
    await primary(page).click();
    await waitRequests(page, 'close', 1);
    assert.deepEqual(await commits(page), [['checkpoint','A04','bookshelf.preview.1']]);

    await open(page, url, scenario);
    const danger = inspector(page).getByRole('button', {name:'结束并结算本局', exact:true});
    const modal = page.getByRole('dialog', {name:/结束并结算/});
    await danger.click();
    assert(await modal.isVisible());
    const box = await modal.boundingBox();
    const panel = await page.locator('.bookshelf-panel').boundingBox();
    assert(Math.abs(box.x + box.width / 2 - (panel.x + panel.width / 2)) <= 1
        && Math.abs(box.y + box.height / 2 - (panel.y + panel.height / 2)) <= 1, 'dialog must be centered');
    assert.equal(await page.locator('#bookshelf-modal-cancel').evaluate(n => n === document.activeElement), true);
    assert(await page.locator('#bookshelf-hub').evaluate(n => n.closest('.bs-main').inert));
    await shot('settle-dialog');
    await keyEscape(page);
    assert(await modal.isHidden());
    assert(await page.locator('.bookshelf-panel').isVisible());
    assert.deepEqual(await commits(page), []);
    assert.equal((await requests(page, 'close')).length, 0);
    await danger.click();
    await page.getByRole('button', {name:'确认结算并关闭', exact:true}).click();
    await page.waitForFunction(() => __bookQa.responses.some(m => m.cmd === 'snapshot' && m.token === 'bookshelf.fixture.next'));
    assert.deepEqual(await commits(page), [['settle','bookrun_fixture','bookshelf.preview.1']]);
}

async function originals({page, url, shot}) {
    await open(page, url, 'overview');
    await tabs(page, 'adventures').click();
    assert.equal(await page.locator('.bs-disc-card').count(), 6);
    for (let chapter = 1; chapter <= 6; chapter++) {
        const disc = adventure(page, 'original:cf' + chapter);
        await disc.click();
        const toggle = inspector(page).getByRole('group', {name:'原版语言'});
        if (chapter === 1) assert.equal(await toggle.count(), 0);
        else {
            await selected(toggle.getByRole('button', {name:'中文'}));
            await toggle.getByRole('button', {name:'English'}).click();
            await selected(toggle.getByRole('button', {name:'English'}));
            await toggle.getByRole('button', {name:'中文'}).click();
            await selected(toggle.getByRole('button', {name:'中文'}));
            await toggle.getByRole('button', {name:'English'}).click();
        }
        await assertGeometry(page);
        await inspector(page).getByRole('button', {name:/游玩原版/}).click();
        const player = page.locator('#bookshelf-original');
        assert(await player.isVisible());
        assert(await page.locator('#bookshelf-hub').isHidden());
        await waitText(player.getByRole('status'), /当前 Steam 账号未拥有/);
        assert.equal(await player.locator('iframe').count(), 0);
        if (chapter === 6) {
            await page.locator('[data-original="restart"]').click();
            await waitRequests(page, 'prepare', 7);
            await waitText(player.getByRole('status'), /当前 Steam 账号未拥有/);
            await page.evaluate(() => { __bookQa.allowOriginal = true; });
            await page.locator('[data-original="restart"]').click();
            const frame = player.locator('iframe');
            await frame.waitFor();
            assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts allow-same-origin');
            assert.equal(new URL(await frame.getAttribute('src')).origin, originalOrigin);
            await player.frameLocator('iframe').getByText('隔离播放器夹具', {exact:true}).waitFor();
            await shot('crt');
        }
        await keyEscape(page);
        await activeTab(page, 'adventures');
        await selected(disc);
        assert(await player.isHidden());
        assert.equal(await player.locator('iframe').count(), 0);
    }
    const prepared = await requests(page, 'prepare');
    assert.deepEqual(prepared.map(m => [m.domain, m.payload.chapter, m.payload.language]),
        [[1,'cn'],[2,'en'],[3,'en'],[4,'en'],[5,'en'],[6,'en'],[6,'en'],[6,'en']]
            .map(([n, lang]) => ['bookshelf-original', n, lang]));
    const released = await requests(page, 'release');
    assert.deepEqual(released.map(m => [m.domain, m.payload.session]),
        [['bookshelf-original', '01234567-89ab-cdef-0123-456789abcdef']]);
    assert.deepEqual(await commits(page), []);
    assert.equal((await requests(page, 'close')).length, 0);
}

async function archives({page, url, shot}) {
    await open(page, url, 'overview');
    await tabs(page, 'archives').click();
    const rows = () => page.locator('.bs-archive-row').evaluateAll(nodes => nodes.map(n => n.dataset.slot));
    assert.deepEqual(await rows(), ['fixture_a','fixture_b','fixture_d','fixture_c']);
    assert(await primary(page).isDisabled());
    assert.match(await textOf(inspector(page).locator('.bs-block-reason')), /当前正在使用这个角色/);
    await slot(page, 'fixture_a').locator('.slot-sig i').nth(18).waitFor();
    assert.equal(await slot(page, 'fixture_a').locator('.slot-sig i').count(), 19);
    assert.equal(await inspector(page).locator('#bs-detail-sig i').count(), 19);
    assert.match(await textOf(inspector(page).locator('#bs-detail-progress')), /Lv\.60.*主线 42.*平衡模式/);
    assert.match(await textOf(inspector(page).locator('#bs-detail-history')), /最近游玩.*2026-10/);
    assert(await inspector(page).locator('.save-avatar').evaluate(n => n.dataset.initial === 'R'));
    await page.waitForFunction(() => document.querySelector('#bs-detail-avatar img')?.naturalWidth > 0);
    const tile = inspector(page).locator('.save-equip[data-item="TYPE79"]');
    await tile.locator('img').waitFor();
    await page.waitForFunction(() => document.querySelector('#bs-detail-gear [data-item="TYPE79"] img')?.naturalWidth > 0);
    await tile.hover();
    await page.waitForFunction(() => PanelTooltip.debugState().pointerOwnerActive && PanelTooltip.isVisible()
        && document.querySelector('#panel-tooltip').textContent.includes('79式冲锋枪'));
    await tile.click();
    assert(await page.evaluate(() => PanelTooltip.debugState().pinned));
    await assertGeometry(page);
    await shot('archives');

    const search = page.getByRole('searchbox', {name:'搜索角色档案'});
    await search.fill('not-present');
    assert.deepEqual(await rows(), []);
    assert.match(await textOf(inspector(page).locator('.bs-archive-empty')), /没有符合搜索条件的角色档案/);
    await page.getByRole('button', {name:'清空搜索'}).click();
    await selected(slot(page, 'fixture_a'));
    assert.equal(await textOf(inspector(page).locator('h2')), 'Rune');
    await search.fill('原样');
    assert.deepEqual(await rows(), ['fixture_b']);
    assert.equal(await textOf(inspector(page).locator('#bs-detail-alias')), '速通 <em>原样</em>');
    assert.equal(await inspector(page).locator('#bs-detail-alias em').count(), 0);
    await search.fill('fixture_c');
    assert.deepEqual(await rows(), ['fixture_c']);
    assert.match(await textOf(inspector(page).locator('#bs-detail-progress')), /基础档案投影/);
    assert(await primary(page).isEnabled());
    await page.getByRole('button', {name:'清空搜索'}).click();

    const sort = page.getByRole('combobox', {name:'档案排序'});
    for (const [order, keys] of [
        ['name', ['fixture_b','fixture_d','fixture_c','fixture_a']],
        ['slot', ['fixture_a','fixture_b','fixture_c','fixture_d']],
        ['recent', ['fixture_a','fixture_b','fixture_d','fixture_c']]
    ]) {
        await sort.selectOption(order);
        assert.deepEqual(await rows(), keys);
    }
    const large = page.getByRole('button', {name:'大图浏览'});
    await large.click();
    await selected(large);
    assert(await page.locator('.bs-archive-stage').evaluate(n => n.classList.contains('is-large-busts')));
    await large.click();
    assert.equal(await large.getAttribute('aria-pressed'), 'false');

    await slot(page, 'fixture_d').click();
    assert(await primary(page).isDisabled());
    assert.match(await textOf(inspector(page).locator('.bs-block-reason')), /启动入口修复/);
    assert.equal(await inspector(page).locator('.slot-sig i').count(), 0);
    await slot(page, 'fixture_d').dblclick();
    await primary(page).evaluate(n => n.focus());
    await page.keyboard.press('Enter');
    assert.deepEqual(await commits(page), []);

    await tabs(page, 'books').click();
    await tabs(page, 'archives').click();
    await selected(slot(page, 'fixture_d'));
    await slot(page, 'fixture_b').click();
    assert.match(await textOf(primary(page)), /切换至此角色/);
    await assertGeometry(page);
    await primary(page).evaluate(n => { n.click(); n.click(); });
    await waitRequests(page, 'close', 1);
    assert.deepEqual(await commits(page), [['switch','fixture_b','bookshelf.preview.1']]);
}

async function oldHost({page, url}) {
    await open(page, url, 'fallback');
    assert(await page.evaluate(() => __bookQa.responses.every(r => !Object.hasOwn(r, 'slotProfiles'))));
    await tabs(page, 'archives').click();
    assert.equal(await page.locator('.bs-archive-row').count(), 4);
    await slot(page, 'fixture_b').click();
    assert.equal(await textOf(inspector(page).locator('h2')), '速通档');
    assert.match(await textOf(inspector(page).locator('#bs-detail-progress')), /基础档案投影/);
    await assertGeometry(page);
    await primary(page).click();
    await waitRequests(page, 'close', 1);
    assert.deepEqual(await commits(page), [['switch','fixture_b','bookshelf.preview.1']]);
}

async function jumpPage(page, number) {
    await reader(page, 'page-pill').click();
    const input = reader(page, 'page');
    assert(await input.isVisible());
    await input.fill(String(number));
    await input.press('Enter');
    await waitText(reader(page, 'current-page'), new RegExp('^' + number + '$'));
}

async function reading({page, url, shot}) {
    await open(page, url, 'overview');
    // Assert 2:3 physical book cover aspect ratios match 281:421 cleanly with zero dead vertical box.
    const coverRatios = await page.locator('.bs-book-cover').evaluateAll(nodes => nodes.map(n => {
        const r = n.getBoundingClientRect();
        return r.width / Math.max(1, r.height);
    }));
    for (const ratio of coverRatios) {
        assert(Math.abs(ratio - (281 / 421)) < 0.04, '2:3 book cover ratio preserved: ' + ratio);
    }

    await page.locator('[data-book="sail-twins"]').click();
    await primary(page).click();

    // Slide-out TOC drawer opens, lists all 28 chapters, closes with Esc, and jumps on click.
    await reader(page, 'toc-toggle').click();
    await page.waitForFunction(() => document.querySelectorAll('.bs-toc-item').length === 28);
    assert(await reader(page, 'toc-drawer').isVisible());
    await keyEscape(page);
    assert(await reader(page, 'toc-drawer').isHidden());
    assert(await page.locator('#bookshelf-reader').isVisible());
    await reader(page, 'toc-toggle').click();
    const ch3 = page.locator('.bs-toc-item[data-toc-page="3"]');
    const ch3Title = await textOf(ch3.locator('.bs-toc-item-title'));
    await ch3.click();
    assert(await reader(page, 'toc-drawer').isHidden());
    assert.equal(await textOf(page.locator('.bookshelf-prose h2')), ch3Title);

    // Quick topbar A+ adjusts default 17px -> 18px immediately without opening settings.
    assert.equal(await textOf(reader(page, 'quick-font-value')), '17px');
    await reader(page, 'quick-font').getByRole('button', {name:'增大字号'}).click();
    assert.equal(await textOf(reader(page, 'quick-font-value')), '18px');
    assert.equal(await reader(page, 'content').evaluate(n => n.style.getPropertyValue('--reader-font-size')), '18px');

    // Bottom edge overscroll with mouse wheel smoothly advances from chapter 3 to chapter 4.
    await reader(page, 'viewport').evaluate(n => { n.scrollTop = n.scrollHeight; });
    await reader(page, 'viewport').evaluate(n => {
        for (let i = 0; i < 3; i++) n.dispatchEvent(new WheelEvent('wheel', {deltaY: 90, cancelable: true, bubbles: true}));
    });
    await waitText(reader(page, 'current-page'), /^4$/);

    await jumpPage(page, 9);
    await reader(page, 'page-pill').click();
    await reader(page, 'page').fill('13');
    await keyEscape(page);
    assert(await reader(page, 'jump').isHidden());
    assert.equal(await textOf(reader(page, 'current-page')), '9');
    assert(await page.locator('#bookshelf-reader').isVisible());
    await reader(page, 'page-pill').click();
    await page.evaluate(() => __bookQa.emit('panel_esc', {reason:'escape'}));
    assert(await reader(page, 'jump').isHidden());
    assert(await page.locator('#bookshelf-reader').isVisible());

    const settings = reader(page, 'settings');
    await settings.locator('summary').click();
    assert(await settings.evaluate(n => n.open));
    for (const [name, theme] of [['夜读','night'], ['暗铁','iron'], ['暖纸','paper']]) {
        const button = settings.getByRole('button', {name, exact:true});
        await button.click();
        await selected(button);
        assert.equal(await page.locator('#bookshelf-reader').getAttribute('data-theme'), theme);
    }
    await settings.getByRole('button', {name:'增大字号'}).click();
    assert.equal(await textOf(reader(page, 'font-value')), '20px');
    assert.equal(await reader(page, 'content').evaluate(n => n.style.getPropertyValue('--reader-font-size')), '20px');
    await settings.getByRole('button', {name:'标准', exact:true}).click();
    assert.equal(await reader(page, 'content').evaluate(n => n.style.getPropertyValue('--reader-max-width')), '680px');
    await settings.getByRole('button', {name:'宋体', exact:true}).click();
    assert.match(await reader(page, 'content').evaluate(n => n.style.getPropertyValue('--reader-font-family')), /SimSun/);
    await keyEscape(page);
    assert(!(await settings.evaluate(n => n.open)));
    assert(await page.locator('#bookshelf-reader').isVisible());
    await reader(page, 'focus').click();
    assert(await page.locator('.bookshelf-panel.reading-focus').isVisible());
    assert(await reader(page, 'reveal').isVisible());
    assert.match(await textOf(reader(page, 'focus-hud')), /第 9 \/ 28 章/);
    await keyEscape(page);
    assert(await reader(page, 'reveal').isHidden());
    assert(await page.locator('#bookshelf-reader').isVisible());
    await reader(page, 'viewport').evaluate(n => { n.scrollTop = 160; });
    await afterFrames(page);
    const position = await reader(page, 'viewport').evaluate(n => n.scrollTop);
    assert(position > 0, 'reader fixture must provide a scrollable chapter');
    await shot('reader');
    await keyEscape(page);
    await activeTab(page, 'books');
    assert(await page.locator('#bookshelf-reader').isHidden());
    const book = page.locator('.bs-book-card[data-book="sail-twins"]');
    assert.match(await textOf(book.locator('.bs-progress-label')), /读至第 9 \/ 28 章/);
    assert.equal(await book.locator('.bs-progress-fill').evaluate(n => n.style.width), '32%');
    assert.equal((await requests(page, 'close')).length, 0);

    await primary(page).click();
    await page.locator('.bookshelf-prose h2').waitFor();
    assert.equal(await reader(page, 'viewport').evaluate(n => n.scrollTop), position);
    await jumpPage(page, 28);
    await keyEscape(page);
    assert.match(await textOf(primary(page)), /重新翻阅/);
    await primary(page).click();
    await page.locator('.bookshelf-prose h2').waitFor();
    assert.equal(await textOf(reader(page, 'current-page')), '1');
    await keyEscape(page);

    await page.locator('[data-book="guardian"]').click();
    await primary(page).click();
    const comic = page.locator('.bookshelf-page-media');
    await comic.waitFor();
    // Single-page fit mode wheel turns directly to page 2.
    await reader(page, 'viewport').evaluate(n => {
        n.dispatchEvent(new WheelEvent('wheel', {deltaY: 100, cancelable: true, bubbles: true}));
    });
    await waitText(reader(page, 'current-page'), /^2$/);
    await comic.waitFor();
    const initialWidth = await comic.evaluate(n => n.getBoundingClientRect().width);
    await settings.locator('summary').click();
    await settings.getByRole('button', {name:'适宽', exact:true}).click();
    assert.equal(await page.locator('#bookshelf-reader').getAttribute('data-zoom'), 'width');
    assert(await comic.evaluate(n => n.getBoundingClientRect().width) > initialWidth);
    // Switch to continuous strip mode and confirm rolling page slots mount.
    await settings.getByRole('button', {name:'卷轴', exact:true}).click();
    await page.locator('.bs-comic-strip .bs-strip-slot.is-loaded').first().waitFor();
    assert.equal(await page.locator('#bookshelf-reader').getAttribute('data-comic-mode'), 'strip');
    await keyEscape(page);
    await keyEscape(page);
    await activeTab(page, 'books');
    assert.equal((await requests(page, 'close')).length, 0);
    await keyEscape(page);
    await page.locator('.bookshelf-panel').waitFor({state:'hidden'});
    assert.equal((await requests(page, 'close')).length, 1);
    assert.deepEqual(await commits(page), []);
}

async function recoverWrite({page, url, scenario}) {
    await open(page, url, scenario);
    assert.match(await textOf(primary(page)), /核对上次旅程/);
    await primary(page).evaluate(n => { n.click(); n.click(); });
    await waitText(bannerAction(page), '核对结果');
    assert(await banner(page).isVisible());
    assert(await primary(page).isDisabled());
    await assertNoClose(page);
    await tabs(page, 'archives').click();
    await slot(page, 'fixture_b').dblclick();
    assert(await primary(page).isDisabled());
    await page.keyboard.press('Enter');
    await assertNoClose(page);
    assert.deepEqual(await commits(page), [['settle','bookrun_fixture','bookshelf.preview.1']]);

    if (scenario === 'save_pending') {
        // A Host rebind cannot retire the old write or substitute the opener token in the query.
        await page.evaluate(() => __bookQa.open());
        await waitRequests(page, 'query', 1);
        assert.equal((await requests(page, 'query'))[0].panelInstanceId, 'bookshelf.preview.2');
    } else {
        await bannerAction(page).click();
    }
    if (scenario === 'unknown') {
        await page.waitForFunction(() => __bookQa.responses.some(m => m.cmd === 'query' && m.phase === 'save_pending'));
        await waitText(bannerAction(page), '核对结果');
        await assertNoClose(page);
        await bannerAction(page).click();
    }
    if (scenario === 'readfail') {
        await page.waitForFunction(() => __bookQa.responses.some(m => m.cmd === 'snapshot' && m.error === 'disconnected'));
        await waitText(bannerAction(page), '重新读取');
        assert.match(await textOf(banner(page)), /连接暂时不可用/);
        assert(await primary(page).isDisabled());
        await bannerAction(page).click();
    }
    await page.waitForFunction(() => __bookQa.responses.some(m => m.cmd === 'snapshot'
        && m.token === 'bookshelf.fixture.next' && m.success));
    if (await tabs(page, 'adventures').getAttribute('aria-selected') !== 'true') await tabs(page, 'adventures').click();
    assert.match(await textOf(primary(page)), /进入重制版/);
    assert(await primary(page).isEnabled());
    assert(await back(page).isEnabled());
    const queries = await requests(page, 'query');
    assert.equal(queries.length, scenario === 'unknown' ? 2 : 1);
    assert(queries.every(m => m.payload.token === 'bookshelf.preview.1'));
    assert.equal((await requests(page, 'close')).length, 0);
    await primary(page).click();
    await waitRequests(page, 'close', 1);
    assert.deepEqual(await commits(page),
        [['settle','bookrun_fixture','bookshelf.preview.1'],['play','repair-campus','bookshelf.fixture.next']]);
}

async function assertAck(page, index, revision, kind, accepted = true) {
    await page.waitForFunction(n => __bookQa.transitionAcks.length > n, index);
    const ack = await page.evaluate(n => __bookQa.transitionAcks[n], index);
    assert(ack.visible && ack.frame >= ack.transitionFrame + 2, 'ack before two painted frames: ' + JSON.stringify(ack));
    assert.equal(ack.accepted, accepted);
    assert.deepEqual(ack.payload, {type:'scene_transition_presented', requestId:'tr:2', revision, generation:4, kind});
}

async function returnFlow({page, url, scenario, shot}) {
    await open(page, url, scenario);
    const lee = ['trial-return','lee-failure','lee-retreat'].includes(scenario);
    const cf6 = scenario.startsWith('cf6');
    const type61 = scenario.includes('type61');
    const cta = lee ? page.getByRole('button', {name:'返回原角色', exact:true}) : primary(page);
    const record = inspector(page).locator('section.bs-records-box');
    const route = type61 ? 'remake:cf6-type61' : 'remake:cf6-historical';
    const label = lee ? '返回原角色' : cf6 ? '暂离，返回原角色' : '结束旅程，返回原角色';
    const outcome = scenario === 'lee-failure' ? '失利' : scenario === 'lee-retreat' ? '撤离' : '完成';
    await page.waitForFunction(() => __bookQa.responses.some(m => m.cmd === 'commit' && m.error === 'save_unavailable'));
    assert.match(await textOf(cta), new RegExp(label));
    assert(await cta.isEnabled());
    assert.deepEqual(await commits(page), [['return','fixture_a','bookshelf.preview.1']]);
    await assertNoClose(page);
    if (lee) {
        await assertLeeIsolation(page);
        assert.match(await textOf(page.locator('.lee-result-outcome')), new RegExp(outcome));
    } else {
        await activeTab(page, 'adventures');
        await assertGeometry(page);
        if (cf6) await selected(adventure(page, route));
        else {
            assert.match(await textOf(record.locator('.bs-run-reward')), /奖励确认中/);
            assert.doesNotMatch(await textOf(record), /\+45/);
        }
    }

    await cta.evaluate(n => { n.click(); n.click(); });
    await waitText(banner(page), /正在恢复原角色/);
    await assertNoClose(page);
    assert(await cta.isDisabled());
    assert.deepEqual(await commits(page),
        [['return','fixture_a','bookshelf.preview.1'],['return','fixture_a','bookshelf.preview.1']]);

    const fullRound = scenario === 'return';
    await page.evaluate(reject => {
        __bookQa.rejectNextAck = reject;
        __bookQa.transition();
        document.dispatchEvent(new Event('visibilitychange'));
        document.dispatchEvent(new Event('visibilitychange'));
    }, fullRound);
    await assertAck(page, 0, 2, 'covered', !fullRound);
    let revealsAt = 1;
    if (fullRound) {
        await afterFrames(page);
        assert.equal(await page.evaluate(() => __bookQa.transitionAcks.length), 1, 'visibility notifications must coalesce');
        await page.evaluate(() => __bookQa.transition());
        await assertAck(page, 1, 2, 'covered');
        revealsAt++;
        await waitRequests(page, 'query', 2);
        assert(await page.evaluate(() => __bookQa.responses.some(m => m.cmd === 'query' && m.error === 'disconnected')));
        assert.match(await textOf(record.locator('.bs-run-reward')), /奖励确认中/);
    }

    await page.evaluate(() => __bookQa.transition({phase:'error', revision:4}));
    await waitText(bannerAction(page), '重试返回');
    await page.evaluate(() => {
        __bookQa.complete({requestId:'tr:1', revision:4});
        const reveal = {phase:'reveal', revealAllowed:true};
        __bookQa.transition({...reveal, panelInstanceId:'bookshelf.stale.9', revision:999});
        __bookQa.transition({...reveal, generation:3, requestId:'tr:999', revision:999});
        __bookQa.transition({...reveal, requestId:'tr:1', revision:999});
        __bookQa.transition({...reveal, revision:3});
    });
    await afterFrames(page);
    assert(await bannerAction(page).isVisible());
    assert.equal(await page.evaluate(() => __bookQa.transitionAcks.length), revealsAt);
    await bannerAction(page).click();
    const actions = await requests(page, 'transitionAction');
    assert.deepEqual(actions.map(m => m.payload),
        [{type:'scene_transition_action', requestId:'tr:2', revision:4, generation:4, verb:'retry'}]);
    await page.evaluate(() => __bookQa.transition({phase:'reveal', revision:5, revealAllowed:false}));
    await afterFrames(page);
    assert.equal(await page.evaluate(() => __bookQa.transitionAcks.length), revealsAt);
    await page.evaluate(() => __bookQa.transition({phase:'reveal', revision:6, revealAllowed:true}));
    await assertAck(page, revealsAt, 6, 'revealed');
    await assertNoClose(page);

    await page.evaluate(() => {
        __bookQa.allowReturn = true;
        __bookQa.complete();
        __bookQa.transition({phase:'reveal', revision:6, revealAllowed:true});
    });
    await page.waitForFunction(() => __bookQa.responses.some(m => m.cmd === 'snapshot'
        && m.token === 'bookshelf.fixture.next' && m.success));
    await page.evaluate(() => __bookQa.transition({requestId:'tr:99', phase:'reveal', revision:1, revealAllowed:true}));
    await afterFrames(page);
    assert.equal(await page.evaluate(() => __bookQa.transitionAcks.length), revealsAt + 1);
    assert((await requests(page, 'query')).every(m => m.payload.token === 'bookshelf.preview.1'));
    assert.equal((await commits(page)).length, 2, 'return reconciliation must never replay commit');
    assert.equal((await requests(page, 'close')).length, 0);
    if (lee) {
        await assertLeeIsolation(page);
        assert.match(await textOf(page.locator('.lee-result-outcome')), new RegExp(outcome));
        assert.match(await textOf(page.locator('.lee-result-time')), /2:03\.45/);
        assert.match(await textOf(page.locator('.lee-result-save')), /已回到原角色/);
        const game = page.getByRole('button', {name:'返回游戏', exact:true});
        assert(await game.isEnabled());
        await assertGeometry(page, game);
        await shot(scenario);
        await game.click();
        await waitRequests(page, 'close', 1);
    } else {
        assert.match(await textOf(primary(page)), /进入重制版/);
        assert(await primary(page).isEnabled());
        await assertGeometry(page);
        if (cf6) {
            await selected(adventure(page, route));
            assert.match(await textOf(record.locator('.bs-record-summary')), type61 ? /8 次/ : /3 次/);
            assert.doesNotMatch(await textOf(record), /\+45/);
            await record.getByRole('button', {name:'读档局', exact:true}).click();
            assert.match(await textOf(inspector(page).getByRole('region', {name:'读档局战绩'})),
                type61 ? /4 次/ : /1 次/);
        } else {
            assert.match(await textOf(record.locator('.bs-run-reward')), /\+45 SP · 已入账/);
        }
    }
}

async function trial({page, url, shot}) {
    await open(page, url, 'trial');
    await assertLeeIsolation(page);
    assert.match(await textOf(page.locator('[data-trial-controls]')), /装备 → 技能/);
    const cta = page.getByRole('button', {name:'重走黑龙堂', exact:true});
    assert(await cta.isEnabled(), 'entry is independent of the ordinary story unlock');
    await assertGeometry(page, cta);
    await shot('trial');
    await cta.click();
    await waitRequests(page, 'close', 1);
    assert.deepEqual(await commits(page), [['play','lee-trial','bookshelf.preview.1']]);
}

async function runway({page, url, scenario}) {
    const type61 = scenario.includes('type61');
    await open(page, url, 'overview');
    await tabs(page, 'adventures').click();
    await adventure(page, type61 ? 'remake:cf6-type61' : 'remake:cf6-historical').click();
    assert.match(await textOf(inspector(page).locator('.bs-inspector-copy').first()), type61 ? /35级普通61装甲/ : /60 级 Andy/);
    assert.match(await textOf(inspector(page).locator('.bs-inspector-note')), type61 ? /不向原角色发放额外 SP/ : /不提供 SP 奖励/);
    await assertGeometry(page);
    await primary(page).click();
    await waitRequests(page, 'close', 1);
    assert.deepEqual(await commits(page), [['play',type61 ? 'cf6-sting.type61' : 'cf6-sting','bookshelf.preview.1']]);
}

async function holdRequest(page, pattern) {
    let received, release;
    const blocked = new Promise(resolve => { received = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    await page.route(pattern, async route => {
        received(route.request().url());
        await gate;
        // A reader or panel close can cancel the request while the fixture holds it.
        await route.continue().catch(error => {
            if (!/closed|interception|handled/i.test(error.message)) throw error;
        });
    }, {times:1});
    async function wait() {
        let timer;
        try {
            await Promise.race([blocked, new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error('Expected resource request ' + pattern)), 7000);
            })]);
        } finally {
            clearTimeout(timer);
        }
    }
    return {wait, release};
}

async function mediaRetirement({page, url}) {
    const held = await holdRequest(page, '**/assets/bookshelf/dust/02.svg');
    try {
        await open(page, url, 'overview');
        await primary(page).click();
        await page.locator('#bookshelf-page').waitFor();
        await held.wait();
        await keyEscape(page);
        await activeTab(page, 'books');
        await page.locator('[data-book="babylon"]').click();
        await primary(page).click();
        await page.locator('#bookshelf-page[src$="/babylon/01.svg"]').waitFor();
        held.release();
        await afterFrames(page);
        assert(await page.locator('#bookshelf-page[src$="/babylon/01.svg"]').isVisible());
        assert.equal(await page.locator('#bookshelf-page[src*="/dust/"]').count(), 0);
        assert.equal(await textOf(reader(page, 'current-page')), '1');
    } finally {
        held.release();
    }
}

async function lifecycles({page, url}) {
    await page.addInitScript(() => {
        const watch = window.__bookResources = {
            visibilitychange:new Set(), 'bookshelf-pm19-ready':new Set(), archiveObservers:new Set()
        };
        for (const surface of [window, document]) {
            const add = surface.addEventListener, remove = surface.removeEventListener;
            surface.addEventListener = function(type, listener, options) {
                watch[type]?.add(listener);
                return add.call(this, type, listener, options);
            };
            surface.removeEventListener = function(type, listener, options) {
                watch[type]?.delete(listener);
                return remove.call(this, type, listener, options);
            };
        }
        const NativeObserver = window.IntersectionObserver;
        window.IntersectionObserver = class extends NativeObserver {
            constructor(callback, options) {
                super(callback, options);
                this.archiveList = options?.root?.id === 'bs-archive-list';
            }
            observe(node) { if (this.archiveList) watch.archiveObservers.add(this); super.observe(node); }
            disconnect() { watch.archiveObservers.delete(this); super.disconnect(); }
        };
    });
    const catalog = await holdRequest(page, '**/assets/bookshelf/catalog.json');
    const pm19 = await holdRequest(page, '**/assets/pm19/seed-bank.json');
    try {
        await open(page, url, 'overview', '&defer=1');
        await catalog.wait();
        await pm19.wait();
        const oldInstance = await page.evaluate(() => {
            const old = __bookQa.instance;
            __bookQa.deferSnapshot = false;
            __bookQa.open('fallback');
            return old;
        });
        await page.waitForFunction(() => __bookQa.responses.some(m => m.cmd === 'snapshot' && m.panelInstanceId === __bookQa.instance));
        await page.waitForFunction(() => BookshelfRuntime.books.some(book => book.id === 'sail-twins'));
        await tabs(page, 'archives').click();
        const archive = slot(page, 'fixture_b');
        await archive.click();
        assert.equal(await textOf(inspector(page).locator('h2')), '速通档');
        await page.evaluate(old => {
            __bookQa.flushSnapshot();
            __bookQa.transition({panelInstanceId:old});
        }, oldInstance);
        catalog.release();
        pm19.release();
        await inspector(page).locator('#bs-detail-sig i').nth(18).waitFor();
        assert.equal(await textOf(inspector(page).locator('h2')), '速通档');
        assert.equal(await inspector(page).locator('.save-equip').count(), 0);

        for (let i = 0; i < 3; i++) {
            await page.evaluate(() => __bookQa.open('overview'));
            await page.waitForFunction(() => __bookQa.responses.some(m => m.cmd === 'snapshot' && m.panelInstanceId === __bookQa.instance));
            const tile = inspector(page).locator('.save-equip[data-item="双面斧"]');
            await tile.hover();
            await page.waitForFunction(() => PanelTooltip.debugState().pointerOwnerActive && PanelTooltip.isVisible()
                && document.querySelector('#panel-tooltip').textContent.includes('双面斧'));
            await tile.click();
            const {observers, ...mounted} = await page.evaluate(() => ({
                visibility:__bookResources.visibilitychange.size,
                pm19:__bookResources['bookshelf-pm19-ready'].size,
                observers:__bookResources.archiveObservers.size,
                transitions:__bookQa.subscriptions('bookshelf_transition'),
                completed:__bookQa.subscriptions('bookshelf_transition_complete'),
                scopes:PanelTooltip.debugState().activeScopeCount
            }));
            assert(observers <= 1);
            assert.deepEqual(mounted, {visibility:1, pm19:1, transitions:1, completed:1, scopes:1});
            await tabs(page, 'books').click();
            assert.equal(await page.evaluate(() => __bookResources.archiveObservers.size), 0);
            await tabs(page, 'archives').click();
            await tile.hover();
            await keyEscape(page);
            await page.locator('.bookshelf-panel').waitFor({state:'hidden'});
            assert(await page.evaluate(() => __bookResources.visibilitychange.size === 0
                && __bookResources['bookshelf-pm19-ready'].size === 0 && __bookResources.archiveObservers.size === 0
                && __bookQa.subscriptions('bookshelf_transition') === 0 && __bookQa.subscriptions('bookshelf_transition_complete') === 0
                && PanelTooltip.debugState().activeScopeCount === 0 && PanelTooltip.debugState().bindingCount === 0
                && !PanelTooltip.debugState().pinned));
        }
        assert.equal(await page.evaluate(() => __bookQa.transitionAcks.length), 0);
        assert.deepEqual(await commits(page), []);
    } finally {
        catalog.release();
        pm19.release();
    }
}

const cases = [
    ['default-and-memory', defaultAndMemory], ['deep-links', deepLinks], ['checkpoints', checkpoints],
    ['originals', originals], ['archives', archives], ['old-host', oldHost], ['reading', reading],
    ['media-retirement', mediaRetirement], ['lifecycles', lifecycles],
    ...['settle','unknown','readfail','save_pending'].map(scenario => [scenario, recoverWrite]),
    ...['return','cf6-return','cf6-type61-return','trial-return','lee-failure','lee-retreat'].map(scenario => [scenario, returnFlow]),
    ['trial', trial], ['cf6-play-historical', runway], ['cf6-play-type61', runway]
];

async function runCase(browser, url, out, width, height, [scenario, test]) {
    const resolution = width + 'x' + height;
    const context = await browser.newContext({viewport:{width,height}, reducedMotion:'reduce', serviceWorkers:'block'});
    const pageErrors = [], consoleErrors = [];
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    page.on('pageerror', error => pageErrors.push(error.message));
    page.on('console', message => {
        if (message.type() === 'error') consoleErrors.push({text:message.text(), url:message.location().url});
    });
    await context.route('**/*', route => {
        const address = new URL(route.request().url());
        if (address.origin === originalOrigin) {
            return route.fulfill({contentType:'text/html; charset=utf-8', body:'<!doctype html><p>隔离播放器夹具</p>'});
        }
        if (address.origin === 'https://cfn-fonts.local' && route.request().resourceType() === 'font') {
            const headers = {'Access-Control-Allow-Origin':'*'};
            const font = path.join(root, 'fonts', 'permanent', 'runtime', path.basename(address.pathname));
            return fs.existsSync(font) ? route.fulfill({path:font, headers}) : route.fulfill({status:204, headers});
        }
        if (address.origin === new URL(url).origin) return route.continue();
        return route.abort();
    });
    const result = {scenario, resolution, passed:false, pageErrors, consoleErrors};
    try {
        const shot = name => page.screenshot({path:path.join(out, name + '-' + resolution + '.png')});
        result.detail = await test({page, url, scenario, shot});
        await afterFrames(page);
        assert.deepEqual(pageErrors, [], 'uncaught browser errors');
        assert.deepEqual(consoleErrors, [], 'unexpected console errors');
        result.passed = true;
    } catch (error) {
        result.error = error.stack || String(error);
        console.error('FAIL ' + scenario + ' ' + resolution + '\n' + result.error);
        if (pageErrors.length || consoleErrors.length) console.error(JSON.stringify({pageErrors, consoleErrors}));
        await page.screenshot({path:path.join(out, 'failure-' + scenario + '-' + resolution + '.png'), timeout:1500}).catch(() => {});
    } finally {
        await context.close();
    }
    return result;
}

async function main() {
    const args = process.argv.slice(2);
    const serveOnly = args.includes('--serve-only');
    const port = serveOnly ? Number(args.find(arg => arg.startsWith('--port='))?.slice(7) ?? 8765) : 0;
    const server = await startServer(port);
    const url = 'http://127.0.0.1:' + server.address().port + fixturePath;
    if (serveOnly) {
        console.log('Bookshelf fixture server ' + url + '?scenario=overview&trace=1');
        return;
    }

    let browser, temp;
    try {
        const out = makeOutputDir(args.find(arg => arg.startsWith('--shot-dir='))?.slice(11) ?? 'tmp/bookshelf-flow-ui');
        temp = fs.mkdtempSync(path.join(out, 'browser-'));
        process.env.TEMP = process.env.TMP = process.env.TMPDIR = temp;
        const localApp = path.join(temp, 'local');
        const roamingApp = path.join(temp, 'roaming');
        fs.mkdirSync(localApp);
        fs.mkdirSync(roamingApp);
        const {chromium} = require(process.env.CF7_PLAYWRIGHT_MODULE || path.join(root, 'launcher/perf/node_modules/playwright'));
        browser = await chromium.launch({channel:'msedge', headless:true,
            env:{...process.env, LOCALAPPDATA:localApp, APPDATA:roamingApp},
            args:['--disable-crash-reporter', '--disable-crashpad', '--crash-dumps-dir=' + temp]});
        const results = [];
        for (const [width, height] of viewports) {
            for (const test of cases) results.push(await runCase(browser, url, out, width, height, test));
        }
        const summary = {
            total:results.length,
            passed:results.filter(row => row.passed).length,
            failed:results.filter(row => !row.passed).length,
            pageErrors:results.reduce((sum, row) => sum + row.pageErrors.length, 0),
            consoleErrors:results.reduce((sum, row) => sum + row.consoleErrors.length, 0)
        };
        const report = path.join(out, 'report.json');
        fs.writeFileSync(report, JSON.stringify({summary, results}, null, 2) + '\n');
        console.log(JSON.stringify({summary, report}));
        if (summary.failed) process.exitCode = 1;
    } finally {
        if (browser) await browser.close();
        await new Promise(resolve => server.close(resolve));
        if (temp && within(root, fs.realpathSync(temp))) fs.rmSync(temp, {recursive:true, force:true});
    }
}

main().catch(error => {
    console.error(error.stack || error);
    process.exitCode = 1;
});
