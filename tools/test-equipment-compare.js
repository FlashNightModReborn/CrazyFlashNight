'use strict';

const assert = require('assert');
const EquipmentCompare = require('../launcher/web/modules/equipment-compare.js');

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

test('isValidCompareStats accepts closed 19-key whitelist and rejects unknown/invalid fields', () => {
    assert.strictEqual(EquipmentCompare.isValidCompareStats({
        power: 120, defence: 45, interval: 180, bullet: 12, reqLevel: 20
    }), true);
    assert.strictEqual(EquipmentCompare.isValidCompareStats({}), false);
    assert.strictEqual(EquipmentCompare.isValidCompareStats({ unknownKey: 1 }), false);
    assert.strictEqual(EquipmentCompare.isValidCompareStats({ power: NaN }), false);
    assert.strictEqual(EquipmentCompare.isValidCompareStats({ power: '120' }), false);
    assert.strictEqual(EquipmentCompare.isValidCompareStats({ bullet: '普通弹' }), false);
    assert.strictEqual(EquipmentCompare.isValidCompareStats({ reqLevel: -1 }), false);
    assert.strictEqual(EquipmentCompare.isValidCompareStats({ reqLevel: 10.5 }), false);
    assert.strictEqual(EquipmentCompare.isValidCompareStats({ reqLevel: 2147483648 }), false);
    assert.strictEqual(EquipmentCompare.isValidCompareStats({ toString: 1 }), false);
    assert.strictEqual(EquipmentCompare.isValidCompareStats({ constructor: 1 }), false);
});

test('compare computes signed deltas with correct polarity (higher vs lower better + neutral reqLevel)', () => {
    const current = {
        name: '旧步枪',
        presentation: {
            displayName: '旧步枪',
            enhancementLevel: 5,
            tierSlotUsed: true,
            modSlotCapacity: 3,
            modSlotUsed: 2,
            compareStats: { power: 100, capacity: 30, interval: 220, weight: 8, reqLevel: 15, bullet: 10 }
        }
    };
    const candidate = {
        name: '新步枪',
        presentation: {
            displayName: '新步枪',
            enhancementLevel: 3,
            tierSlotUsed: false,
            modSlotCapacity: 2,
            modSlotUsed: 1,
            compareStats: { power: 135, capacity: 25, interval: 160, weight: 6.5, reqLevel: 25, bullet: 18 }
        }
    };
    const res = EquipmentCompare.compare(current, candidate, { maxDeltas: 6 });
    assert(res, 'comparison produced');
    assert.strictEqual(res.hasCurrent, true);
    const byKey = Object.fromEntries(res.deltas.map(d => [d.key, d]));
    assert.strictEqual(byKey.power.label, '威力');
    assert.strictEqual(byKey.power.text, '+35');
    assert.strictEqual(byKey.power.tone, 'up');
    assert.strictEqual(byKey.capacity.text, '-5');
    assert.strictEqual(byKey.capacity.tone, 'down');
    assert.strictEqual(byKey.interval.label, '射击间隔');
    assert.strictEqual(byKey.interval.text, '-60ms');
    assert.strictEqual(byKey.interval.tone, 'up', 'shorter interval is better');
    assert.strictEqual(byKey.weight.label, '重量');
    assert.strictEqual(byKey.weight.text, '-1.5kg');
    assert.strictEqual(byKey.weight.tone, 'up', 'lighter weight is better');
    assert.strictEqual(byKey.reqLevel.text, '15→25');
    assert.strictEqual(byKey.reqLevel.tone, 'neutral');
    assert.strictEqual(byKey.bullet.label, '子弹威力');
    assert.strictEqual(byKey.bullet.text, '+8');
    assert.strictEqual(byKey.bullet.tone, 'up');

    const noteKinds = res.notes.map(n => n.kind);
    assert(noteKinds.includes('enhancement'));
    assert(noteKinds.includes('tier'));
    assert(noteKinds.includes('mods'));
});

test('compare projects empty slot preview and authoritative 61-type emergency injection states cleanly', () => {
    const cand = {
        presentation: {
            displayName: '61式胸甲',
            enhancementLevel: 6,
            compareStats: { defence: 240, hp: 500 }
        }
    };
    const res = EquipmentCompare.compare(null, cand, {
        compareEmergency: true,
        candidateEmergencySupported: true,
        candidateEmergency: { v: 1, enabled: true, physicalSlot: 0, itemKey: '医疗包', status: 'authorized' }
    });
    assert.strictEqual(res.hasCurrent, false);
    assert.strictEqual(res.deltas.length, 2);
    assert.strictEqual(res.deltas[0].text, '240');
    assert(res.notes.some(n => n.kind === 'emergency' && n.text.includes('已授权(医疗包)') && n.tone === 'up'));

    // Unconfigured 61-type chest must NOT be falsely reported as enabled.
    const unauthRes = EquipmentCompare.compare(
        { presentation: { displayName: '旧胸甲', compareStats: { defence: 200 } } },
        cand,
        {
            compareEmergency: true,
            currentEmergencySupported: false,
            currentEmergency: null,
            candidateEmergencySupported: true,
            candidateEmergency: { v: 1, enabled: false, physicalSlot: -1, itemKey: '', status: 'disabled' }
        }
    );
    assert(unauthRes.notes.some(n => n.kind === 'emergency' && n.text.includes('不支持 → 未启用') && n.tone === 'neutral'));

    // Missing projection distinguishes from authorized.
    const missingProj = EquipmentCompare.compare(
        { presentation: { displayName: '旧61式', compareStats: { defence: 200 } } },
        cand,
        {
            compareEmergency: true,
            currentEmergencySupported: true,
            currentEmergency: { v: 1, enabled: true, physicalSlot: 0, itemKey: '红药', status: 'authorized' },
            candidateEmergencySupported: true,
            candidateEmergency: null
        }
    );
    assert(missingProj.notes.some(n => n.kind === 'emergency' && n.text.includes('待同步') && n.tone === 'warn'));

    // AS2 item_changed status must show '已启用(药剂变更)', NOT '未启用'.
    const itemChanged = EquipmentCompare.compare(
        { presentation: { displayName: '旧61式', compareStats: { defence: 200 } } },
        cand,
        {
            compareEmergency: true,
            currentEmergencySupported: true,
            currentEmergency: { v: 1, enabled: true, physicalSlot: 0, itemKey: '红药', status: 'item_changed' },
            candidateEmergencySupported: true,
            candidateEmergency: { v: 1, enabled: true, physicalSlot: 1, itemKey: '医疗包', status: 'authorized' }
        }
    );
    assert(itemChanged.notes.some(n => n.kind === 'emergency' && n.text.includes('已启用(药剂已变更)') && n.text.includes('已授权(医疗包)')));

    // Drug authorization change on two authorized chests.
    const drugChange = EquipmentCompare.compare(
        { presentation: { displayName: '旧61式', compareStats: { defence: 200 } } },
        cand,
        {
            compareEmergency: true,
            currentEmergencySupported: true,
            currentEmergency: { v: 1, enabled: true, physicalSlot: 0, itemKey: '红药', status: 'authorized' },
            candidateEmergencySupported: true,
            candidateEmergency: { v: 1, enabled: true, physicalSlot: 1, itemKey: '纳米注射剂', status: 'authorized' }
        }
    );
    assert(drugChange.notes.some(n => n.kind === 'emergency' && n.text.includes('红药') && n.text.includes('纳米注射剂')));
});

test('compare never synthesizes 0 for omitted compareStats keys on either side and returns null on disjoint keys', () => {
    const cur = { presentation: { displayName: '旧步枪', compareStats: { power: 80, reqLevel: 30 } } };
    const candMissingAll = { presentation: { displayName: '新步枪' } };
    assert.strictEqual(EquipmentCompare.compare(cur, candMissingAll), null);

    // Two valid compareStats with zero overlapping keys must NOT emit false 'equal' note.
    const disjointA = { presentation: { displayName: '近战刀', compareStats: { knifepower: 120 } } };
    const disjointB = { presentation: { displayName: '头盔', compareStats: { defence: 80 } } };
    assert.strictEqual(EquipmentCompare.compare(disjointA, disjointB), null);

    const candPartial = { presentation: { displayName: '新步枪', compareStats: { power: 95 } } };
    const res = EquipmentCompare.compare(cur, candPartial);
    assert.strictEqual(res.deltas.length, 1);
    assert.strictEqual(res.deltas[0].key, 'power');
    assert.strictEqual(res.deltas[0].text, '+15');
});

test('compare degrades gracefully when compareStats absent', () => {
    assert.strictEqual(EquipmentCompare.compare({ presentation: { displayName: 'A' } }, { presentation: { displayName: 'B' } }), null);
    const sameStats = EquipmentCompare.compare(
        { presentation: { displayName: 'A', compareStats: { power: 50 } } },
        { presentation: { displayName: 'B', compareStats: { power: 50 } } }
    );
    assert(sameStats && sameStats.notes[0].kind === 'equal');
});

let passed = 0;
for (const t of tests) {
    t.fn();
    console.log('ok - ' + t.name);
    passed++;
}
console.log('equipment compare tests: ' + passed + '/' + tests.length);
