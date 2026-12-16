'use strict';

// Exercise the production loader, scheduler, release bridge and synchronous dialogue stack.
const assert = require('node:assert/strict');
const {fixture} = require('./test-wave-capacity-lifecycle');
const {createFixture} = require('./source-fixture');

function spawnOne() {
    const f = fixture();
    f.start([f.wave([f.entry()])]); f.step();
    assert.equal(f.facts.births.length, 1);
    return f;
}

{
    const f = spawnOne(), old = f.facts.births[0];
    const successor = f.unit('next', {是否为敌人:true, 产生源:'地图'});
    const transfer = f.r.敌人函数.转移波次容量;
    assert.equal(transfer(old, successor), true);
    const ticket = successor.__waveSpawnTicket;
    assert.equal(transfer(old, successor), true);
    assert.equal(successor.__waveSpawnTicket, ticket);
    assert.equal(transfer(old, f.unit('other')), false);
    assert.equal(f.sp.getEnemyCount(), 1);
    assert.equal(f.facts.failures, 0);
    successor.removeMovieClip();
    assert.equal(f.sp.getEnemyCount(), 0);
}
{
    const f = spawnOne(), old = f.facts.births[0];
    const successor = f.unit('past', {是否为敌人:true, 产生源:'地图'});
    f.c.WaveSpawnLedger.retireWorld(f.world);
    f.sp.close();
    const next = f.rt.plain({_name:'world', 地图:{_name:'地图',僵尸型敌人总个数:0,僵尸型敌人场上实际人数:0,友军场上实际人数:0}});
    next.dispatcher = new f.c.EventDispatcher();
    f.r.gameworld = f.c.SceneManager.instance.gameworld = f.manager.gameworld = next;
    f.manager.currentStage = 1;
    f.sp.init(f.info);
    assert.equal(f.sp.isCurrentScene(), true);
    assert.equal(f.r.敌人函数.转移波次容量(old, successor), false);
    assert.equal(f.facts.failures, 0);
    assert.equal(f.sp.isCurrentScene(), true);
    assert.equal(f.sp.getEnemyCount(), 1);
}
{
    const f = spawnOne();
    assert.equal(f.r.敌人函数.转移波次容量(f.facts.births[0], null), false);
    assert.equal(f.facts.failures, 1);
    assert.equal(f.sp.isActive, false);
}
for (const delay of [0, 300, 6000]) {
    const f = fixture(), point = f.point(2);
    point.Identifier = 'gate';
    let opened = 0;
    point.开门 = () => { opened++; f.dialogue('DoorDone'); };
    f.start([f.wave([f.entry({SpawnIndex:0,Delay:delay})])]);
    f.step(250);
    assert.equal(f.r.暂停, true);
    assert.equal(f.facts.attachAttempts, 0);
    assert.equal(f.sp.getEnemyCount(), 1);
    assert.equal(point.__waveSpawnSource.hostileReserved, 0);
    f.c.NativeDialogueService.finishSession(); f.step(10);
    assert.equal(f.facts.births.length, 1);
    assert.equal(f.facts.births[0].cf6SpawnOrdinal, 0);
    assert.equal(opened, 1);
    assert.equal(f.facts.failures, 0);
}
{
    const f = createFixture();
    f.start([f.wave([f.entry()])], () => f.dialogue('Follow'));
    f.world.dispatcher.subscribe('Follow', () => { f.step(); f.dialogue('SecondFollow'); }, null);
    f.c.NativeDialogueService.finishSession();
    assert.equal(f.facts.births.length, 0);
    assert.equal(f.facts.runFrames, 0);
    assert.equal(f.sp.hasPendingWave(), true);
    f.c.NativeDialogueService.finishSession(); f.step();
    assert.deepEqual(f.facts.events.map(r => r[0]), ['Start','Follow','SecondFollow','WaveStarted']);
    assert.equal(f.facts.births.length, 1);
    assert.equal(f.facts.runFrames, 1);
}
console.log('handoff and reentry: 7 production-source cases passed');
