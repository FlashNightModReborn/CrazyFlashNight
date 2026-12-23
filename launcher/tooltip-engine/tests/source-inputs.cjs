'use strict';
// Test-only source reader. Expected values come from authored XML (saxes), never
// from TooltipCatalog.compile or a captured candidate output. Literal fixtures
// in test-tooltip-catalog.cjs independently exercise the normalization rules.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { SaxesParser } = require('../../scripts/node_modules/saxes');
const repo = path.resolve(__dirname, '../../..');
const array = value => value == null ? [] : Array.isArray(value) ? value : [value];
function readSources(compiler) {
    const sources = {};
    for (const file of compiler.lists) sources[file] = fs.readFileSync(path.join(repo, file), 'utf8');
    for (const file of compiler.sourcePaths(sources)) sources[file] = fs.readFileSync(path.join(repo, file), 'utf8');
    return sources;
}
function value(text) {
    if (!text.trim()) return '';
    if (/^\s*[-+]?0x[\da-f]+\s*$/i.test(text)) return parseInt(text, 16);
    if (/^\s*[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?\s*$/i.test(text)) return Number(text);
    if (['true', 'True', 'TRUE'].includes(text)) return true;
    if (['false', 'False', 'FALSE'].includes(text)) return false;
    return text;
}
function xml(text) {
    const parser = new SaxesParser();
    const stack = [];
    let result;
    parser.on('opentag', tag => stack.push({ name: tag.name, attributes: tag.attributes, children: [], text: '' }));
    parser.on('text', text => { if (stack.length) stack.at(-1).text += text; });
    parser.on('cdata', text => { if (stack.length) stack.at(-1).text += text; });
    parser.on('closetag', () => {
        const node = stack.pop();
        let parsed;
        if (!node.children.length && node.text.trim()) parsed = value(node.text);
        else if (!node.children.length && !Object.keys(node.attributes).length) parsed = '';
        else {
            parsed = Object.fromEntries(Object.entries(node.attributes).map(([k, v]) => [k, value(v)]));
            for (const [key, child] of node.children) {
                if (Object.hasOwn(parsed, key)) parsed[key] = array(parsed[key]).concat([child]);
                else parsed[key] = child;
            }
            if (node.text.trim()) parsed.null = value(node.text);
        }
        if (stack.length) stack.at(-1).children.push([node.name, parsed]);
        else result = parsed;
    });
    parser.write(text).close();
    return result;
}
function records(sources, directory, key) {
    return array(xml(sources[directory + '/list.xml']).items).flatMap(file => {
        const source = directory + '/' + file;
        return array(xml(sources[source])[key]).map(row => ({ source, row }));
    });
}
function expectFields(actual, expected, where) {
    if (expected && typeof expected === 'object') {
        assert.ok(actual && typeof actual === 'object', where + ': missing object');
        assert.equal(Array.isArray(actual), Array.isArray(expected), where + ': array shape');
        if (Array.isArray(expected)) assert.equal(actual.length, expected.length, where + ': array length');
        for (const [key, child] of Object.entries(expected)) {
            if (key.startsWith('__')) continue;
            // Uppercase legacy text fields undergo a second, separately tested
            // HTML decoding pass; ordinary authored descriptions compare here.
            if (key === 'Description' || key === 'MaterialDetail') {
                assert.equal(typeof actual[key], 'string', where + '.' + key);
                continue;
            }
            expectFields(actual[key], child, where + '.' + key);
        }
    } else assert.equal(actual, expected, where);
}
function assertCurrentSources(sources, compiled) {
    const { payload, duplicateItems } = compiled;
    const itemRows = records(sources, 'data/items', 'item');
    const firstItems = new Map(), shadowRows = [];
    for (const entry of itemRows) {
        const first = firstItems.get(entry.row.name);
        if (first) shadowRows.push({ ...entry, first });
        else firstItems.set(entry.row.name, entry);
    }
    assert.deepEqual(Object.keys(payload.items), [...firstItems.keys()], 'current item identities / first-source order');
    for (const [name, { source, row }] of firstItems) {
        const { id, balance, ...visible } = row;
        expectFields(payload.items[name], visible, source + ' / ' + name);
        assert.equal(Object.hasOwn(payload.items[name], 'id'), false, source + ' / ' + name + ': internal id leaked');
        assert.equal(Object.hasOwn(payload.items[name], 'balance'), false, source + ' / ' + name + ': balance leaked');
    }
    // Existing conflicting shadows are debt, not required content. Removing or
    // deduplicating either is allowed; additional conflicting shadows are not.
    // These are the two conflicts present at 2065e89fcb9c, not a required roster.
    const shadows = new Map([
        ['小F头部', ['data/items/防具_0-19级.xml', 'data/items/防具_20-39级.xml']],
        ['三戈戟二型', ['data/items/武器_刀_镰刀.xml', 'data/items/武器_刀_长柄.xml']]
    ]);
    assert.deepEqual(Array.from(duplicateItems, x => x.name), shadowRows.map(x => x.row.name), 'current duplicate source identities');
    const visibleRow = ({ id, balance, ...row }) => row;
    for (const { source, row, first } of shadowRows) {
        // Conflict classification is based on independent source rows. A lost or
        // incorrect compiler duplicate diagnostic must not grant an exemption.
        if (isDeepStrictEqual(visibleRow(first.row), visibleRow(row))) continue;
        const known = shadows.get(row.name);
        assert.ok(known && known[0] === first.source && known[1] === source,
            'new conflicting item: ' + row.name + ' / ' + first.source + ', ' + source + '; reconcile the authored definitions; rerun node --test tools/test-tooltip-catalog.cjs');
        shadows.delete(row.name);
    }
    const modRows = records(sources, 'data/items/equipment_mods', 'mod');
    assert.deepEqual(Object.keys(payload.mods), modRows.map(x => x.row.name), 'current mod identities / source order');
    for (const { source, row } of modRows) {
        const projected = payload.mods[row.name], where = source + ' / ' + row.name;
        for (const key of ['name', 'description', 'use', 'lifecycle', 'subweapon', 'skill'])
            if (row[key] !== undefined) expectFields(projected[key], row[key], where + '.' + key);
        for (const key of ['flat', 'override', 'merge', 'curve', 'lockOverride'])
            if (row.stats?.[key] !== undefined) expectFields(projected.stats[key], row.stats[key], where + '.stats.' + key);
        for (const [sourceKey, targetKey] of [['provideTags', 'provideTagDict'], ['requireTags', 'requireTagDict'],
            ['excludeBulletTypes', 'excludeBulletTypeDict'], ['requireBulletTypes', 'requireBulletTypeDict']]) {
            if (!row[sourceKey]) continue;
            const words = [...new Set(String(row[sourceKey]).split(',').map(x => x.trim()).filter(Boolean))];
            assert.deepEqual(Object.keys(projected[targetKey]), words, where + '.' + targetKey);
            for (const word of words) assert.equal(projected[targetKey][word], true, where + '.' + targetKey + '.' + word);
        }
    }
    const bullets = xml(sources['data/items/bullets_cases.xml']);
    const named = array(bullets.bullet).filter(row => typeof row.displayname === 'string' && row.displayname.trim());
    const explicit = new Map(named.map(row => [row.name.trim(), row.displayname.trim()]));
    const expectedNames = new Map(explicit);
    for (const template of array(bullets.chainTemplate)) for (const row of named) {
        if (!Object.hasOwn(row, 'chainUnit') || !template.prefix) continue;
        const name = template.prefix.trim() + '-' + row.name.trim();
        if (!expectedNames.has(name)) expectedNames.set(name, row.displayname.trim());
    }
    assert.deepEqual(Object.keys(payload.bulletDisplayNames).sort(), [...expectedNames.keys()].sort(), 'current bullet display identities');
    for (const [name, label] of expectedNames)
        assert.equal(payload.bulletDisplayNames[name], label, 'data/items/bullets_cases.xml / ' + name + ': source displayname / explicit override');
}
module.exports = { readSources, xml, records, expectFields, assertCurrentSources, repo };
