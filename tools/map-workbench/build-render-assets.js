'use strict';

// Optional map accelerators. The source of truth remains map_definition.json and the lossless
// scene images. Derive the same full-size unsharp result as the live worker, before scaling.
// A packed one-bit alpha mask preserves the original drawImage sampling and threshold.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const web = path.join(root, 'launcher/web');
const destination = path.join(web, 'generated/map-render');
const workerPath = 'modules/workers/sharpen-worker.js';
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const read = file => fs.readFileSync(path.join(web, file));
// Git keeps JS as LF, while developer checkouts can use CRLF. Only normalize text inputs.
const sourceText = file => read(file).toString('utf8').replace(/\r\n/g, '\n');
const amount = 0.45;
const threshold = 32;
// The base overview fits with horizontal padding. These are the CSS stage widths of
// common window sizes after frame borders. They select exact baked pixel sizes only.
// Other layouts/zooms keep their own scale and use the full-size source.
const profiles = [[1071,1],[1071,1.25],[1071,1.5],[1071,2],[1153,1],[1316,1.25],
    [1375,1],[1377,1],[1682,1],[1697,1.25],[1802,1.25]];
const recipe = 'contrast(1.05) saturate(0.721) brightness(0.580)';
const renderer = sourceText('modules/map-canvas-stage-renderer.js');
const bakeSource = renderer.slice(renderer.indexOf('    function getBaked('),renderer.indexOf('    function drawScenes('));
assert(bakeSource.includes('c.drawImage(image'));
const definition = JSON.parse(fs.readFileSync(path.join(root, 'data/map/map_definition.json'), 'utf8'));
const check = process.argv.includes('--check');
const write = process.argv.includes('--write');
if (check === write) throw Error('Specify --check or --write');
const manifest = {version: 1, amount, threshold, worker: digest(sourceText(workerPath)), assets: {}};
const rects = definition.pages.base.sceneVisuals.map(v=>v.rect);
const span = Math.max(...rects.map(r=>r.x+r.w))-Math.min(...rects.map(r=>r.x));
manifest.bakeSource = digest(bakeSource);
const recipes = [
    {name:'base', filter:recipe, sizes:profiles},
    {name:'base-layers', filter:'contrast(1.05) saturate(0.824) brightness(0.740)',
        sizes:profiles.filter(([w,d])=>w*d<=1700)},
    {name:'base-clear', filter:'contrast(1.05) saturate(1.030) brightness(1.000)',
        sizes:profiles.filter(([w,d])=>w===1071 && d<=1.5)}
];
manifest.atlases = recipes.flatMap(({name,filter,sizes})=>sizes.map(([width,dpr]) => {
    const scale = (width-2*Math.min(54,width*.04))*dpr/span;
    const tiles = {};
    // Deterministic shelf packing with a transparent gutter between sprites.
    let x=0,y=0,line=0;
    const dimensions = definition.pages.base.sceneVisuals.map(v=>({
        url:v.assetUrl, w:Math.round(v.rect.w*scale)+68, h:Math.round(v.rect.h*scale)+68
    })).sort((a,b)=>b.h-a.h);
    for(const box of dimensions) {
        if(x+box.w>2048){x=0;y+=line+2;line=0;}
        tiles[box.url]=[x,y,box.w,box.h];
        x+=box.w+2;line=Math.max(line,box.h);
    }
    return {scale,filter,width:2048,height:y+line,tiles,file:name+'-'+width+'-'+Math.round(dpr*100)+'.webp'};
}));
const inputs = [];
for (const id of definition.pageOrder) {
    for (const v of definition.pages[id].sceneVisuals) {
        const url = v.assetUrl;
        assert(/^assets\/map\/[a-z0-9/_-]+\.webp$/i.test(url), url);
        const hash = digest(read(url));
        assert.equal(hash, definition.assets[url].sha256.toLowerCase(), url);
        const w = Math.ceil(v.rect.w), h = Math.ceil(v.rect.h);
        const key = url + '|' + w + 'x' + h;
        if (manifest.assets[key]) continue;
        manifest.assets[key] = {sha256: hash};
        inputs.push({key, url, w, h, bake: id === 'base'});
    }
}
async function main() {
    const index = path.join(destination, 'index.json');
    const previous = fs.existsSync(index) ? JSON.parse(fs.readFileSync(index, 'utf8')) : null;
    const expected = new Set(['index.json']);
    let bytes = 0;
    if (check) {
        assert(previous, 'missing index.json');
        for (const item of inputs) {
            const row = previous.assets[item.key];
            assert(row, item.key);
            const mask = Buffer.from(row.mask, 'base64');
            assert.equal(mask.length, Math.ceil(item.w * item.h / 8));
            Object.assign(manifest.assets[item.key], {mask: mask.toString('base64'), maskHash: digest(mask)});
            if (item.bake) {
                const file = path.basename(item.url);
                const img = fs.readFileSync(path.join(destination, file));
                Object.assign(manifest.assets[item.key], {file, imageHash: digest(img)});
                bytes += img.length;
                expected.add(file);
            }
        }
        for (const atlas of manifest.atlases) {
            const data=fs.readFileSync(path.join(destination,atlas.file));
            atlas.hash=digest(data);bytes+=data.length;expected.add(atlas.file);
        }
        assert.deepEqual(manifest, previous, 'stale inputs or modified derived output');
        assert.deepEqual(fs.readdirSync(destination).sort(), [...expected].sort());
        assert(bytes < 20 * 1024 * 1024 && fs.statSync(index).size < 512 * 1024, 'render asset budget');
        console.log('verified masks=' + inputs.length + ' images=' + (expected.size - 1) + ' bytes=' + bytes);
        return;
    }
    const {chromium} = require(path.join(root, 'launcher/perf/node_modules/playwright'));
    const {startServer, stopServer} = require(path.join(root, 'launcher/perf/lib/server'));
    const tmpRoot = path.join(root, 'tmp', 'map-render');
    fs.mkdirSync(tmpRoot, {recursive: true});
    const scratch = fs.mkdtempSync(path.join(tmpRoot, 'render-'));
    const server = await startServer(web);
    let browser;
    try {
        browser = await chromium.launch({headless: true, args:['--disable-gpu']});
        const page = await browser.newPage();
        await page.goto('http://127.0.0.1:' + server.port + '/modules/map-panel.js');
        await page.addScriptTag({content:'var BAKED_PIXEL_BUDGET=12*1024*1024;' + bakeSource});
        await page.evaluate(p => { window.sharpen = new Worker(p); window.art={}; }, '/' + workerPath);
        for (const item of inputs) {
            const result = await page.evaluate(async ({item, amount, threshold}) => {
                const {w,h} = item;
                const blob = await (await fetch('/' + item.url)).blob();
                const img = new Image();
                img.src = URL.createObjectURL(blob);
                await img.decode();
                const c = new OffscreenCanvas(w,h).getContext('2d',{willReadFrequently:true});
                c.drawImage(img,0,0,w,h);
                URL.revokeObjectURL(img.src);
                const data = c.getImageData(0,0,w,h).data;
                const bits = new Uint8Array(Math.ceil(w*h/8));
                for (let i=0;i<w*h;i++) if(data[4*i+3]>threshold)bits[i>>3]|=1<<(i&7);
                const mask=btoa(Array.from(bits,b=>String.fromCharCode(b)).join(''));
                if (!item.bake) return {mask};
                const bitmap = await createImageBitmap(blob);
                const rendered = await new Promise((ok,fail)=>{
                    window.sharpen.onerror = e=>fail(Error(e.message));
                    window.sharpen.onmessage = e=>e.data.error ? fail(Error(e.data.error)) : ok(e.data.blob);
                    window.sharpen.postMessage({bitmap, key:item.key, amount},[bitmap]);
                });
                const sharp=new Image();
                sharp.src=URL.createObjectURL(rendered);
                await sharp.decode();
                window.art[item.url]=sharp;
                const png = await new Promise((ok,fail)=>{
                    const reader = new FileReader();
                    reader.onload = ()=>ok(reader.result.split(',')[1]);
                    reader.onerror = ()=>fail(reader.error);
                    reader.readAsDataURL(rendered);
                });
                return {mask, png};
            }, {item,amount,threshold});
            const row = manifest.assets[item.key];
            row.mask = result.mask;
            row.maskHash = digest(Buffer.from(result.mask,'base64'));
            if (result.png) {
                row.file = path.basename(item.url);
                expected.add(row.file);
                fs.writeFileSync(path.join(scratch,row.file.replace(/\.webp$/,'.png')),Buffer.from(result.png,'base64'));
            }
        }
        for(const atlas of manifest.atlases){
            const encoded=await page.evaluate(atlas=>{
                const target=document.createElement('canvas');
                target.width=atlas.width;target.height=atlas.height;
                const ctx=target.getContext('2d');
                const cache={bakedCache:{},bakedPixels:0,bakedLru:[]};
                for(const [url,[x,y,w,h]] of Object.entries(atlas.tiles)){
                    const shape=getBaked(cache,window.art[url],url,w-68,h-68,atlas.filter,
                        {color:'rgba(0,0,0,0.38)',blur:20,offsetY:12});
                    if(!shape || shape.canvas.width!==w || shape.canvas.height!==h) throw Error(url);
                    ctx.drawImage(shape.canvas,x,y);
                }
                return target.toDataURL().split(',')[1];
            },atlas);
            fs.writeFileSync(path.join(scratch,atlas.file.replace(/\.webp$/,'.png')),Buffer.from(encoded,'base64'));
        }
    } finally {
        if(browser)await browser.close();
        await stopServer(server);
    }
    execFileSync('python', ['-B','-X','utf8',path.join(root,'tools/convert-map-assets-webp.py'),'--tree',scratch,'--method','4'], {stdio:'inherit'});
    fs.mkdirSync(destination,{recursive:true});
    for(const row of Object.values(manifest.assets)) {
        if (!row.file) continue;
        const data=fs.readFileSync(path.join(scratch,row.file));
        row.imageHash=digest(data);
        fs.writeFileSync(path.join(destination,row.file),data);
    }
    for(const atlas of manifest.atlases){
        const data=fs.readFileSync(path.join(scratch,atlas.file));
        atlas.hash=digest(data);
        fs.writeFileSync(path.join(destination,atlas.file),data);
    }
    fs.writeFileSync(index,JSON.stringify(manifest,null,2)+'\n');
    console.log('Generated map render index. Verify with --check.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
