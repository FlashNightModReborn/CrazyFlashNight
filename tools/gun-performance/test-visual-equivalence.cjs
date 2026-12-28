'use strict';
// node tools/gun-performance/test-visual-equivalence.cjs [--baseline] [--table <path>]
// The default gate needs no history. --baseline also runs the pre-migration
// AS2 classes from Git and reports the exact dressup and fields on a mismatch.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {createRuntime} = require('../cfn-396/as2-source-runtime');
const {loadVisuals,file} = require('./test-visual-fixture.cjs');
const skins = Object.keys(require('../../data/gun-atlas/atlas.v1.json').dressups).sort();
const ids = process.argv.includes('--baseline') ? skins.filter(x=>!Object.hasOwn(require('./coating-variants.json'),x)) : skins;
const baseline = '3fcaa83b480';
const tableFlag=process.argv.indexOf('--table');
const table=tableFlag<0 ? file : process.argv[tableFlag+1];
assert.ok(table && !table.startsWith('--'),'--table requires a gun-performance.txt path');

function embedded() {
    const rt = createRuntime({sourceRef:baseline});
    const load = name => rt.load('scripts/类定义/org/flashNight/arki/unit/Action/Shoot/'+name+'.as');
    for (const letter of 'ABCDEFGHIJKLMN') load('GunSeriesPage'+letter);
    for (const letter of 'ABCD') load('GunAtlasWave'+letter);
    for (const name of ['GunSeries','GunAtlasPilot','GunModSockets','GunCasePolicy']) load(name);
    return rt.context;
}

// structuredClone preserves explicit undefined (e.g. six socket widths)
// across the two VMs. JSON serialization would delete those properties.
function sample(c,id) {
    const p=c.GunAtlasPilot.get(id);
    assert.equal(p?.dressupId,id,id+' profile');
    assert.equal(c.GunAtlasPilot.get(id),p,id+' profile cache');
    assert.equal(c.GunSeries.get(id),p.series?p:null,id+' dispatch');
    // resolve() memoizes on the profile, so snapshot the pristine object first.
    const profile=structuredClone(p);
    const cases=c.GunCasePolicy.get(id);
    assert.equal(c.GunCasePolicy.get(id),cases,id+' case cache');
    const sockets=c.GunModSockets.resolve(p);
    assert.equal(c.GunModSockets.resolve(p),sockets,id+' socket cache');
    const mount={};
    c.GunModSockets.tune(id,mount);
    return {profile,cases:structuredClone(cases),mount,sockets:structuredClone(sockets)};
}

function checkReplacement(c) {
    // Reinstall changed rows in this VM only. A bound profile retains its old
    // sockets. A fresh lookup must not inherit any decoded object from it.
    const targets=['枪-手枪-OPDW17EXS','枪-长枪-OPDW17EXL'];
    const bound=targets.map(id=>{
        const p=c.GunAtlasPilot.get(id);
        const upper=c.GunModSockets.resolve(p).upper;
        const silent=!!c.GunCasePolicy.get(id)?.silent;
        const config=c.GunAtlasPilot.tuning(id);
        return {p,upper,next:upper==='mag'?'root':'mag',silent,config};
    });
    const lines=fs.readFileSync(table,'utf8').split('\n');
    for (const {p,next,silent} of bound) {
        const id=p.dressupId;
        const index=lines.findIndex(line=>line.startsWith(id+'\t'));
        assert.ok(index>0,id);
        const parts=lines[index].split('\t');
        const mount=parts[3]==='-' ? {} : JSON.parse(parts[3]);
        parts[3]=JSON.stringify({...mount,upper:next});
        parts[4]=silent?'-':'!';
        lines[index]=parts.join('\t');
    }
    assert.equal(c.GunVisualData.install(lines.join('\n')),true);
    for (const {p,upper,next,silent,config} of bound) {
        const id=p.dressupId, fresh=c.GunAtlasPilot.get(id);
        assert.notEqual(fresh,p,id+' new profile');
        assert.equal(c.GunModSockets.resolve(p).upper,upper,id+' bound sockets');
        assert.equal(c.GunModSockets.resolve(fresh).upper,next,id+' new sockets');
        assert.equal(!!c.GunCasePolicy.get(id)?.silent,!silent,id+' new casing');
        if (config) assert.notEqual(c.GunAtlasPilot.tuning(id),config,id+' new tuning object');
    }
}

const old=process.argv.includes('--baseline') ? embedded() : null;
const rt=createRuntime(), current=loadVisuals(rt,table);
const counts={profiles:ids.length,series:0,legacy:0,cuts:0,cases:0,silent:0,mount:0,sockets:0,tuning:0};
const headerParses=fs.readFileSync(table,'utf8').split('\n',1)[0].split('\t').length===3?1:0;
assert.equal(rt.allocation.JSON||0,headerParses,'only an optional header can decode at install');
assert.equal(current.GunVisualData.inspect().count,ids.length);
for (const id of ids) {
    const raw=current.GunVisualData.record(id);
    const row=sample(current,id);
    if (old) assert.deepEqual(row,sample(old,id),id+' vs '+baseline);
    assert.equal(raw.kind,row.profile.series?'S':'L',id+' kind');
    if (raw.kind==='L') assert.deepEqual(row.profile,JSON.parse(raw.body),id+' legacy JSON');
    assert.deepEqual(row.mount,raw.mount==='-'?{}:JSON.parse(raw.mount),id+' mount JSON');
    const tuning=current.GunAtlasPilot.tuning(id);
    assert.equal(current.GunAtlasPilot.tuning(id),tuning,id+' tuning cache');
    assert.deepEqual(structuredClone(tuning),raw.tuning==='-'?null:JSON.parse(raw.tuning),id+' tuning JSON');
    assert.equal(!row.cases,raw.cases==='-',id+' default case');
    assert.equal(!!row.cases?.silent,raw.cases==='!',id+' silent case');
    if (row.cases && !row.cases.silent)
        assert.equal(row.cases.kind+'|'+row.cases.弹壳,raw.cases,id+' case fallback');
    if (row.profile.series) counts.series++; else counts.legacy++;
    counts.cuts+=row.profile.cuts.length;
    if (row.cases) counts.cases++;
    if (row.cases?.silent) counts.silent++;
    if (Object.keys(row.mount).length) counts.mount++;
    if (row.sockets) counts.sockets++;
    if (tuning) counts.tuning++;
}
assert.equal(counts.sockets,ids.length);
assert.equal(rt.allocation.JSON,headerParses+counts.legacy+counts.mount+counts.tuning,'one parse per JSON field');
if (old) assert.deepEqual(counts,{profiles:386,series:347,legacy:39,cuts:826,cases:125,silent:66,
    mount:101,sockets:386,tuning:386});
checkReplacement(current);
console.log(JSON.stringify({passed:true,baseline:old?baseline:null,counts,replacements:2,
    scope:'AS2 source in Node, no Flash runtime or rendering'}));
