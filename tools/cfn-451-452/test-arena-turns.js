'use strict';

// 执行生产单位更新和开场分批逻辑。输入为已经登记在同一更新槽的玩家角斗场单位。
const assert = require('node:assert/strict');
const {createFixture} = require('./source-fixture');

function turnFixture(count = 12) {
    const {rt, c, r, world, manager} = createFixture();
    const opening = rt.load('scripts/类定义/org/flashNight/arki/scene/ArenaOpening.as');
    const update = rt.load('scripts/类定义/org/flashNight/arki/unit/UnitComponent/Initializer/EventComponent/UpdateEventComponent.as');
    const ai = [], buffs = [], shields = [];
    c.ImpactStateHandler = {flushPendingDiagnostics() {}};
    c.ImpactUpdater = c.InformationComponentUpdater = c.WatchDogUpdater = {update() {}};
    update.applyVisibilityCulling = () => {};
    const members = [];
    function create(enemy, i) {
        const name = (enemy ? '敌人同伴' : '同伴') + i;
        const actor = world[name] = {
            _name:name, _parent:world, 是否为敌人:enemy, hp:100, dispatcher:{},
            updateEventComponentID:members.length + 1,
            unitAI:{type:'Hero', update() { ai.push([r.server.gameFrame, name]); }},
            buffManager:{update(n) { buffs.push([r.server.gameFrame, name, n]); }},
            shield:{update(n) { shields.push([r.server.gameFrame, name, n]); }}
        };
        members.push(actor);
    }
    r.敌人同伴数 = count;
    for (let i = 0; i < count; i++) create(true, i);
    for (let i = 0; i < 4; i++) create(false, i);
    r.server.gameFrame = 100;
    opening.armFirstTurn(world, world.__stageReturnWorldIdentity);
    function tick(frame, paused = false) {
        r.server.gameFrame = frame;
        r.server.gameFrameAdvanced = !paused;
        r.暂停 = paused;
        if (!paused && (frame === 104 || frame === 108)) {
            for (const unit of members) update.onUpdate(unit);
        }
        manager.tick();
    }
    return {opening, members, world, manager, r, tick, ai, buffs, shields};
}

{
    const f = turnFixture();
    f.tick(103);
    assert.equal(f.ai.length, 0);
    f.tick(104);
    assert.deepEqual(f.ai, [[104, '敌人同伴0'],[104, '敌人同伴4'],[104, '敌人同伴8'],[104, '同伴0']]);
    assert.equal(f.buffs.length, 16);
    assert.deepEqual(f.buffs, f.shields);
    f.tick(104, true);
    f.tick(105);
    f.tick(105); // 同帧重复到达不能重放
    assert.equal(f.ai.length, 8);
    f.tick(106);
    f.tick(107);
    assert.equal(f.world.__arenaFirstTurn, undefined);
    assert.equal(new Set(f.ai.map(x => x[1])).size, 16);
    assert.deepEqual([104,105,106,107].map(n => f.ai.filter(x => x[0] === n).length), [4,4,4,4]);
    f.tick(108);
    assert.equal(f.ai.length, 32);
    assert.equal(f.buffs.length, 32);
    assert.ok(f.buffs.every(([frame, name, n]) => (frame === 104 || frame === 108) && n === 4));
    assert.deepEqual(f.buffs, f.shields);
}
{
    const f = turnFixture(7);
    f.tick(104);
    assert.equal(f.world.__arenaFirstTurn, undefined);
    assert.equal(f.ai.length, 11);
}
{
    const f = turnFixture(8);
    f.members[0]._封印冻结 = true;
    f.members[4]._warlordActionAiHeld = true;
    f.tick(104);
    assert.equal(f.ai.length, 3);
    f.members[2].hp = 0;
    f.members[3].unitAI = {type:'Hero', update() { f.ai.push(['wrong']); }};
    f.members[5].dispatcher = {};
    f.members[6]._封印冻结 = true;
    f.members[7].updateEventComponentID++;
    f.members[9]._parent = {};
    f.members[10]._warlordActionAiHeld = true;
    f.tick(105); f.tick(106); f.tick(107);
    assert.deepEqual(f.ai.map(x => x[1]), ['敌人同伴1','敌人同伴6','同伴0','同伴3']);
}
{
    const f = turnFixture();
    f.tick(104);
    f.world.__stageReturnWorldIdentity = {};
    f.tick(105);
    assert.equal(f.ai.length, 4);
    assert.equal(f.world.__arenaFirstTurn, undefined);
}
{
    const f = turnFixture();
    f.tick(104);
    f.manager.cancelArenaOpening();
    f.tick(105);
    assert.equal(f.ai.length, 4);
    assert.equal(f.world.__arenaFirstTurn, undefined);
}
{
    const f = turnFixture(8);
    f.manager.cancelArenaOpening();
    f.members[5].unitAI.type = 'Enemy';
    f.opening.armFirstTurn(f.world, f.world.__stageReturnWorldIdentity);
    assert.equal(f.world.__arenaFirstTurn, undefined, 'ordinary enemies do not count toward the threshold');
}
{
    const f = turnFixture();
    f.tick(104);
    f.members[1].unitAI.update = () => { throw new Error('one bad actor'); };
    f.tick(105);
    assert.equal(f.ai.length, 7, 'remaining actors still run');
    f.members[2].unitAI.update = () => { f.manager.cancelArenaOpening(); };
    f.tick(106);
    f.tick(107);
    assert.equal(f.ai.length, 7, 'closing during a deferred batch cancels successors');
}
{
    const f = turnFixture();
    f.tick(104);
    f.tick(105, true);
    assert.equal(f.ai.length, 4, 'paused frame cannot dispatch AI');
    f.tick(105);
    assert.equal(f.ai.length, 8);
    f.tick(108);
    assert.equal(f.ai.length, 24, 'a missed turn is never replayed after a regular update');
    assert.equal(f.world.__arenaFirstTurn, undefined);
}
console.log('PASS arena first AI: both teams, single dispatch, frozen game time, small group, re-entry, original Buff/shield and next update');
