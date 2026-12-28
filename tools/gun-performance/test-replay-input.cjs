'use strict';
// Run the exact production control-mask and session-ownership branches,
// leaving engine input, bridge transport and AVM1 key mapping as ports.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'../..',name),'utf8');
const as=read('scripts/类定义/org/flashNight/neur/Server/AgentHarnessService.as');
const timer=read('scripts/通信/通信_fs_帧计时器.as');
const branch=as.match(/function syncRootFlag\(\):Void\s*\{([^}]+)\}/);
assert(branch && branch[1].includes('__gunReplaySlot'));
const bind=new Function('_root','_bound','_boundSlot',branch[1]);
const start=timer.indexOf('var mask:Number = this.readControlMask(控制对象);');
const end=timer.indexOf('if (passive) this.projectBattleDoorControl(',start);
assert(start>=0 && end>start);
const merge=as.match(/function mergeControlMask\([^)]*\):Number\s*\{([\s\S]*?)\n    }/);
assert(merge && as.includes('static function ensureR1GatePointerFixture'));
const merger=new Function('_root','unit','raw','virtualMask',merge[1]);
const body=timer.slice(start,end).replace(/:Number\b/g,'')
    .replace('org.flashNight.neur.Server.AgentHarnessService.mergeControlMask(', 'merger(_root,');
assert(body.includes('merger(_root,'));
const run=new Function('merger','return function(_root,控制对象,passive){'+body+'\nreturn mask;}')(merger);
const slot='cf7_agent_guns_123456789abc',other='cf7_agent_152_b29';
let checks=0;
for(const active of [true,false]) for(const current of [other,slot,slot+'a',null])
for(const id of [other,slot,'x'+slot,'']) for(const passive of [false,true])
for(const connected of [false,true]) for(const raw of [0,1,5,64,255])
for(const virtual of [0,2,5,128,255]){
    const unit={},root={savePath:current},bridge={sampleMask(u,f){
        assert.equal(u,unit);assert.equal(f,72);calls++;return virtual;
    }};
    let calls=0;
    if(connected)root._agentHarnessBridge=bridge;
    bind(root,active,id);
    const input=active && connected && !passive;
    const exclusive=input && id===slot && current===slot;
    const mask=run.call({readControlMask(){return raw;},当前帧数:72},root,unit,passive);
    assert.equal(mask,exclusive ? virtual : input ? raw|virtual : raw);
    assert.equal(calls,Number(input));
    assert.equal(unit.__gunIsolatedTicks|0,Number(exclusive));
    assert.equal(unit.__gunIgnoredFrames|0,Number(exclusive && !!(raw & ~virtual)));
    bind(root,false,'');
    assert.equal(root.__gunReplaySlot,'');
    assert.equal(run.call({readControlMask(){return 64;}},root,unit,false),64);
    checks++;
}
console.log('PASS replay ownership and physical-input conflicts',checks);
