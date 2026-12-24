import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';

// Fault injection around the production adapter, not a player/Steam/durability substitute.
const here=path.dirname(fileURLToPath(import.meta.url)), temp=fs.mkdtempSync(path.join(os.tmpdir(),'cfn526-book-lifecycle-'));
const stubs={
 '@swf2es/codegen':'export async function createCodegen(){return {};}',
 '@swf2es/player':`
 export class Avm1 {constructor(c,o){this.options=o;this.input={keyIsDown:k=>globalThis.__fixture.keys.has(k)};globalThis.__fixture.avm=this;}releaseKeys(){globalThis.__fixture.keys.clear();}}
 export class Player {constructor(b,x,avm){this.avm=avm;this.width=800;this.height=600;this.frameRate=30;this.stage={};this.pointer={handle:()=>globalThis.__fixture.events.push('pointer-up')};}
 async start(){await this.avm.options.moduleCache.get('a'.repeat(64));}
 setActive(a){globalThis.__fixture.events.push('active:'+a);if(!a)globalThis.__fixture.keys.clear();}
 destroy(){globalThis.__fixture.events.push('player-destroy');this.avm.options.storage.set('sample',new Uint8Array([7]));if(globalThis.__fixture.playerThrows)throw Error('destroy fault');}
 focusHighlight(){} contextMenu(){return [];} advance(){}
 }
 export function bindKeyboard(){return ()=>{globalThis.__fixture.events.push('keyboard-release');if(globalThis.__fixture.unbindThrows)throw Error('unbind fault');};}
 export function bindTextInput(){return {sync(){},destroy(){globalThis.__fixture.events.push('text-release');}};}
 export function bindActivation(){return ()=>globalThis.__fixture.events.push('activation-release');}
 `,
 '@swf2es/player/scene':`export class RenderView {setViewport(){}render(){}bindPointer(){return ()=>globalThis.__fixture.events.push('pointer-release');}destroy(){globalThis.__fixture.events.push('view-destroy');}}`
};
try{
 const target=path.join(temp,'backend.mjs');
 await build({entryPoints:[path.join(here,'backend.js')],outfile:target,bundle:true,platform:'browser',format:'esm',plugins:[{name:'fault-boundaries',setup(b){
  b.onResolve({filter:/^@swf2es\//},a=>({path:a.path,namespace:'fault'}));
  b.onLoad({filter:/.*/,namespace:'fault'},a=>({contents:stubs[a.path],loader:'js'}));
 }}]});
 const {mountOriginal}=await import(pathToFileURL(target));
 const data=new Uint8Array([1,2,3]),hash=createHash('sha256').update(data).digest('hex');
 globalThis.location={pathname:'/player/local/cf1-cn/player.html'};
 globalThis.ResizeObserver=class{observe(){}disconnect(){__fixture.events.push('observer-release');}};
 globalThis.cancelAnimationFrame=()=>__fixture.events.push('raf-release');globalThis.requestAnimationFrame=()=>1;
 globalThis.addEventListener=globalThis.removeEventListener=()=>{};
 const element=()=>({style:{},appendChild(){},replaceChildren(){__fixture.events.push('children-release');},remove(){__fixture.events.push('menu-release');},addEventListener(){},removeEventListener(){},focus(){},contains(){return false;}});
 globalThis.document={createElement:element,body:element()};
 let checks=0;
 const ok=(v,label)=>{assert(v,label);checks++;};
 for(const fault of ['none','quota','unbind','destroy','revoke']){
  globalThis.__fixture={events:[],keys:new Set([39,69]),unbindThrows:fault==='unbind',playerThrows:fault==='destroy'};
  const values=new Map();
  globalThis.window={addEventListener(){},removeEventListener(){},AudioContext:class{constructor(){this.state='running';}suspend(){__fixture.events.push('audio-pause');return Promise.resolve();}resume(){return Promise.resolve();}close(){__fixture.events.push('audio-close');return Promise.resolve();}},localStorage:{
   getItem:k=>values.get(k)??null,removeItem:k=>values.delete(k),setItem(k,v){if(fault==='quota'&&k.endsWith('sample'))throw Error('quota');values.set(k,v);}}};
  globalThis.fetch=async url=>url.endsWith('manifest.json')?{ok:true,json:async()=>({version:'0.1.66',movieSha256:hash,moduleKey:'a'.repeat(64)})}:{ok:true,arrayBuffer:async()=>new Uint8Array([0,97,115,109,1,0,0,0]).buffer};
  const signals=new AbortController(),failures=[];
  const instance=await mountOriginal({data,info:{chapter:1,language:'cn',backends:{swf2es:'candidate'},movieSha256:hash,movieIdentityUrl:'https://cf7-originals.local/player/local/cf1-cn/cf1-cn.swf'},session:'11111111-1111-4111-8111-111111111111',container:{...element(),clientWidth:800,clientHeight:600},onError:c=>failures.push(c),onBack(){},signal:signals.signal});
  await instance.play();
  new window.AudioContext();
  if(fault==='unbind'){
   await assert.rejects(instance.pause(),/unbind fault/);
   ok(__fixture.keys.size===0&&__fixture.events.includes('audio-pause'),'pause fault still clears keys and pauses audio');
   ok(__fixture.events.includes('pointer-release')&&__fixture.events.filter(e=>e==='pointer-up').length===3,'one input release fault cannot skip pointer cleanup');
  }
  const result=await instance.dispose({save:fault!=='revoke'});
  ok(instance.inspectLifecycle().disposed&&__fixture.keys.size===0,'disposal clears actual adapter key state');
  for(const owner of ['text-release','activation-release','observer-release','player-destroy','audio-close','view-destroy','children-release'])ok(__fixture.events.includes(owner),fault+' releases '+owner);
  if(fault==='quota'||fault==='revoke')ok(result.error==='storage_unavailable','dispose reports rejected auto-flush even after its disposed latch');
  else if(fault==='destroy')ok(result.error==='cleanup_failed','destroy exception is observable');
  else ok(result.error===undefined,'normal disposal has no invented save receipt');
  let denied=false;try{__fixture.avm.options.storage.set('late',new Uint8Array([9]));}catch{denied=true;}ok(denied,'retired player cannot persist a late callback');
  const count=__fixture.events.length;await instance.dispose();ok(__fixture.events.length===count,'repeated disposal releases each owner only once');
 }
 console.log(JSON.stringify({status:'PASS',checks,scope:'production backend with injected player/browser faults; not real-player qualification'}));
}finally{fs.rmSync(temp,{recursive:true,force:true});}
