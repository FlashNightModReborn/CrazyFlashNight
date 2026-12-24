import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';import {build} from 'esbuild';
const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'../..');
// Replace only the module loader boundary; execute the production wrapper's control flow.
const bundle=await build({stdin:{contents:fs.readFileSync(path.join(root,'launcher/web/modules/bookshelf/original/player.js'),'utf8'),resolveDir:root},bundle:true,format:'iife',write:false,plugins:[{name:'controlled-mount',setup(b){
 b.onResolve({filter:/^\/swf2es\/backend\.js$/},()=>({path:'backend',namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const mountOriginal = options => window.fixture.mount(options);',loader:'js'}));
}}]});
const turn=()=>new Promise(resolve=>setImmediate(resolve));let checks=0;
const check=(v,label)=>{assert(v,label);checks++;};
function environment(){
 const origin='https://cf7-originals.local',session='11111111-1111-4111-8111-111111111111',handlers=new Map(),messages=[],calls=[];
 let resolveMount,rejectMount,resolveManifest,blockManifest=false;
 const mounting=new Promise((resolve,reject)=>{resolveMount=resolve;rejectMount=reject;});
 const instance={pause:async()=>calls.push('pause'),play:async()=>calls.push('play'),dispose:async()=>{calls.push('dispose');return {};}};
 const parent={postMessage:data=>messages.push(data)},document={visibilityState:'visible',hasFocus:()=>false,addEventListener(){},getElementById:()=>({})};
 const fixture={mount(options){fixture.options=options;calls.push('mount');return mounting;}};
 const context={URL,AbortController,parent,document,location:{origin,pathname:'/player/local/cf1-cn/player.html',hash:'#'+session+'/swf2es'},setInterval:()=>1,clearInterval(){},
  fetch:async url=>{
   if(url.endsWith('manifest.json')){if(blockManifest){blockManifest=false;await new Promise(r=>resolveManifest=r);}return {ok:true,json:async()=>({chapter:1,language:'cn',swfFileName:'cf1-cn.swf',movieIdentityUrl:origin+'/player/local/cf1-cn/cf1-cn.swf',backends:{swf2es:'candidate'},movieUrl:origin+'/session/'+session+'/movie.swf',baseUrl:origin+'/session/'+session+'/exes/'})};}
   return {ok:true,arrayBuffer:async()=>new ArrayBuffer(8)};
  }};
 context.window={fixture,addEventListener:(name,callback)=>handlers.set(name,callback)};
 vm.runInNewContext(bundle.outputFiles[0].text,context);
 return {handlers,messages,calls,fixture,instance,resolveMount,rejectMount,blockManifest(){blockManifest=true;},resolveManifest(){resolveManifest();},
  command(action){handlers.get('message')({source:parent,origin:'https://overlay.local',data:{channel:'bookshelf-original.v1',session,action}});}};
}
{
 const e=environment();await turn();check(e.calls.includes('mount'),'the mount is genuinely pending');
 e.handlers.get('blur')();check(e.fixture.options.isPaused(),'blur during mount is retained independently of ready');
 e.resolveMount(e.instance);await turn();
 check(e.messages.length===1&&e.messages[0].state==='paused','a background completion never announces playing first');
 check(!e.calls.includes('play')&&e.calls.includes('pause'),'a background completion does not activate or focus the player');
 e.command('dispose');await turn();check(e.messages.at(-1).state==='disposed','normal initialized disposal acknowledges completion');
}
{
 const e=environment();await turn();let abortSeen=false;
 e.fixture.options.signal.addEventListener('abort',()=>{abortSeen=true;});
 e.command('dispose');await turn();
 check(abortSeen&&!e.messages.some(m=>m.state==='disposed'),'loading disposal waits for the mounting resource owner after abort');
 e.rejectMount(Error('cleanup_failed'));await turn();
 check(e.messages.some(m=>m.state==='error'&&m.error==='cleanup_failed'),'mounting cleanup error is not swallowed by disposed state');
 check(e.messages.at(-1).state==='disposed'&&e.messages.at(-1).error==='cleanup_failed','the same cleanup result reaches the exact disposal acknowledgment');
}
{
 const e=environment();await turn();e.resolveMount(e.instance);await turn();
 e.command('pause');await turn();const start=e.messages.length;
 e.blockManifest();e.command('play');await turn();e.handlers.get('blur')();e.resolveManifest();await turn();await turn();
 check(e.messages.slice(start).every(m=>m.state==='paused'),'a play delayed by manifest cannot report playing or steal focus after a later blur');
 e.command('dispose');await turn();
}
console.log(JSON.stringify({status:'PASS',checks,scope:'production wrapper with controlled async mount/lease/cleanup boundaries; no real player claim'}));
