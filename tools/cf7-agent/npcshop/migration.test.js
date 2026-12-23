'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const root = path.resolve(__dirname, '../../..');
const scope = require('../../workbench-live-e2e/material-shop/scope-manifest');
const files = require('../../workbench-live-e2e/shop-shared/production-closure');

test('material-shop producers include shared static and dynamic modules, without the old NPC runner', () => {
    const dependencies = scope.sharedProducerDescriptors(root).map(d => d.relativePath);
    for (const name of ['common','protocol','shared-adapter','passive-recorder','production-closure']) {
        const file = 'tools/workbench-live-e2e/shop-shared/' + name + '.js';
        assert(dependencies.includes(file), file);
        require(path.join(root, file));
    }
    assert(!dependencies.some(f => f.includes('/workbench-live-e2e/npc/')));
    const {CONTINUATION_PROGRAM_FILES:program} = require('../../workbench-live-e2e/material-shop/finalize-clone-release');
    assert.deepEqual(program, [...new Set(program)].sort());
    for (const file of program) assert(fs.existsSync(path.join(root,file)), file);
    for (const entry of ['journey-verifier','candidate-lifecycle','run-live-journey','applicability']) {
        require('../../workbench-live-e2e/material-shop/' + entry);
    }
});

test('material-shop inventories actual NPC resources without freezing unrelated build counts', () => {
    const resources = files.productionFiles(root);
    const paths = new Set(resources.map(f => f.relativePath));
    for (const p of ['launcher/web/modules/npcshop.js','launcher/web/modules/npcshop-runtime.js',
        'launcher/web/modules/npcshop-secondary-pages.js','launcher/src/Tasks/NpcShopTask.cs',
        'scripts/asLoader.swf','scripts/asLoaderLogic.swf','scripts/asLoaderShared.swf',
        'data/shops/npcs/厨师.json','data/shops/npcs/前治安官.json','data/items/消耗品_药剂.xml']) {
        assert(paths.has(p), p);
    }
    assert.equal(paths.size, resources.length);
});

test('shared adapter retains all five partial-start and clone-preservation cases', async () => {
    const suite = require('../../workbench-live-e2e/shop-shared/test-lifecycle');
    assert.deepEqual(await suite.run(), {passed:5,total:5});
});

test('the historical entry rejects old arguments without launching or issuing a receipt', () => {
    const {spawnSync} = require('node:child_process');
    const old = path.join(root,'tools/workbench-live-e2e/npc/bootstrap.js');
    for (const args of [['--check'],['--verify-bundle','old'],['--allow-isolated-commit']]) {
        const result = spawnSync(process.execPath,[old,...args],{encoding:'utf8',windowsHide:true});
        assert.equal(result.status,2);
        assert.equal(result.stdout,'');
        assert.match(result.stderr,/RETIRED.*NOT_ADMITTED/);
    }
});

test('material-shop can still validate a sealed transcript and reject a modified event', () => {
    const common = require('../../workbench-live-e2e/shop-shared/common');
    const t = common.sealEvents([{observedAt:'2026-01-01T00:00:00.000Z',tradeToken:'example'}]);
    assert.notEqual(t.events[0].tradeToken,'example');
    assert.equal(common.verifyEventChain(t).length,1);
    t.events[0].sequence++;
    assert.throws(() => common.verifyEventChain(t));
});
