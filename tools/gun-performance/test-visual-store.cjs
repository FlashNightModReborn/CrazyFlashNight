'use strict';
// Execute production AS2 logic. File callbacks, wall clock and adjacent S9
// loaders are controlled here; actual Flash I/O is covered by the native host.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {createRuntime} = require('../cfn-396/as2-source-runtime');
const {file,loadStore} = require('./test-visual-fixture.cjs');
const resource = 'data/weapon-animations/gun-performance.txt';

function environment({badPath=false, rejected=false}={}) {
    const rt = createRuntime(), c = rt.context, store = loadStore(rt);
    const requests = [], messages = [], loads = [];
    let clock = 100;
    c.getTimer = () => clock;
    c._root._url = 'file:///fixture/CrazyFlashNight/Cf6ActorAppearanceNativeHost.swf';
    c.PathManager = {
        initialize(url) { assert.equal(url,c._root._url); },
        resolvePath(name) { assert.equal(name,resource); return badPath ? null : 'file:///fixture/'+name; }
    };
    c.LoadVars = class {
        load(url) {
            assert.equal(url,'file:///fixture/'+resource);
            const fn = this.onData;
            requests.push({loader:this,deliver:raw => fn.call(this,raw)});
            return !rejected;
        }
    };
    c._root.server.sendServerMessage = msg => messages.push(msg);
    c._root.__boot = {recordLoad(...args){loads.push(args);}};
    return {rt,c,store,requests,messages,loads,advance(ms){clock+=ms;}};
}

const first = '枪-手枪-测试 A', second = '枪-长枪-测试 B';
const legacy = [first,'L','{"dressupId":"'+first+'"}','{}','!','{"x":1}'];
const series = [second,'S','box|1,2|3,4|none,1,2','-','普通子弹|金属弹壳','-'];
function table(...rows) {
    return 'CF7GUN1\t'+rows.length+'\n'+rows.map(row => row.join('\t')+'\n').join('');
}
const sample = table(legacy,series);
const invalid = [
    null,undefined,123,'','\ufeff'+sample,sample.replace('GUN1','GUN2'),sample.slice(0,-1),
    sample+'\n',table(),table(legacy,legacy),table(series,legacy),table(legacy,series.slice(0,-1)),
    ...['1','3','-2','02','2.0','2e0','0x2','2\t','65536'].map(n => sample.replace('\t2\n','\t'+n+'\n')),
    ...[[0,'__proto__'],[0,'枪-'],[0,second+'\r'],[1,'X'],[2,'box|1|2'],[2,'box|1||3'],
        [2,'box|1|2|'],[3,'[]'],[4,'A|'],[4,'|B'],[4,'A|B|C'],[4,''],[5,'bad'],[6,'extra']]
        .map(([i,value]) => {
            const bad = series.slice(); bad[i] = value;
            return table(legacy,bad);
        }),
    sample.replace(legacy[2],'not-json')
];

function testInstall() {
    const {rt,store,requests} = environment();
    assert.ok(!store.ready() && !store.settled());
    assert.equal(store.record(first),null);
    assert.equal(store.install('broken'),false);
    assert.equal(store.install(sample),true);
    assert.equal(rt.allocation.JSON || 0,0,'JSON decoding must stay lazy');
    const row = store.record(first);
    assert.deepEqual({...row},{kind:'L',body:legacy[2],mount:'{}',cases:'!',tuning:'{"x":1}'});
    assert.equal(store.record(second).cases,series[4]);
    row.profile = {cached:true};
    const snapshot = JSON.stringify(store.inspect());
    assert.ok(!snapshot.includes(first) && !snapshot.includes('cached'));
    for (const bad of invalid) {
        assert.equal(store.install(bad),false,String(bad));
        assert.equal(store.record(first),row);
        assert.equal(JSON.stringify(store.inspect()),snapshot);
    }
    for (const id of [null,0,undefined,'constructor','__proto__','枪-未知']) assert.equal(store.record(id),null);
    for (const bad of ['-','[]','{broken}','{"x":}','{"k":3}{}',null]) assert.equal(store.json(bad),null);
    assert.deepEqual({...store.json('{}')},{});
    assert.equal(store.json(row.tuning).x,1);
    assert.equal(store.json(row.body).dressupId,first);
    assert.ok(store.install(sample.replaceAll('\n','\r\n')));
    assert.equal(store.inspect().generation,2);
    assert.notEqual(store.record(first),row);
    assert.equal(store.record(first).profile,undefined);
    assert.ok(store.install(table(series)));
    assert.equal(store.record(first),null);
    assert.equal(store.inspect().count,1);
    store.preload();
    assert.equal(requests.length,0);
}

function testSubRules() {
    const {store,rt} = environment();
    const pack = ext => sample.replace('\n','\t'+JSON.stringify(ext)+'\n');
    const base = {mode:'reload',bullet:'榴弹',reserve:'榴弹弹药',casing:'榴弹弹壳'};
    const fixed = {...base,skin:'枪-长枪-固定',x:-1.2,y:7};
    const silent = {mode:'none',bullet:'射线',reserve:'电池'};
    assert.equal(store.subweapon('下挂'),null);
    assert.ok(store.install(pack({sub:{下挂:base,固定:fixed,射线:silent}})));
    assert.equal(rt.allocation.JSON,1);
    const saved = store.subweapon('下挂');
    assert.deepEqual({...saved},base);
    assert.deepEqual({...store.subweapon('固定')},fixed);
    assert.equal(store.subweapon('射线').mode,'none');
    assert.equal(store.subweapon('constructor'),null);
    for (const ext of [null,'',[],{}, {sub:[]},{sub:{}},{sub:{下挂:base},bad:{}},
        ...[null,[],{}, {...base,mode:'none'}, {...base,mode:'launch'}, {...base,reserve:0},
            {...base,bullet:''},{...base,casing:''},{...base,x:4},{...base,skin:fixed.skin},
            {...fixed,x:'7'}, {...fixed,skin:7}, {...fixed,y:null}].map(rule=>({sub:{下挂:rule}}))]) {
        assert.equal(store.install(pack(ext)),false,JSON.stringify(ext));
        assert.equal(store.subweapon('下挂'),saved);
    }
    assert.equal(store.install(pack({sub:{下挂:base}}).replace('{"sub":','{bad:')),false);
    assert.equal(store.install(pack({sub:{下挂:silent}}).replace('box|','|')),false);
    assert.equal(store.subweapon('下挂'),saved);
    assert.ok(store.install(pack({sub:{下挂:silent}}).replaceAll('\n','\r\n')));
    assert.equal(store.subweapon('下挂').mode,'none');
    assert.equal(store.subweapon('固定'),null);
    assert.ok(store.install(sample));
    assert.equal(store.subweapon('下挂'),null);
}

function testFailure(reason) {
    const {store,requests,messages,loads,advance} = environment({badPath:reason==='path',rejected:reason==='rejected'});
    store.preload();
    const request = requests[0];
    if (reason==='read') request.deliver(undefined);
    if (reason==='format') request.deliver(sample.slice(0,-1));
    if (reason==='timeout') {
        advance(4999);
        assert.equal(store.settled(),false);
        advance(1);
    }
    assert.ok(store.settled() && !store.ready());
    assert.equal(store.inspect().error,reason);
    if (request) {
        assert.equal(request.loader.onData,null);
        request.deliver(sample);
    }
    store.preload();
    assert.equal(requests.length,reason==='path' ? 0 : 1);
    assert.equal(store.record(first),null);
    assert.equal(store.inspect().generation,0);
    assert.equal(messages.length,1);
    assert.match(messages[0],new RegExp('error='+reason+'$'));
    assert.deepEqual(loads,[[resource,0,0]]);
}

function testLateCallback() {
    const {store,requests,advance} = environment();
    store.preload();
    advance(5001);
    requests[0].deliver(sample);
    assert.equal(store.inspect().error,'timeout','timeout also applies before the next boot tick');
    const active = environment();
    active.store.preload();
    assert.ok(active.store.install(table(series)));
    active.requests[0].deliver(sample);
    assert.equal(active.store.record(first),null,'pending I/O cannot overwrite an explicit install');
}

// Drive S9 through the actual production methods, with unrelated dependencies settled.
function testBoot(succeed) {
    const {rt,c,store,requests,advance,messages} = environment();
    const Sequencer = rt.load('scripts/类定义/org/flashNight/boot/BootSequencer.as');
    let lightsReady = false;
    c.LightProfilesLoader = {start(){},settled:()=>lightsReady};
    c.CraftingListLoader = {getInstance:()=>({loadCraftingList:ok=>ok({}),getCategoryOrder:()=>[]})};
    c.MaterialCatalogLoader = {getInstance:()=>({loadMaterialCatalog:ok=>ok({})})};
    c.ArenaDropRulesLoader = {getInstance:()=>({loadArenaDropRules:ok=>ok({})})};
    c._root.shops = {fixture:{}};
    c._root.kshop_list = rt.plain([{id:'fixture'}]);
    c._root.__boot = {mapDomainReady:true,enemyPropertiesReady:true,itemDataReady:true,
        legacyMaterialDictionaryReady:true,equipmentModReady:true,shopCatalogReady:true,
        kshopCatalogReady:true,materialSourceIndexReady:true};
    const boot = new Sequencer({removeMovieClip(){}});
    boot.state = Sequencer.S_CRAFTING;
    boot.step();
    lightsReady = succeed;
    boot.step();
    assert.equal(boot.state,Sequencer.S_CRAFTING);
    assert.equal(requests.length,1);
    if (succeed) {
        advance(63);
        requests[0].deliver(sample);
        assert.equal(store.inspect().elapsedMs,63);
    } else {
        advance(5000);
        boot.step();
        assert.equal(store.inspect().error,'timeout');
        assert.equal(boot.state,Sequencer.S_CRAFTING,'lighting still pending');
        lightsReady = true;
    }
    boot.step();
    assert.equal(boot.state,Sequencer.S_HANDOFF);
    assert.equal(store.ready(),succeed);
    c._root.play = ()=>{};
    boot.step();
    assert.equal(c._root.__boot,undefined);
    requests[0].deliver(table(series));
    assert.equal(store.record(first)!=null,succeed,'handoff and late I/O preserve the settled result');
    assert.equal(messages.filter(m=>m.startsWith('[GunVisualData]')).length,1);
}

function testProduction() {
    const raw = fs.readFileSync(file,'utf8');
    const {store,requests,rt} = environment();
    store.preload();
    store.preload();
    assert.equal(requests.length,1);
    requests[0].deliver(raw);
    assert.ok(store.settled() && store.ready());
    assert.equal(store.inspect().count,405);
    assert.equal(rt.allocation.JSON,1,'only the short header extension is decoded eagerly');
    const {sub} = JSON.parse(raw.split('\n')[0].split('\t')[2]);
    assert.equal(Object.keys(sub).length,21);
    for (const [name,rule] of Object.entries(sub)) assert.deepEqual({...store.subweapon(name)},rule);
    const counts = {L:0,S:0};
    for (const line of raw.trimEnd().split(/\r?\n/).slice(1)) {
        const [id,kind,body,mount,cases,tuning] = line.split('\t');
        const row = store.record(id);
        assert.equal(store.record(id),row);
        assert.deepEqual({...row},{kind,body,mount,cases,tuning},id);
        counts[kind]++;
    }
    assert.deepEqual(counts,{L:39,S:366});
    return counts;
}

testInstall();
testSubRules();
for (const reason of ['path','rejected','read','format','timeout']) testFailure(reason);
testLateCallback();
testBoot(true);
testBoot(false);
console.log('GunVisualData source tests passed',testProduction(),{invalid:invalid.length});
