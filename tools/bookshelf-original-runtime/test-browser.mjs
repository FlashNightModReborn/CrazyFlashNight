import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createHash, randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';
const here=path.dirname(fileURLToPath(import.meta.url)), root=path.resolve(here,'../..');
const arg=name=>(process.argv.find(a=>a.startsWith('--'+name+'='))||'').slice(name.length+3);
const out=path.resolve(arg('out')||path.join(root,'tmp/bookshelf-swf2es'));
fs.mkdirSync(out,{recursive:true});
const executable=arg('browser')||process.env.CHROME_PATH;
if(!executable)throw Error('Pass --browser=<Chromium/Edge executable>; no security policy switches are added');
const origin='https://cf7-originals.local', parentOrigin='https://overlay.local', doc='/player/local/cf1-cn/player.html';
const policySource=fs.readFileSync(path.join(root,'launcher/src/Guardian/BookshelfOriginalWebResources.cs'),'utf8');
const csp=[...policySource.match(/ContentSecurityPolicy\s*=([\s\S]*?);\r?\n/)[1].matchAll(/"([^"\n]*)"/g)].map(m=>m[1]).join('');
assert(!csp.includes("'unsafe-eval'"));
const hostSource=fs.readFileSync(path.join(root,'launcher/src/Tasks/BookshelfOriginalContent.cs'),'utf8');
const files=name=>[...hostSource.match(new RegExp(name+'\\s*=\\s*\\{([\\s\\S]*?)\\}'))[1].matchAll(/"([^"]+)"/g)].map(m=>m[1]);
const ruffle=files('RuffleFiles'),swf2es=files('Swf2esFiles');
const movie=fs.readFileSync(path.join(root,'flashswf/originals/crazy-flasher-1.swf'));
const movieSha256=createHash('sha256').update(movie).digest('hex');
const browser=await chromium.launch({executablePath:executable,headless:true,args:process.platform==='linux'?
    ['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']:[]});
const report={schema:'cfn526.bookshelf-browser.v1',scope:'real isolated Chromium, public CF1 bytes, production controller/wrapper/CSP; simulated read lease, not Windows/Steam/full-play certification',browser:browser.version(),movieSha256,csp,cases:[]};
try{
 for(const mode of (arg('mode')?[arg('mode')]:['swf2es','ruffle','missing-aot','storage-denied','blur-during-load'])){
  const context=await browser.newContext({viewport:{width:1000,height:650}}), session=randomUUID();
  const errors=[],foreign=[],requests=[]; let revoked=false;
  const backend=mode==='ruffle'?'ruffle':'swf2es';
  await context.addInitScript(({mode})=>{
   window.__violations=[];addEventListener('securitypolicyviolation',e=>__violations.push({blocked:e.blockedURI,directive:e.effectiveDirective}));
   if(mode==='storage-denied'&&location.origin==='https://cf7-originals.local')Object.defineProperty(window,'localStorage',{get(){throw new DOMException('blocked','SecurityError');}});
  },{mode});
  await context.route('**/*',async route=>{
   const u=new URL(route.request().url());let body='',type='text/plain',status=200,headers={};
   if(u.origin===parentOrigin&&u.pathname==='/overlay.html'){
    body='<!doctype html><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden}#toolbar{height:50px}#host{height:600px;position:relative}iframe{width:100%;height:100%;border:0}p{position:absolute;left:5px;top:2px;background:white}iframe[hidden]{display:none}</style><div id="toolbar"></div><div id="host"></div><script src="/controller.js"></script><script src="/fixture.js"></script>';type='text/html';
   }else if(u.origin===parentOrigin&&u.pathname==='/controller.js'){body=fs.readFileSync(path.join(root,'launcher/web/modules/bookshelf-original.js'));type='text/javascript';}
   else if(u.origin===parentOrigin&&u.pathname==='/fixture.js'){
    body=`window.states=[];window.released=[];window.backs=0;window.controller=new BookshelfOriginal(document.querySelector('#host'),document.querySelector('#toolbar'),{back:()=>{backs++;controller.hide();},release:s=>released.push(s),prepare:(d,done)=>done({success:true,session:${JSON.stringify(session)},origin:${JSON.stringify(origin)},playerUrl:${JSON.stringify(origin+doc+'#'+session)}})});addEventListener('message',e=>{if(e.origin===${JSON.stringify(origin)}&&e.data.channel==='bookshelf-original.v1')states.push(e.data);});controller.backend=${JSON.stringify(backend)};controller.show({chapter:1,language:'cn'});`;type='text/javascript';
   }else if(u.origin===origin){
    headers={'Content-Security-Policy':csp,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
    requests.push(u.pathname);
    const prefix='/session/'+session+'/';
    if(u.pathname===doc){body=fs.readFileSync(path.join(root,'launcher/web/modules/bookshelf/original/player.html'));type='text/html';}
    else if(u.pathname==='/player.js'){body=fs.readFileSync(path.join(root,'launcher/web/modules/bookshelf/original/player.js'));type='text/javascript';}
    else if(u.pathname===prefix+'manifest.json'&&!revoked){body=JSON.stringify({chapter:1,language:'cn',swfFileName:'cf1-cn.swf',movieSha256,movieIdentityUrl:origin+doc.replace('player.html','cf1-cn.swf'),backends:{ruffle:'current',swf2es:'candidate'},movieUrl:origin+prefix+'movie.swf',baseUrl:origin+prefix+'exes/'});type='application/json';}
    else if(u.pathname===prefix+'movie.swf'&&!revoked){body=movie;type='application/x-shockwave-flash';}
    else if(u.pathname.startsWith('/ruffle/')&&ruffle.includes(u.pathname.slice(8))){body=fs.readFileSync(path.join(root,'flashswf/_ruffle',u.pathname.slice(8)));type=u.pathname.endsWith('.wasm')?'application/wasm':'text/javascript';}
    else if(u.pathname.startsWith('/swf2es/')&&swf2es.includes(u.pathname.slice(8))){
      if(mode==='blur-during-load'&&u.pathname.endsWith('cf1-cn.mjs'))await new Promise(resolve=>setTimeout(resolve,3000));
      if(mode==='missing-aot'&&u.pathname.endsWith('cf1-cn.mjs'))status=404;
      else body=fs.readFileSync(path.join(root,'launcher/web/modules/bookshelf/original/swf2es',u.pathname.slice(8)));
      type=u.pathname.endsWith('.wasm')?'application/wasm':u.pathname.endsWith('.json')?'application/json':'text/javascript';
    }else status=404;
   }else{foreign.push(u.origin);await route.abort();return;}
   await route.fulfill({status,contentType:type,body,headers});
  });
  const page=await context.newPage();page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,250));});page.on('pageerror',e=>errors.push(String(e).slice(0,250)));
  const started=performance.now();
  await page.goto(parentOrigin+'/overlay.html');
  try{
   if(mode==='blur-during-load'){
    const loadingFrame=page.frames().find(f=>f.url().startsWith(origin));
    await loadingFrame.locator('canvas').waitFor();await loadingFrame.locator('canvas').focus();
    await page.locator('select').focus();
    assert.equal(await page.evaluate(()=>document.activeElement.tagName),'SELECT');
   }
   await page.waitForFunction(()=>states.some(s=>s.state==='playing'||s.state==='paused'||s.state==='error'),null,{timeout:30000});
   const initial=await page.evaluate(()=>states.find(s=>s.state==='playing'||s.state==='paused'||s.state==='error'));
   if(mode==='blur-during-load'){
    assert.equal(initial.state,'paused');assert(!(await page.evaluate(()=>states)).some(s=>s.state==='playing'));
    assert.equal(await page.evaluate(()=>document.activeElement.tagName),'SELECT','late load must not steal focus');
    await page.evaluate(()=>controller.hide());await page.waitForFunction(()=>released.length===1&&controller.retired.length===0);
    report.cases.push({mode,status:'PASS',firstState:initial,focusPreserved:true,noInitialPlaying:true,errors,requests});continue;
   }
   if(mode==='missing-aot'||mode==='storage-denied'){
    assert.equal(initial.state,'error');assert(!(await page.evaluate(()=>states)).some(s=>s.state==='playing'));
    if(mode==='storage-denied')assert.equal(initial.error,'storage_unavailable');
    report.cases.push({mode,status:'PASS',firstState:initial,errorCount:errors.length,errors,requests});
   }else{
    assert.equal(initial.state,'playing',JSON.stringify({initial,errors}));
    const frame=page.frames().find(f=>f.url().startsWith(origin));
    const loadMs=performance.now()-started;
    await page.waitForTimeout(1500);
    await page.screenshot({path:path.join(out,mode+'-entry.png')});
    await frame.evaluate(async()=>{try{await fetch('https://example.com/blocked');}catch{};});
    assert.equal(foreign.length,0);
    const violations=await frame.evaluate(()=>__violations);assert(violations.some(v=>v.blocked==='https://example.com/blocked'));
    await page.evaluate(()=>controller.get('pause').click());
    await page.waitForFunction(()=>states.at(-1)?.state==='paused');
    await page.evaluate(()=>controller.get('pause').click());
    await page.waitForFunction(()=>states.at(-1)?.state==='playing');
    await page.keyboard.down('ArrowRight');await page.keyboard.down('KeyE');await page.waitForTimeout(150);
    await frame.evaluate(()=>window.dispatchEvent(new Event('blur')));
    await page.keyboard.up('ArrowRight');await page.keyboard.up('KeyE');
    await page.waitForFunction(()=>states.at(-1)?.state==='paused');
    await page.evaluate(()=>controller.get('pause').click());await page.waitForFunction(()=>states.at(-1)?.state==='playing');
    // Public CF1: intro -> tutorial -> directional movement; not a complete game certification.
    await page.mouse.click(510,580,{delay:80});await page.waitForTimeout(12000);
    for(const x of [820,845,800]){await page.mouse.click(x,80,{delay:80});await page.waitForTimeout(400);}
    await page.waitForTimeout(1000);await page.screenshot({path:path.join(out,mode+'-tutorial.png')});
    await page.keyboard.down('ArrowRight');await page.waitForTimeout(700);await page.keyboard.up('ArrowRight');
    await page.keyboard.press('KeyE');await page.keyboard.press('KeyR');
    await page.screenshot({path:path.join(out,mode+'-input.png')});
    revoked=true;
    await page.waitForFunction(()=>states.some(s=>s.state==='error'&&s.error==='content_unavailable'),null,{timeout:6000});
    await page.evaluate(()=>controller.hide());
    await page.waitForFunction(()=>released.length===1&&controller.retired.length===0);
    assert.equal(await frame.evaluate(()=>document.querySelectorAll('canvas').length).catch(()=>0),0);
    report.cases.push({mode,status:'PASS',loadMs,states:await page.evaluate(()=>states),foreignRequests:foreign.length,deliberateNetworkBlock:true,
      inputSequence:'GO/skip/Right/E/R were sent; screenshots require separate visual review',
      qualification:'wrapper controls and boundaries only; full battle/ending/audio perception NOT RUN',errors,requests});
   }
  }catch(error){report.cases.push({mode,status:'FAIL',reason:String(error),errors,requests,states:await page.evaluate(()=>states).catch(()=>[])});throw error;}
  finally{await context.close();fs.writeFileSync(path.join(out,'browser.json'),JSON.stringify(report,null,2)+'\n');}
 }
}finally{await browser.close();}
console.log(JSON.stringify({status:'PASS',cases:report.cases.map(c=>({mode:c.mode,status:c.status,loadMs:c.loadMs})),out}));
