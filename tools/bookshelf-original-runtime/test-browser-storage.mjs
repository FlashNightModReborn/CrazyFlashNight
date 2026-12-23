import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'../..');
const arg=n=>(process.argv.find(a=>a.startsWith('--'+n+'='))||'').slice(n.length+3);
const executable=arg('browser')||process.env.CHROME_PATH;if(!executable)throw Error('--browser is required');
const out=path.resolve(arg('out')||path.join(root,'tmp/bookshelf-storage'));fs.mkdirSync(out,{recursive:true});
const profile=fs.mkdtempSync(path.join(out,'synthetic-profile-'));
const source=fs.readFileSync(path.join(root,'launcher/src/Guardian/BookshelfOriginalWebResources.cs'),'utf8');
const csp=[...source.match(/ContentSecurityPolicy\s*=([\s\S]*?);\r?\n/)[1].matchAll(/"([^"\n]*)"/g)].map(m=>m[1]).join('');
const origin='https://cf7-originals.local',doc='/player/'+ 'a'.repeat(64)+'/cf5-cn/player.html';
const result={schema:'cfn526.original-storage.v1',scope:'production synchronous storage adapter, synthetic bytes, isolated persistent Chromium profile; browser acceptance and process restart, not power-loss/physical fsync/Steam identity',passes:[]};
for(let phase=0;phase<2;phase++){
 const context=await chromium.launchPersistentContext(profile,{executablePath:executable,headless:true,args:process.platform==='linux'?['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']:[]});
 try{
  result.browser=context.browser().version();
  await context.route('**/*',async route=>{
   const u=new URL(route.request().url());let body='',type='text/html',headers={};
   if(u.origin==='https://overlay.local')body='<!doctype html><meta charset="utf-8"><iframe sandbox="allow-scripts allow-same-origin" src="'+origin+doc+'"></iframe>';
   else if(u.origin===origin){headers={'Content-Security-Policy':csp};
    if(u.pathname===doc)body='<!doctype html><meta charset="utf-8"><title>Synthetic storage fixture</title>';
    else if(u.pathname==='/swf2es/backend.js'){body=fs.readFileSync(path.join(root,'launcher/web/modules/bookshelf/original/swf2es/backend.js'));type='text/javascript';}
    else {await route.fulfill({status:404,body:''});return;}
   }else {await route.abort();return;}
   await route.fulfill({status:200,contentType:type,body,headers});
  });
  const page=await context.newPage();await page.goto('https://overlay.local/overlay.html');await page.waitForFunction(()=>document.querySelector('iframe').contentWindow!==null);
  let frame;for(let n=0;n<20;n++){frame=page.frames().find(f=>f.url().startsWith(origin));if(frame)break;await page.waitForTimeout(50);}assert(frame);
  const state=await frame.evaluate(async({phase,doc})=>{
   const {createOriginalStorage}=await import('/swf2es/backend.js');const failures=[],s='11111111-1111-4111-8111-111111111111';
   const opts={storage:localStorage,documentPath:doc,session:s,onFailure:e=>failures.push(e)};
   const expect=(condition,reason)=>{if(!condition)throw Error(reason);};
   let adapter=createOriginalStorage(opts);
   if(phase===0){
    localStorage.setItem('ruffle-original-sentinel','untouched');
    adapter.set('synthetic-save',new Uint8Array([0,1,127,255]));adapter.set('empty',new Uint8Array());adapter.close();
    try{adapter.set('late',new Uint8Array([9]));throw Error('late write accepted');}catch(e){expect(e.message!=='late write accepted','late write refusal');}
    adapter=createOriginalStorage({...opts,session:'22222222-2222-4222-8222-222222222222'});
    expect(adapter.get('synthetic-save').join(',')==='0,1,127,255','same session-independent bytes');adapter.close();
    return {phase,written:true,closedWriterRejected:true};
   }
   expect(adapter.get('synthetic-save').join(',')==='0,1,127,255','process restart retained bytes');
   expect(adapter.get('empty').length===0&&adapter.get('absent')===null,'empty/absent distinction');
   const newer=createOriginalStorage({...opts,session:'33333333-3333-4333-8333-333333333333'});
   let denied=false;try{adapter.set('synthetic-save',new Uint8Array([9]));}catch{denied=true;}expect(denied,'stale writer denied');adapter.close();
   expect(newer.get('synthetic-save')[3]===255,'late close cannot revoke new owner');
   newer.remove('empty');expect(newer.get('empty')===null,'remove');newer.close();
   for(const p of [doc.replace('cf5-cn','cf5-en'),doc.replace('cf5-cn','cf4-cn'),doc.replace('a'.repeat(64),'b'.repeat(64))]){
    const other=createOriginalStorage({...opts,documentPath:p});expect(other.get('synthetic-save')===null,'namespace isolation');other.close();
   }
   let quota=false;const q=createOriginalStorage({...opts,storage:{getItem:k=>localStorage.getItem(k),removeItem:k=>localStorage.removeItem(k),setItem(k,v){if(quota)throw new DOMException('full','QuotaExceededError');localStorage.setItem(k,v);}}});
   quota=true;denied=false;try{q.set('synthetic-save',new Uint8Array([9]));}catch{denied=true;}expect(denied,'quota must throw');quota=false;
   denied=false;try{q.set('synthetic-save',new Uint8Array([9]));}catch{denied=true;}expect(denied,'quota failure remains latched');q.close();
   let readDenied=false;const r=createOriginalStorage({...opts,storage:{getItem(k){if(readDenied&&!k.endsWith('@owner'))throw new DOMException('denied','SecurityError');return localStorage.getItem(k);},setItem:(k,v)=>localStorage.setItem(k,v),removeItem:k=>localStorage.removeItem(k)}});
   readDenied=true;try{r.get('synthetic-save');}catch{}readDenied=false;
   denied=false;try{r.set('synthetic-save',new Uint8Array([9]));}catch{denied=true;}expect(denied,'read failure must latch subsequent overwrite');r.close();
   const final=createOriginalStorage(opts);expect(final.get('synthetic-save')[3]===255,'faults preserve prior bytes');final.close();
   expect(localStorage.getItem('ruffle-original-sentinel')==='untouched','Ruffle sentinel not modified');
   return {phase,restarted:true,emptyAndRemove:true,staleWriterRejected:true,namespacesIsolated:true,quotaRejectedAndLatched:true,readDeniedAndLatched:true,priorBytesKept:true,ruffleUntouched:true};
  },{phase,doc});
  result.passes.push(state);
 }finally{await context.close();}
}
fs.writeFileSync(path.join(out,'storage.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({status:'PASS',...result}));
