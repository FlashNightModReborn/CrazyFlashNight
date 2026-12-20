'use strict';

// Exercise production hit testing with real decoded source images. Repeat using only
// the shipping masks and compare EVERY logical pixel, including overlaps and holes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const web = path.join(root, 'launcher/web');
const {chromium} = require(path.join(root, 'launcher/perf/node_modules/playwright'));
const {startServer, stopServer} = require(path.join(root, 'launcher/perf/lib/server'));
const definition = JSON.parse(fs.readFileSync(path.join(root, 'data/map/map_definition.json'), 'utf8'));

async function main() {
    const server = await startServer(web);
    let browser;
    try {
        browser = await chromium.launch({headless:true, args:['--disable-gpu']});
        const page = await browser.newPage();
        await page.goto('http://127.0.0.1:' + server.port + '/modules/map-panel.js');
        await page.evaluate(def => {
            window.MapDefinitionData = def;
            const base = document.createElement('base');
            base.href = location.origin + '/';
            document.head.append(base);
        }, definition);
        for (const file of ['modules/map-panel-data.js','modules/map/map-hittest-engine.js']) {
            await page.addScriptTag({url:'/' + file});
        }
        const result = await page.evaluate(async () => {
            const engine = MapHittestEngine, data = MapPanelData;
            const check = (value, msg) => { if (!value) throw Error(msg); };
            const first = MapDefinitionData.pages.base.sceneVisuals[0];
            const lookup = () => data.getPreparedImage(first.assetUrl, first.rect);
            check(!lookup(), 'unexpected initial cache');
            await data.prepareRenderAssets();
            check(lookup(), 'manifest did not load');
            check(!data.getPreparedImage(first.assetUrl, {...first.rect,w:first.rect.w+1}), 'wrong geometry');
            const def = structuredClone(MapDefinitionData);
            def.assets[first.assetUrl].sha256 = '0'.repeat(64);
            const stale = data.create(def);
            await stale.prepareRenderAssets();
            check(!stale.getPreparedVisual(first.assetUrl, first.rect), 'stale digest');
            window.MapAuthoringPreview = true;
            const author = data.create(MapDefinitionData);
            await author.prepareRenderAssets();
            check(!author.getPreparedVisual(first.assetUrl, first.rect), 'author preview must read live source');
            delete window.MapAuthoringPreview;
            const manifest = await (await fetch('/generated/map-render/index.json')).json();
            for (const sheet of manifest.atlases) {
                const {scale, filter, file} = sheet;
                check(data.getPreparedAtlas(scale, filter)?.file === file, file);
                check(!data.getPreparedAtlas(scale + 0.0001, filter), 'inexact zoom');
                check(!data.getPreparedAtlas(scale, 'invalid'), 'wrong recipe');
            }
            let count = 0, pixels = 0;
            for (const id of data.getPageOrder()) {
                const p = data.getPage(id);
                for (const f of p.filters) {
                    const visuals = data.getVisibleSceneVisuals(id, f.id);
                    if (!visuals.length) continue;
                    const base = {width:p.width, height:p.height, sceneVisuals:visuals};
                    const key = id + ':' + f.id, raw = key + ':raw';
                    const cached = data.getPreparedVisual;
                    data.getPreparedVisual = () => null;
                    await engine.ensurePage({...base,id:raw});
                    data.getPreparedVisual = cached;
                    await engine.ensurePage({...base,id:key}, () => { throw Error('unexpected source load'); });
                    const debug = engine.debugState();
                    check(!debug.lastError && debug.lruOrder.length === 2, debug.lastError || 'LRU');
                    check(debug.pages[raw].packedMasks === 0 && debug.pages[key].packedMasks === visuals.length, key);
                    check(debug.pages[key].indexBytes === p.width*p.height, 'byte budget');
                    for (let y=0; y<p.height; y++) for (let x=0; x<p.width; x++) {
                        const a = engine.query(raw,x,y), b = engine.query(key,x,y);
                        if (a?.visualId !== b?.visualId) throw Error(key+' @ '+x+','+y);
                    }
                    check(!engine.query(key,-1,3) && !engine.query(key,p.width,1), 'bounds');
                    engine.retire();
                    check(engine.isReady(key), 'lost ready geometry');
                    pixels += p.width*p.height;
                    count++;
                }
            }
            const pending = engine.ensurePage({id:'retired',sceneVisuals:[first]});
            engine.retire();
            await pending;
            check(!engine.isReady('retired'), 'closed panel resurrected a pending map');
            engine.discardAll();
            check(!engine.debugState().lruOrder.length, 'reset');
            return {count,pixels,atlases:manifest.atlases.length};
        });
        assert(result.pixels > 0 && result.count >= definition.pageOrder.length);
        console.log('PASS source vs prepared masks', result);
    } finally {
        if (browser) await browser.close();
        await stopServer(server);
    }
}
main().catch(e=>{console.error(e); process.exitCode=1;});
