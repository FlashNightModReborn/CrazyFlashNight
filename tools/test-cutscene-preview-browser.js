'use strict';
const path=require('node:path'), fs=require('node:fs'), assert=require('node:assert/strict');
const host=require('./stage-motion/browser-test-host.cjs'), repo=path.resolve(__dirname,'..'), web=path.join(repo,'launcher/web');
(async()=>{
    const browser=await host.launch();
    try {
        const page=await browser.newPage({viewport:{width:1024,height:576}}), errors=[];
        page.on('pageerror',error=>errors.push(error.message));
        await page.route('**/*',async route=>{
            const url=new URL(route.request().url()), name=decodeURIComponent(url.pathname);
            if(url.host==='overlay.local') {
                if(name==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/css/panels.css">'+
                    '<div id="panel-container" style="display:none"><div id="panel-backdrop"></div><div id="panel-content"></div></div>'+
                    '<script>var handlers={},sent=[];var Bridge={on:(k,f)=>handlers[k]=f,send:m=>{sent.push(m);return true}};var Icons={load:f=>f()};</script>'+
                    '<script src="/modules/stage-swf.js"></script><script src="/modules/lazy-loader.js"></script><script src="/modules/panels.js"></script>'+
                    '<script src="/modules/panels-lazy-registry.js"></script><script>Panels.init();var realCreate=StageSwf.create;StageSwf.create=function(...args){window.lastReceive=args[3];return realCreate(...args);};</script>'});
                const file=path.resolve(web,'.'+name);
                if(file.startsWith(web+path.sep)&&fs.existsSync(file))return route.fulfill({path:file});
            }
            if(url.host==='cfn-assets.local' && /^\/(movies|_swf2es|_ruffle)\/[^/]+\.(swf|js|wasm|html)$/.test(name)) {
                const file=name.startsWith('/_swf2es/')?path.join(host.runtime,path.basename(name)):path.join(repo,'flashswf',name);
                if(fs.existsSync(file))return route.fulfill({path:file,headers:{'Access-Control-Allow-Origin':'*'}});
            }
            return route.fulfill({status:404});
        });
        await page.goto('https://overlay.local/');
        const open=n=>page.evaluate(n=>handlers.panel_cmd({cmd:'open',panel:'cutscene-test',initData:{panelInstanceId:'preview-'+n}}),n);
        await open(1);
        await page.locator('#ct-list button').first().waitFor();
        assert.equal(await page.locator('#ct-list button').count(),32,'generated 17 + Ruffle-only 15');
        await page.getByRole('button',{name:'movie_gk_15_5',exact:true}).click();
        await page.waitForFunction(()=>document.querySelector('#ct-status').textContent.includes('首帧'),null,{timeout:20000});
        assert.equal(await page.locator('#ct-stage iframe').count(),1);
        await page.locator('#ct-pause').click();
        await page.waitForTimeout(300);
        const paused=await page.locator('#ct-status').textContent();
        await page.waitForTimeout(500);
        assert.equal(await page.locator('#ct-status').textContent(),paused);
        await page.locator('#ct-step').click();
        await page.waitForFunction(previous=>document.querySelector('#ct-status').textContent!==previous,paused,{timeout:10000});
        const stepped=await page.locator('#ct-status').textContent();
        await page.waitForTimeout(300);assert.equal(await page.locator('#ct-status').textContent(),stepped);
        await page.locator('#ct-pause').click();
        await page.waitForFunction(()=>document.querySelector('#ct-status').textContent.includes('自然结束'),null,{timeout:90000});
        assert.equal(await page.locator('#ct-stage iframe').count(),0);
        await page.getByRole('button',{name:'FakeStageClear',exact:true}).click();
        assert((await page.locator('#ct-status').textContent()).includes('未进入 swf2es 准入表'));
        assert.equal(await page.locator('#ct-stage iframe').count(),0);
        await page.locator('#ct-backend').selectOption('ruffle');
        await page.getByRole('button',{name:'故障转场',exact:true}).click();
        await page.waitForFunction(()=>document.querySelector('#ct-status').textContent.includes('Ruffle 已加载'),null,{timeout:30000});
        await page.locator('#ct-pause').click();assert.equal(await page.locator('#ct-pause').textContent(),'继续');
        await page.locator('#ct-backend').selectOption('swf2es');
        assert.equal(await page.locator('#ct-stage').evaluate(el=>el.childElementCount),0,await page.locator('#ct-stage').innerHTML());
        await page.getByRole('button',{name:'movie_gk_15_5',exact:true}).click();
        await page.waitForFunction(()=>document.querySelector('#ct-status').textContent.includes('首帧'),null,{timeout:20000});
        await page.evaluate(()=>{window.oldReceive=lastReceive;handlers.panel_cmd({cmd:'force_close',panel:'cutscene-test',panelInstanceId:'preview-1',reason:'qualification'});});
        assert.equal(await page.locator('#ct-stage iframe').count(),0);
        await open(2);
        await page.locator('#ct-list button').first().waitFor();
        const before=await page.locator('#ct-status').textContent();
        await page.evaluate(()=>oldReceive({event:'failed',error:'late previous session'}));
        assert.equal(await page.locator('#ct-status').textContent(),before);
        await page.locator('#ct-close').click();
        assert.equal(await page.evaluate(()=>Panels.getActive()),null);
        assert(!await page.evaluate(()=>sent.some(m=>m.type==='stageMotion'||m.cmd==='commit'||m.cmd==='settle')));
        assert.deepEqual(errors,[]);
        console.log('PASS real cutscene preview: generated 17/32 list, production swf2es, pause/step/end, Ruffle comparison, unauthorized movie, close/late callback, zero gameplay writes');
    } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
