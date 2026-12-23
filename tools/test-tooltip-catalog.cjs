'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadCompiler } = require('./tooltip-catalog.cjs');
const compiler = loadCompiler();
const { readSources, assertCurrentSources } = require('../launcher/tooltip-engine/tests/source-inputs.cjs');
const texts = readSources(compiler);
const base = compiler.compile(texts);
const plain = (value) => JSON.parse(JSON.stringify(value));
const file = 'data/crafting/tooltip-fixture.json';
const [product, material, unrelated] = Object.keys(base.payload.items);
function changeRecipe(material) {
    return {
        ...texts,
        'data/crafting/list.xml': '<root><list>tooltip-fixture</list></root>',
        [file]: JSON.stringify([{ name: product, recipeId: 'test.source-upgrade', materials: [material] }])
    };
}
test('only displayed recipe fields change identity; whitespace and editor line endings do not', () => {
    const windows = Object.fromEntries(
        Object.entries(texts).map(([name, text]) => [name, text.replace(/\r?\n/g, '\r\n')])
    );
    assert.equal(JSON.stringify(compiler.compile(windows).payload), JSON.stringify(base.payload));
    const recipeSources = changeRecipe(material + '#3');
    const changed = compiler.compile(recipeSources).payload;
    const formatted = { ...recipeSources, [file]: '\uFEFF' + JSON.stringify(JSON.parse(recipeSources[file]), null, 4) };
    assert.equal(JSON.stringify(compiler.compile(formatted).payload), JSON.stringify(changed));
    assert.equal(changed.recipes[product].materials.find((r) => r.name === material).value, 3);
    assert.equal(compiler.archive(changed.items), compiler.archive(base.payload.items));
    assert.equal(base.payload.skills, undefined);
});
test('bad reference identifies its source and field; checkout can keep unrelated item explanations', () => {
    const invalid = changeRecipe('不存在的布料#3');
    const error = /tooltip-fixture\.json.*test\.source-upgrade.*materials\[\d+\].*不存在的布料/;
    assert.throws(() => compiler.compile(invalid), error);
    const checkout = compiler.compile(invalid, true);
    assert.match(checkout.diagnostic, error);
    assert.equal(checkout.payload.recipesUnavailable, true);
    assert.equal(checkout.payload.recipeTargets[product], true);
    assert.equal(checkout.payload.recipeTargets[unrelated], undefined);
    assert.equal(checkout.payload.items[unrelated].displayname, base.payload.items[unrelated].displayname);
    assert.equal(Object.keys(checkout.payload.recipes).length, 0);
    const brokenJson = compiler.compile({ ...invalid, [file]: '[' }, true);
    assert.equal(brokenJson.payload.recipesUnavailable, true);
    assert.equal(brokenJson.payload.recipeTargets, undefined);
});
function fixture(items = '<item><name>sample</name><data><level>7</level></data></item>', mods = '') {
    return {
        'data/items/list.xml': '<root><items>fixture.xml</items></root>',
        'data/items/fixture.xml': '<items>' + items + '</items>',
        'data/items/equipment_mods/list.xml': '<root><items>fixture.xml</items></root>',
        'data/items/equipment_mods/fixture.xml': '<mods>' + mods + '</mods>',
        'data/crafting/list.xml': '<root/>',
        'data/enemy_properties/list.xml': '<root/>',
        'data/equipment/equipment_config.xml': '<root><EquipmentConfig><LevelStatList><Level index="0">0</Level><Level index="1">1</Level></LevelStatList></EquipmentConfig></root>',
        'data/items/bullets_cases.xml': '<bullets/>'
    };
}
test('current authored identities and fields project faithfully; legacy duplicate cleanup is permitted', () => {
    assertCurrentSources(texts, base);
    for (const names of Object.values(base.payload.recipesUsing))
        assert.deepEqual(plain(names), Array.from(new Set(names)).sort());
    assert.deepEqual(plain(base.payload.obtainRecords), {});
});
test('independent XML examples preserve duplicate priority, enumeration and mod normalization', () => {
    const first = '<item><name>sample</name><id>99</id><balance>private</balance><data><level>7</level><skillmultipliers><first>1</first><second>2</second><third>3</third></skillmultipliers></data></item>';
    const source = fixture(first + first + '<item><name>sample</name><data><level>9</level></data></item>',
        '<mod><name>test</name><provideTags>mount-A, mount-B,mount-A</provideTags><stats><percentage><power>25</power></percentage><override><hitBehavior><type>grayGooEtch</type><delayFrames>55</delayFrames><detonationCrumble>2</detonationCrumble></hitBehavior></override><useSwitch><use><name>long</name><percentage><power>40</power></percentage><override><hitBehavior><profileId>first</profileId></hitBehavior></override></use><use><override><hitBehavior><profileId>fallback</profileId></hitBehavior></override></use></useSwitch></stats></mod>');
    const result = compiler.compile(source), p = result.payload;
    assert.deepEqual(plain(result.duplicateItems), [{name:'sample',same:true},{name:'sample',same:false}]);
    assert.equal(p.items.sample.data.level, 7);
    assert.deepEqual(Object.keys(p.items.sample.data.skillmultipliers), ['third','second','first']);
    assert.equal(p.items.sample.id, undefined);
    assert.equal(p.items.sample.balance, undefined);
    assert.deepEqual(plain(p.mods.test.provideTagDict), {'mount-A':true,'mount-B':true});
    assert.equal(p.mods.test.stats.percentage.power, .25);
    const etch = p.mods.test.stats.override.hitBehavior;
    assert.deepEqual([etch.type, etch.delayFrames, etch.detonationCrumble], ['grayGooEtch', 55, 2]);
    const branches = p.mods.test.stats.useSwitch.useCases;
    assert.deepEqual(plain(branches.map(r => r.override.hitBehavior.profileId)), ['first','fallback']);
    assert.equal(branches[0].percentage.power, .4);
    assert.equal(branches[0].lookupDict.long, true);
    assert.equal(branches[1]._isDefault, true);
    assert.throws(() => compiler.compile(fixture(undefined, '<mod><name>conflict</name></mod><mod><name>conflict</name></mod>')), /duplicate mod conflict/);
});
test('XML scalar, entities, attributes, repeated nodes, unknown expressions and data boundaries', () => {
    const f = 'data/items/fixture.xml';
    function append(xml) { return fixture(xml); }
    const p = compiler.compile(
        append(
            '<item><name>trial</name><x>0</x><x>-3.5</x><flag>TRUE</flag><space>   </space><attr k="2"/><Description>&amp;lt;b&amp;gt;甲\n乙</Description><description>&amp;lt;</description><literal>&amp;#13;</literal></item>'
        )
    ).payload.items.trial;
    assert.deepEqual(plain(p.x), [0, -3.5]);
    assert.equal(p.flag, true);
    assert.equal(p.space, '');
    assert.equal(p.attr.k, 2);
    assert.equal(p.Description, '<b>甲\n乙');
    assert.equal(p.description, '&lt;');
    assert.equal(p.literal, '&#13;');
    assert.throws(() => compiler.compile(append('<item><CaseSwitch/></item>')), /CaseSwitch/);
    assert.throws(() => compiler.compile(append('<item><n>1e999</n></item>')), /Non-finite/);
    assert.throws(
        () =>
            compiler.sourcePaths({ ...fixture(), 'data/items/list.xml': '<root><items>../bad.xml</items></root>' }),
        /invalid entry/
    );
    assert.throws(() => compiler.compile({ ...fixture(), [f]: '<!DOCTYPE x><x/>' }), /DTD/);
});
test('bullet display inheritance and explicit overrides use independent authored examples', () => {
    const source = fixture();
    const bulletFile = 'data/items/bullets_cases.xml';
    source[bulletFile] = '<bullets><chainTemplate><prefix>chain-A</prefix></chainTemplate><chainTemplate><prefix>chain-B</prefix></chainTemplate><bullet><name>pierce</name><displayname>Authored label</displayname><chainUnit/></bullet><bullet><name>ordinary</name></bullet></bullets>';
    const map = compiler.compile(source).payload.bulletDisplayNames;
    assert.equal(map.pierce, 'Authored label');
    assert.equal(map['chain-A-pierce'], 'Authored label');
    assert.equal(map['chain-B-pierce'], 'Authored label');
    assert.equal(map.ordinary, undefined);
    const appendBullet = xml => ({ ...source, [bulletFile]: source[bulletFile].replace('</bullets>', xml + '</bullets>') });
    const overridden = compiler.compile(appendBullet('<bullet><name>chain-A-pierce</name><displayname>Explicit override</displayname></bullet>')).payload.bulletDisplayNames;
    assert.equal(overridden['chain-A-pierce'], 'Explicit override');
    assert.equal(overridden['chain-B-pierce'], 'Authored label');
    assert.throws(() => compiler.compile(appendBullet('<bullet><name>pierce</name><displayname>Conflicting label</displayname></bullet>')), /conflicting displayname/);
});
