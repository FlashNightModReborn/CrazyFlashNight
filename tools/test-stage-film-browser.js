'use strict';

// Headless Edge, real AS3 SWF and production panel lifecycle. Only the Host bridge is simulated.
const path = require('path');
const fs = require('fs');
const assert = require('node:assert/strict');
const repo = path.resolve(__dirname, '..');
const browserHost = require('./stage-motion/browser-test-host.cjs');
const root = path.join(repo,'launcher/web');
const xml = fs.readFileSync(path.join(repo,'data/stages/基地房顶/军阀前线基地.xml'),'utf8');
assert.match(xml, /<EventName>Pickup<\/EventName>\s*<Parameter>资料<\/Parameter>\s*<Animation>\s*(?:<!--[^>]*-->\s*)?<Film>frontline-record<\/Film>\s*<\/Animation>/);
assert.doesNotMatch(xml,/前线基地过场动画(?:_AS3)?\.swf|资料-暂时屏蔽/);
const pageHtml = `<!doctype html><meta charset="UTF-8"><link rel="stylesheet" href="css/panels.css">
<div id="panel-container" style="display:none"><div id="panel-backdrop"></div><div id="panel-content"></div></div>
<script>
const handlers={}, sent=[];
var Bridge={on:(k,fn)=>{ handlers[k]=fn },send:m=>{ sent.push(m); return true }};
var Icons={load:cb=>cb()};
</script><script src="modules/stage-swf.js"></script><script src="modules/lazy-loader.js"></script><script src="modules/panels.js"></script>
<script src="modules/panels-lazy-registry.js"></script><script>Panels.init()</script>`;
(async () => {
    const {readSwf}=await import('./stage-motion/node_modules/@swf2es/format/dist/index.js');
    const movie=readSwf(fs.readFileSync(path.join(repo,'flashswf/movies/前线基地过场动画_AS3.swf')));
    assert.equal(movie.frameCount,674);
    assert.equal(movie.frameRate,30);
    assert(movie.tags.some(t=>t.code===82)); // AVM2 DoABC
    assert.equal(movie.tags.filter(t=>t.code===19).length,674);
    assert(!movie.tags.some(t=>t.code===60 || t.code===61)); // no embedded video
    const browser=await browserHost.launch();
    try {
        const page=await browser.newPage({viewport:{width:1024,height:576}});
        let fail=false;
        await page.addInitScript(()=>{
            const start=AudioBufferSourceNode.prototype.start;
            window.audioTrace=[];
            window.gainTrace=[];
            const descriptor=Object.getOwnPropertyDescriptor(AudioParam.prototype,'value');
            Object.defineProperty(AudioParam.prototype,'value',{...descriptor,set(value) {
                window.gainTrace.push(value);return descriptor.set.call(this,value);
            }});
            AudioBufferSourceNode.prototype.start=function(...args) {
                const data=this.buffer?.getChannelData(0);
                let peak=0;
                if (data) for(let i=0;i<data.length;i+=257) peak=Math.max(peak,Math.abs(data[i]));
                window.audioTrace.push([this.context.state,this.buffer?.duration,peak]);
                return start.apply(this,args);
            };
        });
        const errors=[];
        page.on('console', m=>{ if (/warning|error/.test(m.type())) console.log(m.text().slice(0,200)); });
        page.on('pageerror',e=>errors.push(e.message));
        await page.route('**/*',async route=>{
            const u=new URL(route.request().url());
            const name=decodeURIComponent(u.pathname);
            if(u.host==='cfn-assets.local' && (name==='/movies/前线基地过场动画_AS3.swf' || /^\/_swf2es\/(runner\.(js|html)|codegen\.wasm)$/.test(name))) {
                const headers={'Access-Control-Allow-Origin':'*'};
                if(fail && name.endsWith('.swf')) return route.fulfill({status:404,headers});
                return route.fulfill({path:name.startsWith('/_swf2es/') ? path.join(browserHost.runtime,path.basename(name)) : path.join(repo,'flashswf',name),headers});
            }
            if(u.host!=='overlay.local')return route.abort();
            if(name==='/')return route.fulfill({contentType:'text/html',body:pageHtml});
            const file=path.resolve(root,'.'+name);
            if(!file.startsWith(root+path.sep)||!fs.existsSync(file))return route.fulfill({status:404});
            return route.fulfill({path:file});
        });
        await page.goto('https://overlay.local/');
        // Keep a reference to the callback from the real first session. Deliver
        // late packets after the actual iframe has been torn down and replaced.
        await page.evaluate(()=>{
            const create=StageSwf.create;
            StageSwf.create=function(...args) {
                window.firstReceive=args[3];
                StageSwf.create=create;
                return create(...args);
            };
        });
        const request=n=>page.evaluate(n=>handlers.panel_cmd({cmd:'open',panel:'stage-film',initData:{
            v:1,film:'frontline-record',panelInstanceId:'p'+n,presentationId:'film:'+n,sceneId:'ni.scene.1.1',keyCode:70,volume:31}}),n);
        const open=async n=>{
            await request(n);
            await page.waitForFunction(n=>sent.some(x=>x.panelInstanceId==='p'+n),n,{timeout:15000});
        };
        const close=(n,force=false)=>page.evaluate(({n,force})=>handlers.panel_cmd({cmd:force?'force_close':'close',
            panel:'stage-film',panelInstanceId:'p'+n,reason:'test'}),{n,force});
        const reasons=n=>page.evaluate(n=>sent.filter(x=>x.panelInstanceId==='p'+n).map(x=>x.reason),n);
        await open(1);
        assert.deepEqual(await reasons(1),['presented']);
        for(const [width,height] of [[1024,576],[640,360],[1280,800]]) {
            await page.setViewportSize({width,height});
            assert.deepEqual(await page.locator('iframe').boundingBox(),{x:0,y:0,width,height});
            const box=await page.locator('.stage-film-skip').boundingBox();
            assert(box.x>0 && box.x+box.width<=width && box.y>0 && box.y+box.height<=height);
        }
        assert.deepEqual(await page.evaluate(()=>{let v=document.querySelector('iframe');return [v.inert,v.tabIndex,v.sandbox.value];}),[true,-1,'allow-scripts']);
        await page.evaluate(()=>{ window.prevPlayer=document.querySelector('iframe');
            document.dispatchEvent(new KeyboardEvent('keydown',{keyCode:70,repeat:true,bubbles:true})); });
        await page.keyboard.press('e');
        assert.deepEqual(await reasons(1),['presented']);
        await page.keyboard.press('f');
        assert.deepEqual(await reasons(1),['presented','skip']);
        assert(await page.evaluate(()=>!prevPlayer.isConnected));
        await close(1);
        await open(2);
        await close(1,true);
        await page.evaluate(()=>{
            prevPlayer.dispatchEvent(new Event('load'));
            firstReceive({event:'failed',error:'cancelled previous instance'});
            firstReceive({event:'ended',frame:674});
        });
        assert.deepEqual(await reasons(1),['presented','skip']);
        assert.deepEqual(await reasons(2),['presented']);
        assert.equal(await page.locator('iframe').count(),1);
        await page.evaluate(()=>handlers.panel_esc({reason:'escape'}));
        assert.deepEqual(await reasons(2),['presented','skip']);
        await close(2);
        await open(3);
        await page.locator('.stage-film-skip').click();
        assert.deepEqual(await reasons(3),['presented','skip']);
        await close(3);
        fail=true;
        await open(4);
        assert.deepEqual(await reasons(4),['failed']);
        await close(4);
        fail=false;
        await open(5);
        await close(5,true);
        assert.equal(await page.locator('iframe').count(),0);
        await open(6);
        const child=page.frames().find(f=>f.url().endsWith('/_swf2es/runner.html'));
        await child.waitForFunction(()=>audioTrace.length>0,null,{timeout:5500});
        const sound=await child.evaluate(()=>audioTrace);
        console.log('AVM2 MP3',sound.slice(0,2));
        assert(sound.some(([state,duration,peak])=>state==='running' && duration>20 && peak>0.01));
        const gains=await child.evaluate(()=>gainTrace);
        assert(gains.filter(value=>Math.abs(value-0.31)<0.00001).length>=2,'master gain must reach both audio channels');
        const first=await page.screenshot();
        await page.waitForTimeout(1800);
        const second=await page.screenshot();
        assert(first.length>10000 && second.length>10000 && !first.equals(second));
        await page.waitForFunction(()=>sent.some(m=>m.panelInstanceId==='p6' && m.reason==='ended'),null,{timeout:35000});
        assert.deepEqual(await reasons(6),['presented','ended']);
        await close(6);
        assert.equal(await page.evaluate(()=>Panels.getActive()),null);
        await open(7);
        await page.keyboard.press('Enter');
        assert.deepEqual(await reasons(7),['presented','skip']);
        await close(7);
        // Lose the child while the session is still alive.
        await open(8);
        await page.locator('iframe').evaluate(v=>v.remove());
        await page.waitForFunction(()=>sent.some(m=>m.panelInstanceId==='p8' && m.reason==='failed'),null,{timeout:10500});
        assert.deepEqual(await reasons(8),['presented','failed']);
        await close(8,true);
        assert.equal(await page.evaluate(()=>Panels.getActive()),null);
        assert.equal(await page.evaluate(()=>sent.some(m=>['commit','settle'].includes(m.cmd))),false);
        assert.deepEqual(errors,[]);
        console.log('PASS real AS3 SWF natural end, remap/repeat, ESC, click, stale callback, exact teardown, unavailable media, stalled clock, 3 viewports');
    } finally { await browser.close(); }
})().catch(err=>{ console.error(err);process.exitCode=1; });
