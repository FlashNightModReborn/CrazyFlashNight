'use strict';
const assert=require('assert/strict'),path=require('path');
const {verifyPilotSaveUniverse,verifyRuntimeSlot}=require('./run-candidate');
const {canonicalJson,sha256Text}=require('../workbench-live-e2e/kshop/common');
const slot='bookrun_0123456789abcdef01234567';
const entry=(name,sha='a')=>({kind:'json',locator:'root:saves/slots-v1/'+name+'.json',sha256:sha.repeat(64),bytes:10,regularFile:true,exactRealPath:true});
function universe(artifacts){
    const payload={schema:'workbench-live-e2e.kshop.save-universe.v2',root:path.resolve(__dirname,'../..'),appDataRoot:path.resolve(__dirname),excludedTargetSlot:'cf7_agent_intro_prologue_1107',artifacts:artifacts.slice().sort((a,b)=>a.locator.localeCompare(b.locator))};
    return {...payload,capturedAt:new Date().toISOString(),setSha256:sha256Text(canonicalJson(payload))};
}
const before=universe([entry('real')]);
const verified=(...slots)=>({ok:true,allowedCreated:slots.map(slot=>({
    slot,exactOrigin:before.excludedTargetSlot,path:path.join(before.root,'saves','slots-v1',slot+'.json'),sha256:'a'.repeat(64)
}))});
assert.throws(()=>verifyPilotSaveUniverse(before,universe([entry('real'),entry(slot)]),slot),/verified child/);
assert.throws(()=>verifyPilotSaveUniverse(before,universe([entry('real'),entry(slot,'c')]),slot,verified(slot)),{code:'save_universe_collateral_changed'});
for(const relative of [slot+'.tombstone','.history/'+slot+'/receipt.json','book-checkpoints/'+slot+'/A01.ckpt']) {
    const extra={...entry(slot),kind:'save',locator:'root:saves/slots-v1/'+relative};
    const evidence=verified(slot);
    const after=universe([entry('real'),extra]);
    assert.throws(()=>verifyPilotSaveUniverse(before,after,slot,evidence),{code:'save_universe_collateral_changed'});
    evidence.allowedCreated.push({...evidence.allowedCreated[0],path:path.join(before.root,'saves','slots-v1',relative)});
    assert.equal(verifyPilotSaveUniverse(before,after,slot,evidence).affiliatedNewArtifacts.length,1);
    assert.throws(()=>verifyPilotSaveUniverse(after,after,slot,evidence),/existed before/);
    evidence.allowedCreated[1].sha256='b'.repeat(64);
    assert.throws(()=>verifyPilotSaveUniverse(before,after,slot,evidence),{code:'save_universe_collateral_changed'});
}
// A matching filename, digest and even a forged exemption cannot admit a legacy path.
for(const relative of [slot+'.json',slot+'.tombstone','.history/'+slot+'/receipt.json','book-checkpoints/'+slot+'/A01.ckpt']) {
    const old={...entry(slot),kind:relative===slot+'.json'?'json':'save',locator:'root:saves/'+relative};
    const inventory=universe([entry('real'),old]), evidence=verified(slot);
    evidence.allowedCreated[0].path=path.join(before.root,'saves',relative);
    assert.throws(()=>verifyPilotSaveUniverse(before,inventory,slot,evidence),{code:'save_universe_collateral_changed'});
    assert.throws(()=>verifyPilotSaveUniverse(inventory,inventory,slot,evidence),/existed before/);
}
const sol={...entry(slot),kind:'sol',locator:'appdata:objects/'+slot+'.sol'};
assert.throws(()=>verifyPilotSaveUniverse(before,universe([entry('real'),sol]),slot,verified(slot)),{code:'save_universe_collateral_changed'});
assert.equal(verifyPilotSaveUniverse(before,universe([entry('real'),entry(slot)]),slot,verified(slot)).artifactCount,1);
assert.throws(()=>verifyPilotSaveUniverse(before,universe([entry('real','b'),entry(slot)]),slot,verified(slot)),{code:'save_universe_collateral_changed'});
assert.throws(()=>verifyPilotSaveUniverse(before,universe([entry('real'),entry(slot),entry('foreign')]),slot,verified(slot)),{code:'save_universe_collateral_changed'});
assert.throws(()=>verifyPilotSaveUniverse(universe([entry('real'),entry(slot)]),universe([entry('real'),entry(slot)]),slot),/existed before/);
const corrupted=universe([entry('real'),entry(slot)]);corrupted.artifacts[0].bytes++;
assert.throws(()=>verifyPilotSaveUniverse(before,corrupted,slot),/digest changed/);
console.log('Pilot save protection: exact new affiliated slot allowed; existing slot, collateral writes/additions and tampered evidence rejected. No save files written.');
// A closed stdin previously left the candidate alive with an abandoned clone
// lease. Reject it before a run directory or clone can be created.
const fs=require('fs'),cp=require('child_process'),crypto=require('crypto');
const root=path.resolve(__dirname,'../..'),runs=path.join(root,'tmp/workbench-live-e2e/stage-intro');
const beforeRuns=fs.existsSync(runs)?fs.readdirSync(runs).sort():[];
const loaderHash=crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'scripts/asLoader.swf'))).digest('hex');
const child=cp.spawnSync(process.execPath,[path.join(__dirname,'run-candidate.js'),'--execute-isolated-candidate','--allow-clone-book-writes',
    '--candidate-root',root,'--expected-asloader-sha256',loaderHash,'--seed-slot','cf7_agent_fixture'],{stdio:['ignore','pipe','pipe'],encoding:'utf8'});
assert.equal(child.status,1);assert.match(child.stderr,/interactive console is required/);
assert.deepEqual(fs.existsSync(runs)?fs.readdirSync(runs).sort():[],beforeRuns);
console.log('Noninteractive startup rejected before run-directory or clone mutation.');
assert.equal(verifyRuntimeSlot({saveRuntime:{loaded:true,savePath:'cf7_agent_fixture'}},'cf7_agent_fixture',slot),'cf7_agent_fixture');
assert.equal(verifyRuntimeSlot({saveRuntime:{loaded:true,savePath:slot}},'cf7_agent_fixture',slot),slot);
assert.throws(()=>verifyRuntimeSlot({saveRuntime:{loaded:true,savePath:'crazyflasher7_saves0'}},'cf7_agent_fixture',slot),/outside the owned/);
assert.throws(()=>verifyRuntimeSlot({saveRuntime:{loaded:false,savePath:'cf7_agent_fixture'}},'cf7_agent_fixture',slot),/outside the owned/);
console.log('Runtime observation/shutdown refuses a foreign or unloaded save slot.');
const second='bookrun_abcdef0123456789abcdef01';
const twoSlots=[slot,second];
assert.equal(verifyPilotSaveUniverse(before,universe([entry('real'),entry(slot),entry(second)]),twoSlots,verified(...twoSlots)).artifactCount,1);
assert.throws(()=>verifyPilotSaveUniverse(before,universe([entry('real'),entry(slot)]),[slot,slot]),/Malformed/);
assert.throws(()=>verifyPilotSaveUniverse(before,universe([entry('real'),entry(slot)]),[slot,'real']),/Malformed/);
assert.throws(()=>verifyPilotSaveUniverse(universe([entry('real'),entry(second)]),universe([entry('real'),entry(slot),entry(second)]),twoSlots),/existed before/);
assert.equal(verifyRuntimeSlot({saveRuntime:{loaded:true,savePath:second}},'cf7_agent_fixture',twoSlots),second);
assert.throws(()=>verifyRuntimeSlot({saveRuntime:{loaded:true,savePath:'bookrun_111111111111111111111111'}},'cf7_agent_fixture',twoSlots),/outside/);
const parse=require('./run-candidate').parse;
const baseArgs=['--execute-isolated-candidate','--allow-clone-book-writes','--candidate-root',root,'--expected-asloader-sha256',loaderHash,'--seed-slot','cf7_agent_fixture'];
assert.notEqual(parse(baseArgs).slot,parse(baseArgs).slot);
assert.equal(parse([...baseArgs,'--book-target','cf6-sting.type61']).routeId,'type61');
assert.throws(()=>parse([...baseArgs,'--book-target','__proto__']),/reviewed/);
console.log('Bounded reentry inventory rejects duplicate, existing and foreign slots; route selection remains closed.');
