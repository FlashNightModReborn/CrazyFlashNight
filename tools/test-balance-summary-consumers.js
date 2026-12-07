'use strict';

// Test-only envelope builders. Every decision below is made by a production
// consumer; no second balanceSummary validator is implemented here.
const assert = require('node:assert/strict');
const path = require('node:path');

function projectedItem(summary) {
    const item = {
        name:'summary.contract', displayName:'摘要合同样本', icon:'summary.contract',
        majorType:'武器', use:'长枪', actionType:'', weaponType:'步枪',
        setId:'', setName:'', setOrder:0, itemKind:'equipment', quantity:1,
        enhancementLevel:0, maxEnhancementLevel:13, isMaxEnhancement:false,
        tierSlotAvailable:false, tierSlotUsed:false, modSlotCapacity:1,
        modSlotUsed:0, modSlots:[], modMeta:null, rarity:''
    };
    if (summary !== undefined) item.balanceSummary = summary;
    return item;
}

function catalogItem(summary) {
    const item = {
        idx:0, id:'summary.contract', item:'summary.contract', type:'合同夹具', price:1,
        displayname:'摘要合同样本', majorType:'武器', subType:'步枪', actionType:'',
        weaponType:'步枪', setId:'', setName:'', setOrder:0, level:1,
        icon:'summary.contract', maxQuantity:1
    };
    if (summary !== undefined) item.balanceSummary = summary;
    return item;
}

function createConsumerProbes(repo) {
    const moduleAt = name => require(path.join(repo, 'launcher/web/modules', name));
    const Inventory = moduleAt('inventory-runtime.js');
    const Shop = moduleAt('kshop-runtime.js').KShopProtocol;
    const Cards = moduleAt('workbench-primitives.js').ItemCard;
    return [
        { name:'InventoryRuntime.isValidItemProjection',
            accept:summary => Inventory.isValidItemProjection(projectedItem(summary)) },
        { name:'KShopProtocol.sanitizeCatalog', accept:summary => {
            const result = Shop.sanitizeCatalog([catalogItem(summary)]);
            if (result && summary !== undefined) {
                assert.notStrictEqual(result[0].balanceSummary, summary, 'catalog must clone summary');
                assert.deepEqual(result[0].balanceSummary, summary, 'catalog must preserve summary values');
            }
            return !!result;
        } },
        { name:'WorkbenchPrimitives.ItemCard.normalizeBalanceSummary', accept:summary => {
            const result = Cards.normalizeBalanceSummary({balanceSummary:summary});
            if (result) {
                assert.notStrictEqual(result, summary, 'presentation must clone summary');
                assert.deepEqual(result, summary, 'presentation must preserve summary values');
            }
            return !!result;
        } }
    ];
}

function assertSample(probes, id, summary, expected) {
    for (const probe of probes) {
        assert.equal(probe.accept(summary), expected,
            `${id}: ${probe.name}: balanceSummary ${JSON.stringify(summary)} expected ${expected ? 'accept' : 'reject'}`);
    }
}

function runContractChecks(probes) {
    let cases = 0;
    const sample = weightLayers => ({state:'confirmed', weightLayers, formula:1, level:30});
    for (const value of [-1000000,-1,-0.5,-0.25,0,0.5,1,1.5,2,2.1,2.3,3.5,1000000]) {
        assertSample(probes, `legal weightLayers=${value}`, sample(value), true); cases++;
    }
    for (const value of [-1000000.0001,1000000.0001,NaN,Infinity,-Infinity,'1.5',true,null,{},[]]) {
        assertSample(probes, `illegal weightLayers=${String(value)}`, sample(value), false); cases++;
    }
    for (const level of [0,2147483647]) {
        assertSample(probes, `legal level=${level}`, {...sample(0.5), level}, true); cases++;
    }
    for (const level of [-1,0.5,2147483648,NaN,Infinity,'1',true,null]) {
        assertSample(probes, `illegal level=${String(level)}`, {...sample(0.5), level}, false); cases++;
    }
    for (const formula of [0,2,'1',true,null,NaN,Infinity]) {
        assertSample(probes, `illegal formula=${String(formula)}`, {...sample(0.5), formula}, false); cases++;
    }
    for (const state of ['unresolved','review','confirmed ',null,1]) {
        assertSample(probes, `illegal state=${String(state)}`, {...sample(0.5), state}, false); cases++;
    }
    for (const key of Object.keys(sample(0.5))) {
        const value = sample(0.5); delete value[key];
        assertSample(probes, `missing ${key}`, value, false); cases++;
    }
    for (const value of [null,{},[],{...sample(0.5),auditRef:'private'},
        {...sample(0.5),displayIssue:'balance_summary_invalid'}]) {
        assertSample(probes, 'invalid summary shape', value, false); cases++;
    }
    // Missing optional summary is valid for wire items. The presenter has no
    // badge to show, so its null result is intentional rather than a rejection.
    for (const probe of probes.slice(0,2)) assert.equal(probe.accept(undefined), true, `${probe.name}: absent summary`);
    return {cases, consumers:probes.map(probe => probe.name), assertions:cases * probes.length + 2};
}

if (require.main === module) {
    const repo = path.resolve(__dirname, '..');
    console.log(JSON.stringify(runContractChecks(createConsumerProbes(repo))));
}

module.exports = {createConsumerProbes, assertSample, runContractChecks};
