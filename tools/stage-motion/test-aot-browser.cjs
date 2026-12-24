'use strict';
// AOT qualification experiment: actual admitted bytes, production runner and
// strict child CSP. AVM1 executes every logical tick but draws sparse checkpoints;
// the full per-frame alpha suite remains test-stage-motion-browser.js.
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const host=require('./browser-test-host.cjs');
const repo=path.resolve(__dirname,'../..');
const reportPath=process.env.CFN_STAGE_REPORT;
assert(process.env.CFN_STAGE_RUNTIME_DIR && reportPath,'set CFN_STAGE_RUNTIME_DIR and CFN_STAGE_REPORT');
(async()=>{
    const {readCatalog}=await import('./catalog.mjs'), catalog=readCatalog();
    const filmManifest=JSON.parse(fs.readFileSync(path.join(host.runtime,'aot/16/manifest.json'),'utf8'));
    const builtin='/_swf2es/aot/16/'+filmManifest.libraries[0].module;
    const browser=await host.launch(), results=[];
    try {
        for(const negative of [null,'avm1','builtin']) {
            const page=await browser.newPage({viewport:{width:1024,height:576}}), requests=[], errors=[], violations=[];
            page.on('pageerror',error=>errors.push(error.message));
            page.on('console',message=>{if(message.text().startsWith('CFN-CSP:'))violations.push(JSON.parse(message.text().slice(8)));});
            let rejected=0;
            await page.addInitScript(()=>document.addEventListener('securitypolicyviolation',e=>console.warn('CFN-CSP:'+JSON.stringify({directive:e.effectiveDirective,blocked:e.blockedURI}))));
            await page.route('**/*',async route=>{
                const url=new URL(route.request().url()), name=decodeURIComponent(url.pathname);
                if(url.host==='overlay.local' && name==='/') return route.fulfill({contentType:'text/html',body:'<!doctype html><body><script src="/stage-swf.js"></script></body>'});
                if(url.host==='overlay.local' && name==='/stage-swf.js')return route.fulfill({path:path.join(repo,'launcher/web/modules/stage-swf.js')});
                if(url.host!=='cfn-assets.local')return route.abort();
                if(/^\/_swf2es\/(?:runner\.(js|html)|codegen\.wasm|aot\/\d+\/[a-zA-Z0-9._-]+)$/.test(name)) {
                    requests.push(name);
                    if((negative==='avm1' && name==='/_swf2es/aot/0/avm1.js') ||
                       (negative==='builtin' && name===builtin)) {
                        rejected++;return route.fulfill({status:404,headers:{'Access-Control-Allow-Origin':'*'}});
                    }
                    return route.fulfill({path:path.join(host.runtime,name.slice('/_swf2es/'.length)),headers:{'Access-Control-Allow-Origin':'*'}});
                }
                const row=catalog.find(r=>name==='/movies/'+r.key+'.swf');
                if(row)return route.fulfill({path:path.join(repo,'flashswf',name),headers:{'Access-Control-Allow-Origin':'*'}});
                return route.abort();
            });
            await page.goto('https://overlay.local/');
            const selected=negative==='avm1'?[catalog[0]]:negative==='builtin'?[catalog[16]]:catalog;
            for(const row of selected) {
                const result=await page.evaluate(({movie,total})=>new Promise(resolve=>{
                    const start=performance.now(), frames=[], sizes=[];let first=null, terminal=false;
                    const timer=setTimeout(()=>finish({event:'timeout'}),120000);
                    // AS3 uses the visible film surface's native RAF clock. Placing it
                    // in the offscreen AVM1 host would test background throttling.
                    const holder=movie==='前线基地过场动画_AS3'?document.createElement('div'):null;
                    if(holder){holder.style.cssText='width:1024px;height:576px';document.body.appendChild(holder);}
                    function finish(m) {if(terminal)return;terminal=true;clearTimeout(timer);instance.stop();if(holder)holder.remove();resolve({movie,terminal:m.event,tail:m.frame,error:m.error,firstMs:first,ms:performance.now()-start,frames,sizes});}
                    const instance=StageSwf.create(holder,movie,40,m=>{
                        if(m.event==='failed'||m.event==='ended'||m.event==='blocked') { finish(m);return; }
                        if(m.event==='film') {if(first===null)first=performance.now()-start;frames.push(m.frame);return;}
                        if(m.event!=='frame')return;
                        if(first===null)first=performance.now()-start;
                        frames.push(m.frame);sizes.push(m.pixels.byteLength);
                        const target=m.frame===total-1 ? total : Math.min(total-1,m.frame+30);
                        instance.send({event:'tick',target,pixels:m.pixels},[m.pixels]);
                    },false,!!holder);
                }),{movie:row.key,total:row.frames});
                if(negative) {
                    assert(rejected>0,'missing module negative did not execute');
                    assert.equal(result.terminal,'failed','a missing module cannot silently compile under strict CSP');
                } else {
                    assert.equal(result.terminal,'ended',JSON.stringify(result));
                    assert.equal(result.tail,row.frames,'natural tail identity');
                    assert(result.frames.length>1,'not a title-only check');
                    assert(result.sizes.every(n=>n===1024*576*4));
                    assert.deepEqual(violations,[],'a complete AOT closure must not attempt forbidden JS compilation');
                }
                results.push({...result,assetSha256:row.sha256,negative,expected:negative?'failed':'ended',status:'PASS',violations:[...violations]});
            }
            assert.deepEqual(errors,[],'uncaught errors are not a successful qualification');
            results.push({negative,requestedFiles:[...new Set(requests)].sort(),rejected,pageErrors:errors});
            await page.close();
        }
        const report={schema:1,status:'PASS',renderer:'actual browser / opt-in software GL',
            runnerSha256:createHash('sha256').update(fs.readFileSync(path.join(host.runtime,'runner.js'))).digest('hex'),
            csp:fs.readFileSync(path.join(host.runtime,'runner.html'),'utf8').match(/content="([^"]+)"/)?.[1],results};
        fs.writeFileSync(reportPath,JSON.stringify(report,null,2)+'\n');
        console.log('PASS 17 real films, strict JS CSP, AVM1 and builtin module-missing negatives');
    } catch(error) {
        fs.writeFileSync(reportPath,JSON.stringify({schema:1,status:'FAIL',error:error.message,results},null,2)+'\n');throw error;
    } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
