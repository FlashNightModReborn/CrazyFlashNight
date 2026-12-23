'use strict';
// Focused investigation of the different shadow-test signatures observed in
// 0.1.63 and 0.1.66. Same-version repeats separate raster nondeterminism from
// release differences. This is evidence, not an automatic visual acceptance.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto'),host=require('./browser-test-host.cjs');
const repo=path.resolve(__dirname,'../..'), baseline=process.env.CFN_STAGE_BASELINE_DIR,
    output=process.env.CFN_STAGE_ARTIFACT_DIR;
assert(baseline&&output,'set CFN_STAGE_BASELINE_DIR and CFN_STAGE_ARTIFACT_DIR');
fs.mkdirSync(output,{recursive:true});
const movie='movie_gk_11_4', checkpoints=[1,30,60,76,81,90,110,125,150,175];
function compare(before,after) {
    const a=Buffer.from(before,'base64'),b=Buffer.from(after,'base64');assert.equal(a.length,b.length);
    let changed=0,large=0,alphaChanged=0,alphaLarge=0,max=0,alphaMax=0,sum=0,left=1024,right=-1,top=576,bottom=-1;
    for(let i=0;i<a.length;i+=4) {
        let local=0;for(let c=0;c<4;c++){const d=Math.abs(a[i+c]-b[i+c]);max=Math.max(max,d);local=Math.max(local,d);sum+=d;}
        const ad=Math.abs(a[i+3]-b[i+3]);alphaMax=Math.max(alphaMax,ad);
        if(ad)alphaChanged++;if(ad>32)alphaLarge++;
        if(local){changed++;const x=(i/4)%1024,y=575-Math.floor(i/4/1024);left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);}
        if(local>32)large++;
    }
    return {metrics:{pixels:a.length/4,changedPixels:changed,changedPercent:100*changed/(a.length/4),
        deltaAbove32Pixels:large,alphaChangedPixels:alphaChanged,alphaDeltaAbove32Pixels:alphaLarge,
        maximumChannelDelta:max,maximumAlphaDelta:alphaMax,meanAbsoluteChannelDelta:sum/a.length,
        changedBounds:changed?{left,right,top,bottom}:null}};
}
(async()=>{
    const browser=await host.launch(),runs=[];
    try {
        for(const version of ['baseline','candidate'])for(const shadow of [false,true])for(const repeat of [1,2]) {
            const runtime=version==='baseline'?baseline:host.runtime,page=await browser.newPage({viewport:{width:1024,height:576}});
            await page.route('**/*',async route=>{
                const u=new URL(route.request().url()),name=decodeURIComponent(u.pathname);
                if(u.host==='overlay.local'&&name==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><script src="/stage-swf.js"></script>'});
                if(u.host==='overlay.local'&&name==='/stage-swf.js')return route.fulfill({path:path.join(repo,'launcher/web/modules/stage-swf.js')});
                if(u.host==='cfn-assets.local'&&/^\/_swf2es\/(runner\.(js|html)|codegen\.wasm)$/.test(name))
                    return route.fulfill({path:path.join(runtime,path.basename(name)),headers:{'Access-Control-Allow-Origin':'*'}});
                if(u.host==='cfn-assets.local'&&name==='/movies/'+movie+'.swf')return route.fulfill({path:path.join(repo,'flashswf/movies',movie+'.swf'),headers:{'Access-Control-Allow-Origin':'*'}});
                return route.abort();
            });
            await page.goto('https://overlay.local/');
            await page.evaluate(()=>{
                window.cfnPng=function(base64,premultiplied) {
                    const raw=Uint8Array.from(atob(base64),c=>c.charCodeAt(0)),canvas=document.createElement('canvas');
                    canvas.width=1024;canvas.height=576;const context=canvas.getContext('2d'),image=context.createImageData(1024,576);
                    for(let y=0;y<576;y++)for(let x=0;x<1024;x++) {
                        const from=(y*1024+x)*4,to=((575-y)*1024+x)*4,a=raw[from+3];
                        for(let c=0;c<3;c++)image.data[to+c]=premultiplied&&a?Math.min(255,Math.round(raw[from+c]*255/a)):raw[from+c];
                        image.data[to+3]=a;
                    }
                    context.putImageData(image,0,0);return canvas.toDataURL('image/png').split(',')[1];
                };
            });
            const frames=await page.evaluate(({movie,shadow,checkpoints})=>new Promise((resolve,reject)=>{
                const frames=[],timer=setTimeout(()=>{player.stop();reject(Error('visual capture timeout'));},120000);
                const player=StageSwf.create(null,movie,0,message=>{
                    if(message.event==='failed'){clearTimeout(timer);player.stop();reject(Error(message.error));return;}
                    if(message.event==='ended'){clearTimeout(timer);player.stop();if(message.frame!==191)reject(Error('tail'));else resolve(frames);return;}
                    if(message.event!=='frame')return;
                    const bytes=new Uint8Array(message.pixels);let text='';
                    for(let i=0;i<bytes.length;i+=8192)text+=String.fromCharCode(...bytes.subarray(i,i+8192));
                    const raw=btoa(text);frames.push({frame:message.frame,raw,png:cfnPng(raw,true)});
                    player.send({event:'tick',target:checkpoints.find(n=>n>message.frame)||191,pixels:message.pixels},[message.pixels]);
                },shadow);
            }),{movie,shadow,checkpoints});
            assert.deepEqual(frames.map(frame=>frame.frame),checkpoints,'every requested checkpoint must execute');
            for(const frame of frames) {
                const prefix=version+'-shadow-'+shadow+'-repeat-'+repeat+'-frame-'+frame.frame;
                fs.writeFileSync(path.join(output,prefix+'.rgba'),Buffer.from(frame.raw,'base64'));
                fs.writeFileSync(path.join(output,prefix+'.png'),Buffer.from(frame.png,'base64'));delete frame.png;
            }
            runs.push({version,shadow,repeat,frames});
            await page.close();
        }
        const comparisons=[];
        for(const shadow of [false,true])for(const pair of [['baseline',1,'baseline',2],['candidate',1,'candidate',2],['baseline',1,'candidate',1]]) {
            const a=runs.find(r=>r.version===pair[0]&&r.repeat===pair[1]&&r.shadow===shadow),b=runs.find(r=>r.version===pair[2]&&r.repeat===pair[3]&&r.shadow===shadow);
            for(let i=0;i<a.frames.length;i++) {
                const delta=compare(a.frames[i].raw,b.frames[i].raw);
                comparisons.push({shadow,from:pair[0]+'-'+pair[1],to:pair[2]+'-'+pair[3],frame:a.frames[i].frame,...delta.metrics});
            }
        }
        const report={schema:1,status:'OBSERVED_REQUIRES_VISUAL_DECISION',movie,
            browser:browser.version(),softwareGL:process.env.CFN_STAGE_SOFTWARE_GL==='1',
            bundles:Object.fromEntries([['baseline',baseline],['candidate',host.runtime]].map(([name,dir])=>[name,
                createHash('sha256').update(fs.readFileSync(path.join(dir,'runner.js'))).digest('hex')])),
            assetSha256:createHash('sha256').update(fs.readFileSync(path.join(repo,'flashswf/movies',movie+'.swf'))).digest('hex'),
            checkpoints,comparison:'raw premultiplied RGBA before host conversion; PNGs flip vertically and unpremultiply for review',
            limits:'Sparse checkpoints are not a first-divergence search of every frame; no AA attribution or acceptance threshold is implied.',comparisons};
        fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');
        console.log(JSON.stringify({status:report.status,checkpoints:checkpoints.length,runs:runs.length,
            sameVersionChanged:comparisons.filter(r=>r.from.split('-')[0]===r.to.split('-')[0]&&r.changedPixels).length,
            crossVersion:comparisons.filter(r=>r.from.split('-')[0]!==r.to.split('-')[0])},null,2));
    } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
