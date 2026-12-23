'use strict';
// Fault injection around the actual runner source. This proves ownership and
// cancellation, not Flash semantics or GPU memory reclamation.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync(process.argv[2] || require('node:path').join(__dirname, 'runner.js'), 'utf8')
    .replace(/^import .*?;\s*$/gm, '');
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return {promise,resolve}; };
const settle = () => new Promise(resolve => setImmediate(resolve));
function harness({delayView = false, delayLibraries = false, failStart = false, throwingDestroy = false} = {}) {
    const events = {}, objects = [], packets = [], draw = deferred(), library = deferred(), raf = new Map();
    const hashes = [...source.matchAll(/\['([^']+)', \[(\d+),'([a-f0-9]{64})'\]\]/g)];
    const identity = new Map(hashes.map((m,i) => [m[1], i]));
    function owner(type) { const value = {type, destroyed:0}; objects.push(value); return value; }
    class FakeVm {
        constructor() { this.owner=owner('vm'); }
        async loadLibraries() { if (delayLibraries) await library.promise; }
        destroy() { this.owner.destroyed++; }
    }
    class FakeView {
        constructor() {
            this.owner=owner('view'); this.canvas={};
            this.drawerReady=delayView ? draw.promise : Promise.resolve();
            this.gl={getParameter:()=>null,bindFramebuffer:()=>{},readPixels:()=>{},getError:()=>0,NO_ERROR:0,isContextLost:()=>false};
        }
        render() { if(this.owner.destroyed) throw Error('render after destroy'); }
        destroy() { this.owner.destroyed++; if(throwingDestroy) throw Error('injected destroy failure'); }
    }
    class FakePlayer {
        constructor(bytes, scripting, avm) {
            this.owner=owner('player'); this.vm=scripting || avm;
            this.root={currentFrame:1,playing:true}; this.frameRate=30;
            this.swf={frameCount:Number(hashes[bytes[0]]?.[2] || 19)};
        }
        async start() { if(failStart) throw Error('injected start failure'); }
        destroy() { this.owner.destroyed++; this.vm?.destroy(); }
        tick() { this.root.currentFrame++; }
    }
    const port={onmessage:null,closed:false,postMessage:m=>packets.push(m),close(){this.closed=true;}};
    const parent={};
    vm.runInNewContext(source, {
        Avm1:FakeVm, Scripting:FakeVm, Player:FakePlayer, RenderView:FakeView,
        createCodegen:()=>({}), builtinLibrary:{}, playerglobalLibrary:{}, setMixerMix:()=>{},
        window:{addEventListener:(event,handler)=>{events[event]=handler;}},parent,
        document:{body:{appendChild:()=>{}}}, console:{error:()=>{},warn:()=>{}},
        AbortController, URL, Uint8Array, ArrayBuffer, Map, Set,
        WebAssembly:{compile:async()=>({})},
        crypto:{subtle:{digest:async(_,bytes)=>Uint8Array.from(Buffer.from(hashes[new Uint8Array(bytes)[0]][3],'hex')).buffer}},
        fetch:async url=>({ok:true,arrayBuffer:async()=>Uint8Array.of(identity.get(decodeURIComponent(url).split('/').pop().replace(/\.swf$/,'')) || 0).buffer}),
        requestAnimationFrame:fn=>{const key=raf.size+1;raf.set(key,fn);return key;},cancelAnimationFrame:key=>raf.delete(key),
    });
    const start=data=>events.message({source:parent,origin:'https://overlay.local',ports:[port],data});
    const send=data=>port.onmessage?.({data});
    return {events,objects,packets,port,raf,draw,library,start,send};
}
async function run() {
    const cases = [
        ['prepared-stop',{},async h=>{h.start({event:'prepare'});await settle();h.send({event:'stop'});}],
        ['prepared-pagehide',{},async h=>{h.start({event:'prepare'});await settle();h.events.pagehide();}],
        ['pending-renderer', {delayView:true},async h=>{h.start({movie:'故障转场',volume:40});await settle();h.send({event:'stop'});h.draw.resolve();}],
        ['pending-avm2-library',{delayLibraries:true},async h=>{h.start({movie:'前线基地过场动画_AS3',volume:40});await settle();h.send({event:'stop'});h.library.resolve();}],
        ['start-failure',{failStart:true},async h=>{h.start({movie:'故障转场',volume:40});}],
        ['destroy-failure',{throwingDestroy:true},async h=>{h.start({event:'prepare'});await settle();h.send({event:'stop'});}],
    ];
    const results=[];
    for (const [name,options,act] of cases) {
        const h=harness(options);
        let error=null;
        try {
            await act(h);await settle();await settle();
            assert(h.objects.length>0,'negative control did no work');
            assert(h.objects.every(o=>o.destroyed===1),'not exactly once: '+JSON.stringify(h.objects));
            assert.equal(h.raf.size,0,'pending animation callback');
            const before=h.objects.length;
            h.send({event:'play',movie:'故障转场',volume:40});h.send({event:'tick',target:2});
            await settle();assert.equal(h.objects.length,before,'late event resurrected a player');
            assert(!h.packets.some(m=>m.event==='ended'),'cancel/failure cannot claim natural completion');
        } catch(e) { error=e.message; }
        results.push({name,status:error?'FAIL':'PASS',error});
    }
    console.log(JSON.stringify({suite:'stage-motion-lifecycle',evidence:'production-source-with-fault-injected-owners',results},null,2));
    if(results.some(r=>r.status==='FAIL'))process.exitCode=1;
}
run().catch(e=>{console.error(e);process.exitCode=1;});
