'use strict';

// 依赖现役关卡普查的展开记录。执行真正的时间轮、容量和退役入口。
// 只替代战斗、显示与场景终态。模拟的退场时间不代表实际难度或 FPS。
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const {fixture} = require('./test-wave-capacity-lifecycle');

function runStage(rows, cap, allyLifetime = Infinity) {
    const f = fixture();
    f.info.basicInfo.AllyQuantityMax = cap;
    const waves = [], byIndex = [];
    for (const row of rows) {
        // 这些子图无互斥分支/预设触发条件。若将来引入，需要先按实际条件选择。
        assert.equal(row.scenario, 0);
        assert.equal(row.active_difficulties.length, 4);
        assert.equal(row.trigger_event, null);
        const k = row.wave_index;
        if (!waves[k]) {
            waves[k] = f.wave([], {Duration:row.duration, FinishRequirement:row.finish_requirement, MapNoCount:row.map_no_count});
            byIndex[k] = [];
        }
        assert.equal(waves[k].length, row.entry_index + 1);
        byIndex[k].push(row);
        const entry = {
            Attribute:{兵种名:row.sprite, 名字:row.name, 是否为敌人:row.hostility_value},
            AllyCapacityExempt:row.shared_exempt, SpawnIndex:row.spawn_index,
            Quantity:row.effective_finite_quota, Interval:row.interval_ms, Delay:row.delay_ms,
            Parameters:row.parameters
        };
        if (row.instance_name) entry.InstanceName = row.instance_name;
        if (row.x != null) entry.x = row.x;
        if (row.y != null) entry.y = row.y;
        waves[k].push(f.entry(entry));
        if (typeof row.spawn_index === 'number' && row.spawn_index >= 0) {
            while (f.manager.spawnPoints.length <= row.spawn_index) f.point(0);
            Object.assign(f.manager.spawnPoints[row.spawn_index], {
                QuantityMax:row.local_cap, NoCount:row.local_no_count, Hide:row.hidden_point, gotoAndPlay() {}
            });
        }
    }
    f.start(waves);
    let processed = 0, ordinary = 0, actors = 0, robots = 0, enemies = 0, frame = 0;
    const releases = new Map(), byWave = waves.map(() => 0);
    while (frame < 6000 && !f.sp.isFinished && !f.manager.isFailed) {
        ++frame;
        for (const unit of releases.get(frame) || []) {
            unit.hp = 0;
            unit.死亡检测({noCorpse:true});
        }
        releases.delete(frame);
        f.step();
        for (; processed < f.facts.births.length; processed++) {
            const unit = f.facts.births[processed];
            const row = byIndex[unit.cf6SpawnWave - 1][unit.cf6SpawnEntry];
            let lifetime = Infinity;
            if (row.side === 'hostile') { enemies++; lifetime = 90; }
            if (row.side === 'ally' && row.shared_exempt) actors++;
            if (row.side === 'ally' && !row.shared_exempt) {
                ordinary++; byWave[unit.cf6SpawnWave - 1]++; lifetime = allyLifetime;
                if (row.type === '天网.旧型号机器人.友军') robots++;
            }
            if (Number.isFinite(lifetime)) {
                const at = frame + lifetime;
                if (!releases.has(at)) releases.set(at, []);
                releases.get(at).push(unit);
            }
        }
    }
    const ledger = f.world.__waveSpawnLedger;
    assert.equal(f.facts.failures, 0);
    assert.equal(f.facts.clears, 1);
    assert.equal(ledger.reserved, 0);
    assert.ok(cap === 0 || ledger.peakAllies <= cap);
    return {ordinary, byWave, robots, actors, enemies, peak:ledger.peakAllies, rejected:ledger.rejected, frames:frame};
}

const targets = new Set(['堕落城保卫战/0','堕落城保卫战/1','堕落城保卫战/3','堕落城保卫战/4','大学城周边/3','摇滚内战/2']);
const cases = new Map();
for (const row of JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))) {
    const key = path.basename(row.file, '.xml') + '/' + row.substage_id;
    if (row.owner !== 'wave' || !targets.has(key)) continue;
    if (!cases.has(key)) cases.set(key, []);
    cases.get(key).push(row);
}
assert.equal(cases.size, targets.size);
for (const [id, rows] of cases) {
    const cap = rows[0].shared_cap;
    assert.ok(cap > 0);
    const off = runStage(rows, 0), on = runStage(rows, cap), ally240 = runStage(rows, cap, 240);
    for (const result of [on, ally240]) {
        assert.equal(result.actors, off.actors, id);
        assert.equal(result.enemies, off.enemies, id);
    }
    assert.equal(on.ordinary, cap, id);
    assert.equal(ally240.ordinary, off.ordinary, id);
    if (id === '堕落城保卫战/1') {
        assert.equal(runStage(rows, 8).robots, 0, 'reproduce the missing air drop at the previous cap');
        assert.deepEqual(on.byWave, [4,4,4]);
        assert.equal(on.robots, 4);
        assert.equal(ally240.robots, 8);
    }
    console.log(JSON.stringify({id, cap, off, on, ally240}));
}
