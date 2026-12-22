'use strict';
// Production DOM + real assets in Edge. The Host history and the selected stage are fixtures.
const fs = require('fs'), path = require('path'), assert = require('assert/strict');
const {startServer} = require('./lib/stage-select-dev-server');
const root = path.resolve(__dirname, '..');
const {chromium} = require(path.join(root, 'launcher/perf/node_modules/playwright'));
const out = path.join(root, 'tmp/story-humanoid-portraits');
const manifest = require('../launcher/web/assets/settlement-portraits/manifest.json');
const profileIds = [271, 282, 295, 308, 391];

async function main() {
    fs.mkdirSync(out, {recursive:true});
    const {server, origin} = await startServer(path.join(root, 'launcher/web'));
    const browser = await chromium.launch({executablePath:path.join(process.env['ProgramFiles(x86)'],
        'Microsoft/Edge/Application/msedge.exe'), headless:true});
    const page = await browser.newPage({viewport:{width:1024,height:576}});
    page.setDefaultTimeout(12000);
    const report = {errors:[], stages:[], roster:[]};
    page.on('pageerror', e => report.errors.push(e.message));
    await page.route('https://cfn-fonts.local/**', r => r.fulfill({status:204,body:''}));
    try {
        await page.goto(origin + '/modules/stage-select/dev/harness.html?viewport=1024x576&fixture=allUnlocked');
        await page.evaluate(() => {
            document.body.classList.add('stage-select-qa');
            document.querySelector('#debug-log')?.remove();
            document.querySelector('#qa-panel')?.remove();
            StageSelectHarnessHost.open({mode:'runtime',frameLabel:'基地门口'});
        });
        await page.waitForFunction(() => StageSelectDiorama.stats().state === 'ready');
        const stageRows = await page.evaluate(() => Object.entries(StageSelectIntelData.stages)
            .flatMap(([stage, info]) => info.enemies.filter(e => e.actor).map(e => ({stage, ...e}))));
        assert.equal(stageRows.length, 36);
        assert.equal(new Set(stageRows.map(row => row.stage)).size, 12);
        assert.equal(new Set(stageRows.map(row => row.unitKey)).size, 24);
        assert.equal(new Set(stageRows.map(row => row.stage + '|' + row.unitKey)).size, stageRows.length);
        assert.equal(stageRows.filter(row => row.stage === '密林深处').length, 4);
        assert.equal(new Set(stageRows.filter(row => row.stage === '密林深处').map(r => r.name)).size,4);
        assert.deepEqual(stageRows.filter(row => row.stage === '挑战BPK_电子战推演').map(r => r.name).sort(), ['Boy','King','Pig']);
        // One real focus drawer, with a combined fixture so that even the last token requires scrolling.
        await page.evaluate(rows => {
            const current = StageSelectCore.state._runtimeSnapshot || {};
            const stageDetails = Object.assign({}, current.stageDetails, {'地铁站':{
                stageType:'无限过图', detail:'图鉴检查', clearHistory:{cleared:true,difficulties:['地狱']}
            }});
            StageSelectIntelData.stages['地铁站'] = {rewards:[], enemies:rows};
            StageSelectPanel._debugApplySnapshot(Object.assign({}, current, {stageDetails}));
        }, stageRows);
        await page.waitForFunction(() => StageSelectViewModel.getStageState('地铁站').unlocked);
        await page.locator('.stage-select-stage-button[data-stage-id="stage_0_9"] > .stage-select-stage-name').dblclick();
        await page.getByRole('tab',{name:'情报',exact:true}).click();
        await page.waitForFunction(n => {
            const tiles = Array.from(document.querySelectorAll('.stage-focus-enemy'));
            return tiles.length === n && tiles.every(el => el.dataset.mercPortraitState === 'ready'
                && el.querySelector('img').naturalWidth > 0);
        }, stageRows.length, {timeout:45000});
        report.stages = await page.locator('.stage-focus-enemy').evaluateAll(nodes => nodes.map(n => {
            const img = n.querySelector('img'), r = img.getBoundingClientRect();
            return {key:n.dataset.unitKey, name:n.getAttribute('aria-label'), ref:n.dataset.portraitRef,
                source:n.dataset.mercPortraitSource, src:img.src.slice(0,112), width:r.width, height:r.height};
        }));
        for (const [i, tile] of report.stages.entries()) {
            assert.equal(tile.key, stageRows[i].unitKey);
            assert.equal(tile.name, stageRows[i].name);
            assert(tile.width > 30 && tile.height > 30, JSON.stringify(tile));
            const profile = manifest.entries[tile.ref];
            if (profile) assert(tile.src.endsWith(profile.url));
            else assert(tile.src.startsWith('data:image/png'));
        }
        await page.locator('.stage-focus-enemy').last().focus();
        await page.keyboard.press('Shift+Tab');
        await page.screenshot({path:path.join(out,'intel-grid.png')});
        await page.goto(origin + '/modules/arena/dev/harness.html');
        await page.locator('.arena-mode-tab[data-mode="custom"]').click();
        await page.locator('.arena-custom-side-red .arena-custom-side-edit').click();
        await page.locator('[data-custom-unit-filter="all"]').click();
        const search = page.locator('#arena-custom-unit-search');
        for (const id of [...profileIds,303,305,349]) {
            await search.fill(String(id));
            const tile = page.locator('#arena-custom-editor-view [data-arena-unit-id="' + id + '"]').last();
            await tile.scrollIntoViewIfNeeded();
            await page.waitForFunction(id => {
                const el = Array.from(document.querySelectorAll('#arena-custom-editor-view [data-arena-unit-id="' + id + '"]')).pop();
                return el && el.dataset.mercPortraitState === 'ready' && el.querySelector('img').naturalWidth > 0;
            },id);
            const actual = await tile.evaluate(el => ({id:Number(el.dataset.arenaUnitId), kind:el.dataset.arenaPortraitKind,
                ref:el.dataset.arenaPortraitRef, source:el.dataset.mercPortraitSource,
                src:el.querySelector('img').src.slice(0,112)}));
            assert.equal(actual.source, profileIds.includes(id) ? 'profile' : 'dressup');
            if (actual.source === 'profile') assert(actual.src.endsWith(manifest.entries[actual.ref].url));
            report.roster.push(actual);
            if (id === 271 || id === 295 || id === 303) await page.screenshot({path:path.join(out,'arena-' + id + '.png')});
        }
        const checks = await page.evaluate(async () => {
            const units = ArenaUnitCatalog.units.filter(u => u.spritename.startsWith('主角-'));
            return await Promise.all(units.map(async u => {
                const el = document.createElement('span'), img = new Image();
                document.body.appendChild(el);
                el.appendChild(img);
                const result = await MercPortraits.mount(el,img,u.portrait.actor,{unitSprite:u.spritename,variant:'card',size:112});
                if (result) await img.decode();
                const record = {id:u.id, source:el.dataset.mercPortraitSource, width:img.naturalWidth};
                el.remove();
                return record;
            }));
        });
        assert.equal(checks.length,83);
        assert.deepEqual(checks.filter(r => r.source === 'profile').map(r => r.id).sort((a,b) => a-b), profileIds);
        assert(checks.every(r => r.width > 0 && r.source !== 'fallback'));
        report.catalog = checks;
        assert.deepEqual(report.errors, []);
        report.pass = true;
        console.log('PASS 36 stage tiles, 8 arena editor searches, 83 humanoids including 5 standing profiles');
    } finally {
        if (!report.pass) await page.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});
        fs.writeFileSync(path.join(out,'report.json'), JSON.stringify(report,null,2));
        await browser.close();
        server.close();
    }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
