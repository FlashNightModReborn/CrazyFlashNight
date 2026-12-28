'use strict';
// Browser integration uses the actual opaque child, SWFs, WebGL, VM and
// transferable buffers. Only the .NET clock and shared memory are simulated.
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const repo = path.resolve(__dirname,'..');
const browserHost = require('./stage-motion/browser-test-host.cjs');
// Software GL plus per-pixel assertions can exceed the Edge harness wall time.
// This explicit harness-only budget does not change any Host/player deadline.
const testTimeout = Number(process.env.CFN_STAGE_TEST_TIMEOUT_MS || 30000);
assert(Number.isSafeInteger(testTimeout) && testTimeout>=30000 && testTimeout<=180000);
(async () => {
    // Match authored map numbers, including two unit-death hooks and the unpaused calls.
    const routes=[
        ['特殊/教学关卡',2,'movie_gk_1_1'],
        ['基地门口/第三集结点',2,'movie_gk_8_2'],
        ['基地门口/贫民窟',4,'movie_gk_9_4'],
        ['基地门口/地铁站',4,'movie_gk_11_4'],
        ['基地车库/摇滚公园',5,'movie_gk_15_5'],
        ['基地房顶/难民营地',1,'movie_gk_17_1'],
        ['基地房顶/军阀据点',4,'movie_gk_21_4'],
        ['基地房顶/军阀据点',4,'movie_gk_21_5',1,'军阀据点-将军'],
        ['基地房顶/军阀前线基地',4,'movie_gk_22_5',null,'神秘武士'],
        ...[3,5,7,14].map(n=>['副本任务/AVP',n,'movie_avp_1_'+n]),
        ['异界战场/飞船控制舱',6,'movie_avp_1_14'],
        ['基地车库/摇滚内战',4,'故障转场'],
        ['试炼场深处/电子战接入设备间',7,'故障转场',0],
        ['试炼场深处/电子战接入设备间',8,'故障转场',0],
        ['诺亚前线基地深处/防御地带',9,'电子战过场'],
        ['试炼场深处/电子战接入设备间',4,'FakeStageClear']
    ];
    for (const [name,map,movie,pause=1,unit] of routes) {
        const xml=fs.readFileSync(path.join(repo,'data/stages',name+'.xml'),'utf8').replace(/<!--[\s\S]*?-->/g,'');
        const stage=(xml.match(/<SubStage\b[^>]*>[\s\S]*?<\/SubStage>/g) || [])[map-1];
        const blocks=stage.match(unit? /<Event>[\s\S]*?<\/Event>/g : /<BasicInformation>[\s\S]*?<\/BasicInformation>/g);
        const hits=blocks.filter(s=>s.includes('<Path>flashswf/movies/'+movie+'.swf</Path>'));
        assert.equal(hits.length,1,name+' map '+map+' '+movie);
        const animation=hits[0].match(/<Animation>[\s\S]*?<\/Animation>/)[0];
        if (pause===null) assert(!animation.includes('<Pause>'));
        else assert(animation.includes('<Pause>'+pause+'</Pause>'));
        if (unit) assert(hits[0].includes('<EventName>UnitDeath</EventName>') && hits[0].includes('<Parameter>'+unit+'</Parameter>'));
        else assert(animation.includes('<Load>'+pause+'</Load>'));
    }
    const catalog=[...new Set(routes.map(r=>r[2]).filter(k=>k!=='FakeStageClear').concat('movie_gk_24_1'))];
    assert.equal(catalog.length,16);
    const as2=fs.readFileSync(path.join(repo,'scripts/类定义/org/flashNight/arki/scene/CutsceneService.as'),'utf8');
    const host=fs.readFileSync(path.join(repo,'launcher/src/Guardian/WebOverlayForm.StageMotion.cs'),'utf8');
    const tails=as2.split('_skipTails:Object = {')[1].split('};')[0];
    const cases=catalog.map(key=>{
        const frames=Number(tails.match(new RegExp(key+': (\\d+)'))?.[1]);
        assert(frames>1 && host.includes('"'+key+'" => '+frames+','),key);
        return [key,frames];
    });
    assert(!tails.includes('FakeStageClear') && !host.includes('"FakeStageClear"'));
    const {readCatalog,verifyTimeline}=await import('./stage-motion/catalog.mjs');
    const {createHash}=require('node:crypto');
    const admitted=readCatalog();
    for (const row of admitted) {
        const bytes=fs.readFileSync(path.join(repo,'flashswf/movies',row.key+'.swf'));
        assert.equal(createHash('sha256').update(bytes).digest('hex'),row.sha256,'movie identity: '+row.key);
        verifyTimeline(bytes,row);
    }
    const budgets=Object.fromEntries(cases);
    budgets['前线基地过场动画_AS3']=674;
    assert.deepEqual(Object.fromEntries(admitted.map(r=>[r.key,r.frames])),budgets,
        'admission must match the AVM1 routes, isolated sample and frontline film');
    const shadowFrames=[60,76,81,90,110,125,150,175];
    // WebOverlayForm.TickMotion may request a later target after a delayed
    // paint. The dropped presentations must not drop intervening AVM1 actions.
    const subway='movie_gk_11_4';
    cases.push([subway,budgets[subway],true],
        [subway,budgets[subway],true,[1,...shadowFrames,budgets[subway]]]);
    console.log('PASS 18 motion routes, 1 legacy FakeStageClear, 16 AS2/Host frame budgets');
    const browser = await browserHost.launch();
    try {
        const page=await browser.newPage({viewport:{width:1024,height:576}});
        const errors=[], movieRequests=[];
        let corruptMovie=false;
        page.on('pageerror',e=>errors.push(e.message));
        page.on('console',m=>{ if(m.type()==='error'||m.text().includes('GL_INVALID')) console.log(m.text().slice(0,190)); });
        await page.route('**/*',async route=>{
            const u=new URL(route.request().url()), name=decodeURIComponent(u.pathname);
            if (u.host==='overlay.local' && name==='/') return route.fulfill({contentType:'text/html',body:
                '<!doctype html><body><input autofocus><script>var hooks={},packets=[],released=0;' +
                'window.chrome=window.chrome||{};window.chrome.webview={addEventListener:(k,f)=>hooks[k]=f,releaseBuffer:()=>released++};' +
                'var Bridge={on:(k,f)=>hooks[k]=f,send:m=>packets.push(m)};</script><script src="/stage-swf.js"></script>'});
            if (u.host==='overlay.local' && name==='/stage-swf.js')
                return route.fulfill({path:path.join(repo,'launcher/web/modules/stage-swf.js')});
            if (u.host==='cfn-assets.local' && name.startsWith('/movies/')) {
                movieRequests.push(name);
                if (corruptMovie && name==='/movies/movie_gk_9_4.swf') {
                    const bytes=fs.readFileSync(path.join(repo,'flashswf',name));
                    bytes[bytes.length-1]^=1;
                    return route.fulfill({body:bytes,headers:{'Access-Control-Allow-Origin':'*'}});
                }
            }
            if (u.host==='cfn-assets.local' && /^\/(movies|_swf2es)\/[^/]+\.(swf|js|wasm|html)$/.test(name))
                return route.fulfill({path:name.startsWith('/_swf2es/') ? path.join(browserHost.runtime,path.basename(name)) : path.join(repo,'flashswf',name),headers:{'Access-Control-Allow-Origin':'*'}});
            return route.abort();
        });
        await page.goto('https://overlay.local/');
        await page.locator('input').focus();
        // Reordered and abandoned offers must not consume the idle iframe or start playback.
        await page.evaluate(async()=>{
            const stale = order=>hooks.sharedbufferreceived({additionalData:{
                type:'stageMotion',order,instance:'old'+order,movie:'故障转场',volume:50
            },getBuffer:()=>new ArrayBuffer(1024*576*4)});
            hooks.stageMotion({event:'stop',order:1,instance:'old1'});
            stale(1);
            if (packets.length || released!==1) throw Error('late offer was admitted');
            stale(3);
            if (packets.shift()?.event!=='bound') throw Error('offer missing binding');
            stale(2);
            hooks.stageMotion({instance:'old2',order:2,event:'play'});
            await new Promise(resolve=>setTimeout(resolve,180));
            if (packets.length || released!==2) throw Error('stale start');
            hooks.stageMotion({event:'stop',order:3,instance:'old3'});
            hooks.stageMotion({event:'play',order:3,instance:'old3'});
            if (released!==3 || packets.length) throw Error('unstarted buffer leak');
        });
        let shadowOff;
        for (const [movie,total,shadow=false,targets] of cases) {
            await page.waitForTimeout(280);
            const stats=await page.evaluate(async({movie,total,shadow,testTimeout,shadowFrames,targets})=>{
                const buffer=new ArrayBuffer(1024*576*4), data=new Uint8Array(buffer);
                const order=released+1, instance='test-'+movie+'-'+order, start=performance.now();
                const result={movie,partial:0,clear:0,ink:0,count:0};
                hooks.sharedbufferreceived({additionalData:{type:'stageMotion',order,instance,movie,shadow,volume:40},getBuffer:()=>buffer});
                const bound=packets.shift();
                if (bound?.event!=='bound'||bound.frame!==0||bound.instance!==instance) throw Error('bind');
                hooks.stageMotion({instance,order,event:'play'});
                hooks.stageMotion({instance,order,event:'play'});
                for (let i=0;i<(targets?.length ?? total);i++) {
                    const frame=targets ? targets[i] : i+1;
                    while (!packets.length && performance.now()-start<testTimeout) await new Promise(resolve=>setTimeout(resolve,2));
                    const m=packets.shift();
                    if (!m || m.instance!==instance || m.frame!==frame || m.event!==(frame===total?'ended':'frame'))
                        throw Error(movie+' at '+frame+': '+JSON.stringify(m));
                    if (document.activeElement.tagName!=='INPUT') throw Error('keyboard focus changed');
                    if (m.event==='ended') break;
                    if (frame===1) result.first=Math.round(performance.now()-start);
                    // The real host controls the AVM1 clock. Withhold a tick, let
                    // the next one through, and hold again after exactly one frame.
                    if (movie==='movie_gk_15_5' && frame<=2) {
                        hooks.stageMotion({instance,order,event:'tick',target:frame});
                        hooks.stageMotion({instance:'stale',order,event:'tick',target:frame+1});
                        await new Promise(resolve=>setTimeout(resolve,240));
                        if (packets.length) throw Error('advanced without a fresh tick');
                    }
                    result.count++;
                    // The two original Rock Park shots leave very different areas of HUD/dialogue exposed.
                    const alpha=(x,y)=>data[(y*1024+x)*4+3];
                    if (movie==='movie_gk_15_5') {
                        if (frame===90 && (alpha(30,350)!==0 || alpha(660,380)<200 || alpha(790,545)!==0))
                            throw Error('rock park inset mask');
                        if (frame===110 && (alpha(80,540)<200 || alpha(890,540)<200 || alpha(510,380)!==0))
                            throw Error('rock park side masks');
                        if (frame===120 && alpha(510,380)<200) throw Error('rock park central shot');
                    }
                    if (movie==='电子战过场' && frame===71 && (!alpha(10,10) || !alpha(1010,560)))
                        throw Error('electronic warfare stage bounds');
                    if (movie==='movie_gk_11_4' && shadowFrames.includes(frame)) {
                        // Compare FlashVars and tick schedules on this renderer.
                        let sum=0;
                        for (let i=0;i<data.length;i++) sum=(Math.imul(sum,31)+data[i])>>>0;
                        (result.signature ||= []).push(sum);
                        if (shadow && !targets) (window.motionSamples ||= new Map()).set(frame,data.slice());
                        if (targets) {
                            const expected=window.motionSamples.get(frame);
                            // Both 0.1.63 and 0.1.71 show one RGB quantization
                            // step at frame 125. Hit testing requires exact alpha.
                            let changed=0;
                            for (let j=0;j<data.length;j++) {
                                if (data[j]===expected[j]) continue;
                                if (j%4===3 || Math.abs(data[j]-expected[j])>1)
                                    throw Error('coalesced frame '+frame+' differs at byte '+j);
                                changed++;
                            }
                            (result.changedChannels ||= []).push(changed);
                            window.motionSamples.delete(frame);
                        }
                    }
                    let clear=0,partial=0,ink=0,low=255,high=0;
                    for (let i=3;i<data.length;i+=4) {
                        const a=data[i]; low=Math.min(low,a); high=Math.max(high,a);
                        if (a===0) clear++;
                        else {
                            ink++;
                            if (a<255) partial++;
                        }
                        if (Math.max(data[i-3],data[i-2],data[i-1])>a+1) throw Error('non-premultiplied pixel');
                    }
                    if (low < high && low < 255 && high > 0) result.mixed=true;
                    if (frame===1 || frame===Math.floor(total/2)) result[frame]=[low,high,clear,partial];
                    result.clear=Math.max(clear,result.clear);
                    result.partial=Math.max(partial,result.partial);
                    result.ink=Math.max(ink,result.ink);
                    hooks.stageMotion({instance:'old',order:order-1,event:'stop'});
                    hooks.stageMotion({instance,order,event:'tick',target:targets ? targets[i+1] : frame+1});
                }
                hooks.stageMotion({instance,order,event:'stop'});
                result.ms=Math.round(performance.now()-start);
                return result;
            },{movie,total,shadow,testTimeout,shadowFrames,targets});
            console.log(targets ? 'coalesced-'+movie : movie,shadow,stats.count,stats.first,stats.ms,stats.mixed,stats.signature?.join(','));
            if (movie===subway) {
                assert.equal(stats.signature.length,shadowFrames.length);
                if (targets) {
                    assert.equal(stats.changedChannels.length,shadowFrames.length);
                    console.log('coalesced RGB channels differing by one',stats.changedChannels.join(','));
                }
                else if (!shadow) shadowOff=stats.signature;
                else {
                    assert.equal(stats.signature[0],shadowOff[0]);
                    assert.notDeepEqual(stats.signature,shadowOff,'shadow flag must affect a later frame');
                }
            }
            assert.equal(stats.count,(targets?.length ?? total)-1);
            assert(stats.ink>100);
            if (movie==='movie_gk_21_5') assert(stats.partial>100); // full plate with authored fade
            else if (movie==='movie_gk_15_5' || movie==='故障转场') assert(stats.clear>100 && stats.mixed);
            assert.equal(await page.locator('iframe[inert]').count(),1); // next idle sandbox, no player
        }
        assert.equal(await page.evaluate(()=>released),cases.length+3);
        // Exercise the actual sandbox even when a caller bypasses the Host's
        // allowlist. A rejected clip cannot present a frame or complete a scene.
        for (const [movie,reason] of [['FakeStageClear','request'],['movie_gk_9_4','digest']]) {
            corruptMovie=reason==='digest';
            const before=movieRequests.filter(name=>name==='/movies/'+movie+'.swf').length;
            const order=await page.evaluate(movie=>{
                const order=released+1, instance='denied-'+order;
                hooks.sharedbufferreceived({additionalData:{type:'stageMotion',order,instance,movie,volume:40},
                    getBuffer:()=>new ArrayBuffer(1024*576*4)});
                hooks.stageMotion({instance,order,event:'play'});
                return order;
            },movie);
            await page.waitForFunction(()=>packets.length>=2,null,{timeout:testTimeout});
            assert.deepEqual(await page.evaluate(order=>{
                const instance='denied-'+order;
                hooks.stageMotion({instance,order,event:'stop'});
                hooks.stageMotion({instance,order,event:'stop'});
                return [released,packets.splice(0).map(m=>[m.instance,m.event,m.frame,m.error])];
            },order),[order,[['denied-'+order,'bound',0,''],['denied-'+order,'failed',0,reason]]]);
            assert.equal(movieRequests.filter(name=>name==='/movies/'+movie+'.swf').length-before,
                corruptMovie ? 1 : 0, 'unexpected fetch or replay: '+movie);
        }
        assert.deepEqual(errors,[]);
        console.log('PASS host hold/step, unlisted movie denied before fetch, corrupt movie denied before presentation');
        console.log('PASS AVM1 16 movies, shadow on/off, authored unloads, alpha, premultiplication, focus, stale cancellation and buffer release');
    } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
