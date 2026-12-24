import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';import {createHash} from 'node:crypto';import {chromium} from 'playwright-core';
const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'../..');
const arg=n=>(process.argv.find(a=>a.startsWith('--'+n+'='))||'').slice(n.length+3);
const executable=arg('browser')||process.env.CHROME_PATH;if(!executable)throw Error('--browser is required');
const out=path.resolve(arg('out')||path.join(root,'tmp/bookshelf-input'));fs.mkdirSync(out,{recursive:true});
const origin='https://cf7-originals.local',doc='/player/local/cf1-cn/player.html',session='11111111-1111-4111-8111-111111111111';
const movie=fs.readFileSync(path.join(root,'flashswf/originals/crazy-flasher-1.swf'));
const policy=fs.readFileSync(path.join(root,'launcher/src/Guardian/BookshelfOriginalWebResources.cs'),'utf8');
const csp=[...policy.match(/ContentSecurityPolicy\s*=([\s\S]*?);\r?\n/)[1].matchAll(/"([^"\n]*)"/g)].map(m=>m[1]).join('');
const browser=await chromium.launch({executablePath:executable,headless:true,args:process.platform==='linux'?['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']:[]});
const report={schema:'cfn526.original-input.v1',scope:'actual public CF1/AVM1 production mount under unchanged CSP, local read-only diagnostics; fixture page for direct lifecycle API, not Windows player certification',browser:browser.version(),csp,states:[]};
try{
 const context=await browser.newContext({viewport:{width:1000,height:650}});
 await context.route('**/*',async route=>{
  const u=new URL(route.request().url());let body,type='text/html',status=200;
  if(u.origin==='https://overlay.local')body='<!doctype html><meta charset="utf-8"><style>html,body{margin:0}button{height:50px}iframe{display:block;width:1000px;height:600px;border:0}</style><button id="outside">Focus outside original</button><iframe sandbox="allow-scripts allow-same-origin" src="'+origin+doc+'"></iframe>';
  else if(u.origin===origin&&u.pathname===doc)body='<!doctype html><meta charset="utf-8"><style>html,body,#stage{width:100%;height:100%;margin:0}#stage{display:flex;align-items:center;justify-content:center;background:black}</style><main id="stage"></main>';
  else if(u.origin===origin&&u.pathname==='/movie.swf'){body=movie;type='application/x-shockwave-flash';}
  else if(u.origin===origin&&/^\/swf2es\/(backend\.js|cf1-cn\.mjs|codegen\.wasm|manifest\.json)$/.test(u.pathname)){
   body=fs.readFileSync(path.join(root,'launcher/web/modules/bookshelf/original',u.pathname));type=u.pathname.endsWith('.wasm')?'application/wasm':u.pathname.endsWith('.json')?'application/json':'text/javascript';
  }else{body='';status=404;}
  await route.fulfill({status,body,contentType:type,headers:u.origin===origin?{'Content-Security-Policy':csp}:{}});
 });
 const page=await context.newPage();await page.goto('https://overlay.local/input.html');
 const frame=page.frames().find(f=>f.url().startsWith(origin));assert(frame);
 await frame.evaluate(async({origin,doc,session,hash})=>{
  const {mountOriginal}=await import('/swf2es/backend.js');window.errors=[];
  window.instance=await mountOriginal({data:await(await fetch('/movie.swf')).arrayBuffer(),info:{chapter:1,language:'cn',movieSha256:hash,movieIdentityUrl:origin+doc.replace('player.html','cf1-cn.swf'),backends:{swf2es:'candidate'}},session,container:document.querySelector('#stage'),onError:c=>errors.push(c),onBack(){},signal:new AbortController().signal});
  await instance.play();
 },{origin,doc,session,hash:createHash('sha256').update(movie).digest('hex')});
 const snapshot=async label=>{const state=await frame.evaluate(()=>instance.inspectLifecycle());report.states.push({label,...state});return state;};
 await page.mouse.click(500,350);await page.keyboard.down('ArrowRight');await page.keyboard.down('KeyE');
 assert.deepEqual((await snapshot('held before actual focus leaves iframe')).keysDown,[39,69]);
 await page.locator('#outside').click();
 assert.deepEqual((await snapshot('actual DOM focusout / iframe blur without keyup')).keysDown,[]);
 await page.keyboard.up('ArrowRight');await page.keyboard.up('KeyE');
 await page.mouse.click(500,350);await page.keyboard.down('ArrowLeft');await page.keyboard.down('KeyR');await page.mouse.down();
 assert((await snapshot('held before explicit pause')).keysDown.includes(37));
 await frame.evaluate(()=>instance.pause());assert.deepEqual((await snapshot('pause releases keyboard and pointer without keyup')).keysDown,[]);
 await page.keyboard.up('ArrowLeft');await page.keyboard.up('KeyR');await page.mouse.up();
 await frame.evaluate(()=>instance.play());await page.keyboard.down('ArrowUp');assert((await snapshot('resume accepts fresh input')).keysDown.includes(38));await page.keyboard.up('ArrowUp');
 await page.screenshot({path:path.join(out,'entry.png')});
 await page.mouse.click(510,580);await page.waitForTimeout(12000);
 await page.screenshot({path:path.join(out,'intro.png')});
 for(const x of [820,845,800]){await page.mouse.click(x,80,{delay:80});await page.waitForTimeout(400);}
 await page.waitForTimeout(1000);await page.screenshot({path:path.join(out,'after-skip.png')});
 await page.keyboard.down('ArrowRight');await page.waitForTimeout(700);await page.keyboard.up('ArrowRight');await page.keyboard.press('KeyE');await page.keyboard.press('KeyR');
 await page.screenshot({path:path.join(out,'after-input.png')});
 await page.keyboard.down('ArrowRight');await page.keyboard.down('KeyE');await page.mouse.down();
 assert.deepEqual((await snapshot('held until synchronous destroy, no keyup')).keysDown,[1,39,69]);
 await frame.evaluate(()=>instance.dispose());assert.deepEqual((await snapshot('disposal retires held state')).keysDown,[]);
 await page.keyboard.up('ArrowRight');await page.keyboard.up('KeyE');await page.mouse.up();
 await assert.rejects(frame.evaluate(()=>instance.play()));
 assert.equal(await frame.locator('canvas').count(),0);assert.deepEqual(await frame.evaluate(()=>errors),[]);
 report.status='PASS';await context.close();
}catch(e){report.status='FAIL';report.failure=String(e);throw e;}
finally{fs.writeFileSync(path.join(out,'input.json'),JSON.stringify(report,null,2)+'\n');await browser.close();}
console.log(JSON.stringify({status:report.status,out,states:report.states}));
